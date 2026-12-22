// Asistan AI Gateway - Supabase Edge Function (Deno)
// Saglayici bagimsiz tekil AI kapisi: komut anlama, ozet, brifing, musteri eslestirme,
// BYOK yonetimi, gunluk/aylik token butcesi ve kota uyarilari.
//
// Bu dosya packages/ai icindeki mantigin Deno uyumlu, tek dosyalik karsiligidir.
// AI hicbir kaydi yazmaz; yalnizca dogrulanmis taslak / metin doner. Kayitlar
// onaydan sonra istemcinin cagirdigi RPC'lerle olusur.

const corsHeaders: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

type AiProvider = 'openai' | 'gemini' | 'anthropic' | 'deepseek' | 'local';
type AiTask = 'parse_command' | 'summarize' | 'briefing' | 'suggest' | 'match_customer' | 'reply';

const DEFAULT_MODELS: Record<AiProvider, { strong: string; cheap: string }> = {
  openai: { strong: 'gpt-4o', cheap: 'gpt-4o-mini' },
  gemini: { strong: 'gemini-2.0-flash', cheap: 'gemini-2.0-flash-lite' },
  anthropic: { strong: 'claude-sonnet-4-5', cheap: 'claude-haiku-4-5' },
  deepseek: { strong: 'deepseek-chat', cheap: 'deepseek-chat' },
  local: { strong: 'local', cheap: 'local' },
};

const DEFAULT_BASE_URLS: Record<AiProvider, string | undefined> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  local: undefined,
};

const INTENTS = [
  'create_sale', 'record_collection', 'record_payment', 'record_expense', 'create_purchase',
  'create_customer', 'create_job', 'query_customer_balance', 'query_stock', 'query_payment_balance',
  'set_fixed_expense', 'add_reminder', 'unknown',
];
const WRITE_INTENTS = [
  'create_sale', 'record_collection', 'record_payment', 'record_expense', 'create_purchase',
  'create_customer', 'create_job', 'set_fixed_expense', 'add_reminder',
];
const METHODS = ['cash', 'bank', 'pos', 'credit', 'other'];
const CHEAP_TASKS: AiTask[] = ['summarize', 'briefing', 'suggest', 'match_customer'];

const ACTION_JSON_EXAMPLE = `{
  "intent": "create_sale",
  "confidence": 0.95,
  "explanation": "Ahmet'e 2 adet yag filtresi satis, 500 TL, nakit",
  "needs_confirmation": true,
  "customer_name": "Ahmet",
  "supplier_name": null,
  "amount_tl": 500,
  "method": "cash",
  "description": null,
  "items": [
    { "kind": "product", "product_name": "Yag filtresi", "product_service_id": null, "description": null, "qty": 2, "unit_price_tl": 250, "unit_cost_tl": null }
  ],
  "title": null,
  "remind_at": null,
  "category": null,
  "period": null
}`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' },
  });
}

function env(name: string): string | undefined {
  return Deno.env.get(name) ?? undefined;
}

// ---------------- Supabase REST yardimcilari ----------------
function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return {
    apikey: key,
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
  };
}

async function dbSelect<T>(table: string, query: string): Promise<T[]> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?${query}`, { headers: serviceHeaders() });
  if (!res.ok) throw new Error(`DB select ${table} hatasi: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as T[];
}

async function dbInsert(table: string, rows: unknown, prefer = 'return=representation'): Promise<unknown> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...serviceHeaders(), prefer },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`DB insert ${table} hatasi: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function dbUpsert(table: string, rows: unknown, onConflict: string): Promise<unknown> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { ...serviceHeaders(), prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`DB upsert ${table} hatasi: HTTP ${res.status} ${await res.text()}`);
  return await res.json();
}

async function dbDelete(table: string, query: string): Promise<void> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?${query}`, {
    method: 'DELETE',
    headers: serviceHeaders(),
  });
  if (!res.ok) throw new Error(`DB delete ${table} hatasi: HTTP ${res.status}`);
}

async function getAuthUser(authHeader: string | null): Promise<{ id: string; email?: string } | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length);
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_ANON_KEY') ?? '', authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = (await res.json()) as { id?: string; email?: string };
  return user.id ? { id: user.id, ...(user.email ? { email: user.email } : {}) } : null;
}

// ---------------- Sifreleme (AES-GCM, packages/ai/crypto.ts karsiligi) ----------------
function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function importKey(keyBase64: string): Promise<CryptoKey> {
  const raw = b64ToBytes(keyBase64);
  if (raw.length !== 32) throw new Error('BYOK_ENCRYPTION_KEY 32 byte (base64) olmalidir');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptSecret(plain: string, keyBase64: string): Promise<string> {
  const key = await importKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return `v1.${bytesToB64(iv)}.${bytesToB64(new Uint8Array(cipher))}`;
}

async function decryptSecret(payload: string, keyBase64: string): Promise<string> {
  const parts = payload.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('Sifreli veri bicimi gecersiz');
  const key = await importKey(keyBase64);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(parts[1]!) },
    key,
    b64ToBytes(parts[2]!),
  );
  return new TextDecoder().decode(plain);
}

// ---------------- Saglayici cagrilari ----------------
interface ProviderConfig {
  provider: AiProvider;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  cheapModel?: string;
}

interface ProviderResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  remainingQuota?: Record<string, unknown> | null;
}

interface TaskRequest {
  task: AiTask;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}

function pickModel(config: ProviderConfig, task: AiTask): string {
  const defaults = DEFAULT_MODELS[config.provider];
  return CHEAP_TASKS.includes(task)
    ? (config.cheapModel ?? defaults.cheap)
    : (config.model ?? defaults.strong);
}

function num(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

async function callOpenAiCompatible(config: ProviderConfig, req: TaskRequest, baseUrl: string): Promise<ProviderResult> {
  const body: Record<string, unknown> = {
    model: pickModel(config, req.task),
    messages: [{ role: 'system', content: req.system }, ...req.messages],
    temperature: req.temperature ?? 0.2,
  };
  if (req.maxOutputTokens) body.max_tokens = req.maxOutputTokens;
  if (req.json) body.response_format = { type: 'json_object' };

  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const remainingTokens = num(res.headers.get('x-ratelimit-remaining-tokens'));
  const remainingRequests = num(res.headers.get('x-ratelimit-remaining-requests'));
  const limitTokens = num(res.headers.get('x-ratelimit-limit-tokens'));
  const remainingQuota =
    remainingTokens == null && remainingRequests == null
      ? null
      : {
          remainingTokens,
          remainingRequests,
          limitTokens,
          resetAt: res.headers.get('x-ratelimit-reset-tokens') ?? undefined,
        };
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
    remainingQuota,
  };
}

async function callGemini(config: ProviderConfig, req: TaskRequest): Promise<ProviderResult> {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URLS.gemini!;
  const model = pickModel(config, req.task);
  const body = {
    system_instruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: {
      temperature: req.temperature ?? 0.2,
      ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const parts: Array<{ text?: string }> = data.candidates?.[0]?.content?.parts ?? [];
  return {
    text: parts.map((p) => p.text ?? '').join(''),
    usage: {
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    },
    remainingQuota: null,
  };
}

async function callAnthropic(config: ProviderConfig, req: TaskRequest): Promise<ProviderResult> {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URLS.anthropic!;
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: pickModel(config, req.task),
      max_tokens: req.maxOutputTokens ?? 1024,
      temperature: req.temperature ?? 0.2,
      system: req.system,
      messages: req.messages,
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const remainingTokens = num(res.headers.get('anthropic-ratelimit-tokens-remaining'));
  const remainingRequests = num(res.headers.get('anthropic-ratelimit-requests-remaining'));
  const limitTokens = num(res.headers.get('anthropic-ratelimit-tokens-limit'));
  return {
    text: (data.content ?? []).filter((c: { type?: string }) => c.type === 'text').map((c: { text?: string }) => c.text ?? '').join(''),
    usage: { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 },
    remainingQuota:
      remainingTokens == null && remainingRequests == null
        ? null
        : { remainingTokens, remainingRequests, limitTokens, resetAt: res.headers.get('anthropic-ratelimit-tokens-reset') ?? undefined },
  };
}

async function callProvider(config: ProviderConfig, req: TaskRequest): Promise<ProviderResult> {
  switch (config.provider) {
    case 'openai':
      return callOpenAiCompatible(config, req, config.baseUrl ?? DEFAULT_BASE_URLS.openai!);
    case 'deepseek':
      return callOpenAiCompatible(config, req, config.baseUrl ?? DEFAULT_BASE_URLS.deepseek!);
    case 'local':
      if (!config.baseUrl) throw new Error('local saglayici icin baseUrl zorunlu');
      return callOpenAiCompatible(config, req, config.baseUrl);
    case 'gemini':
      return callGemini(config, req);
    case 'anthropic':
      return callAnthropic(config, req);
  }
}

function appProvidersFromEnv(): ProviderConfig[] {
  const order = (env('AI_PROVIDER_ORDER') ?? 'openai,gemini,anthropic,deepseek,local').split(',').map((s) => s.trim()).filter(Boolean);
  const all: Record<string, ProviderConfig | null> = {
    openai: env('OPENAI_API_KEY') ? { provider: 'openai', apiKey: env('OPENAI_API_KEY')!, model: env('OPENAI_MODEL') } : null,
    gemini: env('GEMINI_API_KEY') ? { provider: 'gemini', apiKey: env('GEMINI_API_KEY')!, model: env('GEMINI_MODEL') } : null,
    anthropic: env('ANTHROPIC_API_KEY') ? { provider: 'anthropic', apiKey: env('ANTHROPIC_API_KEY')!, model: env('ANTHROPIC_MODEL') } : null,
    deepseek: env('DEEPSEEK_API_KEY') ? { provider: 'deepseek', apiKey: env('DEEPSEEK_API_KEY')!, model: env('DEEPSEEK_MODEL') } : null,
    local: env('LOCAL_AI_BASE_URL')
      ? { provider: 'local', apiKey: env('LOCAL_AI_API_KEY') ?? '', baseUrl: env('LOCAL_AI_BASE_URL'), model: env('LOCAL_AI_MODEL') }
      : null,
  };
  const out: ProviderConfig[] = [];
  for (const name of order) {
    const cfg = all[name];
    if (cfg) out.push(cfg);
  }
  return out;
}

// ---------------- Butce / kota ----------------
interface MembershipRow {
  tenant_id: string;
  role: 'owner' | 'manager' | 'staff' | 'accountant';
  is_active: boolean;
}

async function budgetState(tenantId: string): Promise<{ remainingTokens: number | null; usedToday: number; usedMonth: number }> {
  const budgets = await dbSelect<{ period: string; token_limit: number }>(
    'ai_budgets',
    `tenant_id=eq.${tenantId}&is_active=eq.true`,
  );
  if (!budgets.length) return { remainingTokens: null, usedToday: 0, usedMonth: 0 };

  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const usage = await dbSelect<{ input_tokens: number; output_tokens: number; created_at: string }>(
    'ai_usage',
    `tenant_id=eq.${tenantId}&credential_source=eq.app&created_at=gte.${monthStart.toISOString()}&select=input_tokens,output_tokens,created_at`,
  );
  let usedToday = 0;
  let usedMonth = 0;
  for (const row of usage) {
    const total = (row.input_tokens ?? 0) + (row.output_tokens ?? 0);
    usedMonth += total;
    if (new Date(row.created_at).getTime() >= dayStart.getTime()) usedToday += total;
  }
  const daily = budgets.find((b) => b.period === 'daily');
  const monthly = budgets.find((b) => b.period === 'monthly');
  const remaining: number[] = [];
  if (daily) remaining.push(daily.token_limit - usedToday);
  if (monthly) remaining.push(monthly.token_limit - usedMonth);
  return {
    remainingTokens: remaining.length ? Math.min(...remaining) : null,
    usedToday,
    usedMonth,
  };
}

async function tenantProviders(tenantId: string): Promise<{ providers: ProviderConfig[]; source: 'byok' | 'app' }> {
  const creds = await dbSelect<{ provider: string; encrypted_api_key: string; config: { base_url?: string; model?: string; cheap_model?: string } | null }>(
    'ai_credentials',
    `tenant_id=eq.${tenantId}&is_active=eq.true&select=provider,encrypted_api_key,config`,
  );
  const encryptionKey = env('BYOK_ENCRYPTION_KEY');
  if (creds.length && encryptionKey) {
    const providers: ProviderConfig[] = [];
    for (const c of creds) {
      try {
        const apiKey = await decryptSecret(c.encrypted_api_key, encryptionKey);
        const meta = c.config ?? {};
        providers.push({
          provider: c.provider as AiProvider,
          apiKey,
          ...(meta.base_url ? { baseUrl: meta.base_url } : {}),
          ...(meta.model ? { model: meta.model } : {}),
          ...(meta.cheap_model ? { cheapModel: meta.cheap_model } : {}),
        });
      } catch (err) {
        console.error(`BYOK anahtari cozulemedi (${c.provider})`, err);
      }
    }
    if (providers.length) return { providers, source: 'byok' };
  }
  return { providers: appProvidersFromEnv(), source: 'app' };
}

// ---------------- Komut semasi dogrulama ----------------
function stripToJson(text: string): string {
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return s;
}

function clean(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length ? v.trim() : undefined;
}

function toKurus(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : undefined;
}

function normalizeAction(rawText: string): Record<string, unknown> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stripToJson(rawText));
  } catch {
    throw new Error('Model yaniti gecerli JSON degil');
  }
  const intent = clean(raw.intent);
  if (!intent || !INTENTS.includes(intent)) throw new Error('Bilinmeyen niyet');
  const amount = raw.amount_tl;
  if (amount != null && (typeof amount !== 'number' || amount < 0)) throw new Error('Gecersiz tutar');
  const method = clean(raw.method);
  if (method && !METHODS.includes(method)) throw new Error('Gecersiz odeme yontemi');

  const itemsRaw = Array.isArray(raw.items) ? raw.items : [];
  const items = itemsRaw.map((it: Record<string, unknown>) => ({
    kind: it.kind === 'service' ? 'service' : 'product',
    productName: clean(it.product_name),
    productServiceId: clean(it.product_service_id),
    description: clean(it.description),
    qty: typeof it.qty === 'number' && it.qty > 0 ? it.qty : 1,
    unitPriceKurus: toKurus(it.unit_price_tl),
    unitCostKurus: toKurus(it.unit_cost_tl),
  }));

  const isWrite = WRITE_INTENTS.includes(intent);
  return {
    intent,
    confidence: typeof raw.confidence === 'number' ? Math.min(1, Math.max(0, raw.confidence)) : 0.5,
    explanation: clean(raw.explanation) ?? '',
    needsConfirmation: isWrite ? true : Boolean(raw.needs_confirmation),
    customerName: clean(raw.customer_name),
    supplierName: clean(raw.supplier_name),
    amountKurus: toKurus(raw.amount_tl),
    method,
    description: clean(raw.description),
    items,
    title: clean(raw.title),
    remindAt: clean(raw.remind_at),
    category: clean(raw.category),
    period: clean(raw.period),
  };
}

function buildCommandPrompt(ctx: { businessName?: string; today?: string; role?: string; customerNames?: string[]; productNames?: string[] }): string {
  const lines = [
    'Sen "Asistan" adli, Turkiye\'deki esnaf, usta ve tamircilere yardim eden bir on muhasebe asistanisin.',
    'Gorevin: kullanicinin Turkce sesli veya yazili komutunu asagidaki JSON semasina uygun TEK bir taslak nesnesine cevirmek.',
    'Kurallar:',
    "- Sadece gecerli JSON dondur; aciklama, markdown veya kod blogu ekleme.",
    '- Hicbir kaydi sen olusturmazsin; yalnizca taslak onerirsin, kayit kullanici onayindan sonra yapilir.',
    '- Emin olmadigin alanlari null birak ve confidence degerini dusur.',
    "- Para birimi TL'dir; tutarlari TL sayi olarak yaz (orn. 500 veya 1250.5).",
    '- Esnaf jargonunu anla: "veresiye yaz" = method credit, "pesin/nakit" = cash, "kart/POS" = pos, "havale/EFT" = bank; "cariye isle" = musteriye veresiye satis; "ustu kalsin" = bahsis/atilan tutar, satis tutarindan dusulmez; "kapora aldim" = tahsilat; "mal aldim" = tedarik alisi (create_purchase).',
    '- Ustaya iscilik + parca satisi: create_sale kalemlerinde hizmet kalemi kind "service", parcalar kind "product" olur.',
    '- fixed gider (set_fixed_expense) yalnizca isletme sahibi soylerse kullanilir; diger roller icin unknown dondur.',
    '- Bilgi sorulari (borc, stok, odeme dengesi) icin query_* niyetlerini kullan; bunlar onay gerektirmez.',
    `- Gecerli intent degerleri: ${INTENTS.join(', ')}.`,
    '- method degerleri: cash, bank, pos, credit, other.',
    '- period degerleri: today, week, month.',
    '- remind_at ISO 8601 tarih-saat olarak yazilir (orn. 2026-03-21T09:00:00+03:00).',
    'Ornek cikti:',
    ACTION_JSON_EXAMPLE,
  ];
  if (ctx.businessName) lines.push(`Isletme adi: ${ctx.businessName}`);
  if (ctx.today) lines.push(`Bugun: ${ctx.today}`);
  if (ctx.role) lines.push(`Kullanicinin rolu: ${ctx.role}`);
  if (ctx.customerNames?.length) lines.push(`Kayitli musteriler: ${ctx.customerNames.slice(0, 50).join(', ')}`);
  if (ctx.productNames?.length) lines.push(`Kayitli urun/hizmetler: ${ctx.productNames.slice(0, 50).join(', ')}`);
  return lines.join('\n');
}

const PROMPTS = {
  summarize:
    'Sen esnaf asistanisin. Sana verilen mail veya mesaj metnini en fazla 2 cumle Turkce ozetle. ' +
    'Kimden geldigi, ne istedigini ve varsa tutar/tarihi belirt. Yalnizca duz metin dondur, yorum katma.',
  briefing:
    'Sen esnaf asistanisin. Sana verilen gunluk verileri (tahsilat, satis, vadesi gelen borclar, dusuk stok, yakin musteriler) ' +
    'kisa, samimi ve anlasilir Turkce bir sabah brifingi veya aksam ozetine cevir. En fazla 5 kisa madde kullan. ' +
    'Rakamlari TL olarak yaz. Tavsiye verirken temkinli ol. Yalnizca duz metin dondur.',
  suggest:
    'Sen esnaf asistanisin. Verilen isletme ozetinden kullaniciya 1-3 kisa, uygulanabilir Turkce oneri uret. ' +
    'Yalnizca duz metin dondur, her oneri yeni satirda baslasin.',
  match_customer:
    'Gelen mesajin hangi kayitli musteriye ait oldugunu belirle. Sadece verilen musteri listesinden sec; ' +
    'emin degilsen null dondur. Cikti: {"customer_id": "uuid veya null", "confidence": 0-1}.',
} as const;

// ---------------- Ana isleyici ----------------
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Yalnizca POST desteklenir' }, 405);

  try {
    const user = await getAuthUser(req.headers.get('authorization'));
    if (!user) return json({ error: 'Oturum gerekli' }, 401);

    const memberships = await dbSelect<MembershipRow>(
      'memberships',
      `user_id=eq.${user.id}&is_active=eq.true&select=tenant_id,role,is_active&limit=1`,
    );
    const membership = memberships[0];
    if (!membership) return json({ error: 'Isletme uyeligi bulunamadi. Once isletme olusturun.' }, 403);
    const tenantId = membership.tenant_id;

    const body = await req.json().catch(() => ({}));
    const action = clean(body.action) ?? 'parse_command';

    // -------- BYOK yonetimi --------
    if (action === 'set_byok') {
      if (membership.role !== 'owner') return json({ error: 'API anahtarini yalnizca isletme sahibi tanimlayabilir' }, 403);
      const provider = clean(body.provider) as AiProvider | undefined;
      const apiKey = clean(body.apiKey);
      const encryptionKey = env('BYOK_ENCRYPTION_KEY');
      if (!provider || !(provider in DEFAULT_MODELS)) return json({ error: 'Gecersiz saglayici' }, 400);
      if (!apiKey) return json({ error: 'API anahtari gerekli' }, 400);
      if (!encryptionKey) return json({ error: 'Sunucuda BYOK_ENCRYPTION_KEY tanimli degil' }, 500);
      if (provider === 'local' && !clean(body.baseUrl)) return json({ error: 'Yerel saglayici icin baseUrl gerekli' }, 400);

      const encrypted = await encryptSecret(apiKey, encryptionKey);
      await dbUpsert(
        'ai_credentials',
        {
          tenant_id: tenantId,
          provider,
          encrypted_api_key: encrypted,
          key_hint: apiKey.length > 4 ? `****${apiKey.slice(-4)}` : '****',
          config: { base_url: clean(body.baseUrl), model: clean(body.model), cheap_model: clean(body.cheapModel) },
          is_active: true,
          created_by: user.id,
        },
        'tenant_id,provider',
      );
      return json({ ok: true, provider, keyHint: apiKey.length > 4 ? `****${apiKey.slice(-4)}` : '****' });
    }

    if (action === 'delete_byok') {
      if (membership.role !== 'owner') return json({ error: 'Yetkiniz yok' }, 403);
      const provider = clean(body.provider);
      if (!provider) return json({ error: 'Saglayici gerekli' }, 400);
      await dbDelete('ai_credentials', `tenant_id=eq.${tenantId}&provider=eq.${provider}`);
      return json({ ok: true });
    }

    if (action === 'list_byok') {
      const rows = await dbSelect<{ provider: string; key_hint: string | null; is_active: boolean; config: Record<string, unknown> | null }>(
        'ai_credentials',
        `tenant_id=eq.${tenantId}&select=provider,key_hint,is_active,config`,
      );
      return json({ credentials: rows });
    }

    // -------- Kota / butce durumu --------
    if (action === 'quota') {
      const state = await budgetState(tenantId);
      const budgets = await dbSelect<{ period: string; token_limit: number }>('ai_budgets', `tenant_id=eq.${tenantId}&is_active=eq.true`);
      const limits = Object.fromEntries(budgets.map((b) => [b.period, b.token_limit]));
      const lastUsage = await dbSelect<{ provider: string; model: string; remaining_quota: Record<string, unknown> | null; created_at: string }>(
        'ai_usage',
        `tenant_id=eq.${tenantId}&remaining_quota=not.is.null&order=created_at.desc&limit=1&select=provider,model,remaining_quota,created_at`,
      );
      const pctFor = (used: number, limit?: number) => (limit && limit > 0 ? Math.min(100, Math.round((used * 10000) / limit) / 100) : null);
      const dailyPct = pctFor(state.usedToday, limits.daily);
      const monthlyPct = pctFor(state.usedMonth, limits.monthly);
      const level = (p: number | null) => (p == null ? 'ok' : p >= 100 ? 'exceeded' : p >= 80 ? 'warning' : 'ok');
      return json({
        usedToday: state.usedToday,
        usedMonth: state.usedMonth,
        limits,
        remainingTokens: state.remainingTokens,
        dailyPct,
        monthlyPct,
        level: level(Math.max(dailyPct ?? 0, monthlyPct ?? 0)),
        providerQuota: lastUsage[0] ?? null,
      });
    }

    // -------- AI gorevleri --------
    if (!['parse_command', 'summarize', 'briefing', 'suggest', 'match_customer', 'reply'].includes(action)) {
      return json({ error: `Bilinmeyen islem: ${action}` }, 400);
    }

    const { providers, source } = await tenantProviders(tenantId);
    if (!providers.length) {
      return json({ error: 'Yapilandirilmis AI saglayicisi yok. Ayarlardan kendi API anahtarinizi ekleyin.' }, 503);
    }

    let budgetRemaining: number | null = null;
    if (source === 'app') {
      const state = await budgetState(tenantId);
      budgetRemaining = state.remainingTokens;
      if (budgetRemaining != null && budgetRemaining <= 0) {
        return json(
          { error: 'Yapay zeka kotaniz doldu. Kendi API anahtarinizi tanimlayin veya yeni donemi bekleyin.', code: 'quota_exceeded' },
          402,
        );
      }
    }

    const task = action as AiTask;
    let taskReq: TaskRequest;

    if (task === 'parse_command') {
      if (membership.role === 'accountant') return json({ error: 'Bu rol komut kullanamaz' }, 403);
      const text = clean(body.text);
      if (!text) return json({ error: 'Komut metni gerekli' }, 400);

      const [tenant] = await dbSelect<{ name: string }>('tenants', `id=eq.${tenantId}&select=name`);
      const customers = await dbSelect<{ name: string }>('customers_suppliers', `tenant_id=eq.${tenantId}&is_active=eq.true&select=name&limit=50`);
      const products = await dbSelect<{ name: string }>('products_services', `tenant_id=eq.${tenantId}&is_active=eq.true&select=name&limit=50`);
      taskReq = {
        task,
        system: buildCommandPrompt({
          businessName: tenant?.name,
          today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date()),
          role: membership.role,
          customerNames: customers.map((c) => c.name),
          productNames: products.map((p) => p.name),
        }),
        messages: [{ role: 'user', content: text }],
        json: true,
        temperature: 0.1,
        maxOutputTokens: 800,
      };
    } else if (task === 'match_customer') {
      const message = clean(body.text);
      if (!message) return json({ error: 'Metin gerekli' }, 400);
      const candidates = Array.isArray(body.candidates) ? body.candidates : [];
      taskReq = {
        task,
        system: PROMPTS.match_customer,
        messages: [{ role: 'user', content: JSON.stringify({ message, candidates }) }],
        json: true,
        temperature: 0,
        maxOutputTokens: 200,
      };
    } else {
      const content = task === 'reply' ? clean(body.text) : JSON.stringify(body.data ?? body.text ?? '');
      if (!content) return json({ error: 'Icerik gerekli (data veya text)' }, 400);
      const system = task === 'reply' ? clean(body.system) ?? 'Sen esnaf asistanisin. Kisa ve anlasilir Turkce yanit ver.' : PROMPTS[task];
      taskReq = {
        task,
        system,
        messages: [{ role: 'user', content }],
        temperature: 0.3,
        maxOutputTokens: task === 'briefing' ? 500 : 400,
      };
    }

    const attempts: Array<{ provider: string; error: string }> = [];
    for (const config of providers) {
      try {
        const result = await callProvider(config, taskReq);
        if (!result.text || !result.text.trim()) throw new Error('Bos yanit');

        const totalTokens = result.usage.inputTokens + result.usage.outputTokens;
        await dbInsert(
          'ai_usage',
          {
            tenant_id: tenantId,
            user_id: user.id,
            provider: config.provider,
            model: pickModel(config, task),
            task,
            credential_source: source,
            input_tokens: result.usage.inputTokens,
            output_tokens: result.usage.outputTokens,
            remaining_quota: result.remainingQuota ?? null,
          },
          'return=minimal',
        ).catch((err) => console.error('ai_usage kaydi yazilamadi', err));

        const payload: Record<string, unknown> = {
          ok: true,
          provider: config.provider,
          model: pickModel(config, task),
          source,
          usage: result.usage,
          remainingQuota: result.remainingQuota ?? null,
        };

        if (task === 'parse_command') {
          // Yetki: sabit gider niyeti yalnizca sahip
          let draft = normalizeAction(result.text);
          if (draft.intent === 'set_fixed_expense' && membership.role !== 'owner') {
            draft = { ...draft, intent: 'unknown', confidence: 0, needsConfirmation: false, explanation: 'Sabit giderleri yalnizca isletme sahibi guncelleyebilir.' };
          }
          payload.draft = draft;

          if (source === 'app' && budgetRemaining != null) {
            const remaining = Math.max(0, budgetRemaining - totalTokens);
            payload.budgetRemainingTokens = remaining;
            payload.quotaNotification = {
              level: remaining <= 0 ? 'exceeded' : 'ok',
              message:
                remaining <= 0
                  ? 'Yapay zeka kotan doldu. Kendi API anahtarini tanimlayabilir veya yeni donemi bekleyebilirsin.'
                  : null,
            };
          }
        } else {
          payload.text = result.text.trim();
          if (task === 'match_customer') {
            try {
              payload.match = JSON.parse(stripToJson(result.text));
            } catch {
              payload.match = { customer_id: null, confidence: 0 };
            }
          }
        }
        return json(payload);
      } catch (err) {
        attempts.push({ provider: config.provider, error: err instanceof Error ? err.message : String(err) });
      }
    }

    return json({ error: 'Tum AI saglayicilari basarisiz oldu', attempts }, 502);
  } catch (err) {
    console.error('ai-gateway hatasi', err);
    return json({ error: err instanceof Error ? err.message : 'Beklenmeyen hata' }, 500);
  }
});
