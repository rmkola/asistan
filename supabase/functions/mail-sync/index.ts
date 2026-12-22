// Asistan Mail Sync - Supabase Edge Function (Deno)
// Kullanicinin IMAP entegrasyonunu calistirir: secili gonderen/konu filtrelerine uyan
// son mailleri alir, ozetlenebilir snippet olarak external_messages tablosuna yazar.
// Ozetleme (AI) istemci tarafinda ai-gateway 'summarize' ile istege bagli yapilir.
//
// Gizlilik: yalnizca filtrelenen maillerin baslik/snippet bilgisi saklanir; ek/full body saklanmaz.

import { ImapFlow } from 'npm:imapflow@1.0.191';

const corsHeaders: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' },
  });
}

function env(name: string): string | undefined {
  return Deno.env.get(name) ?? undefined;
}

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
}

async function getAuthUser(authHeader: string | null): Promise<{ id: string } | null> {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_ANON_KEY') ?? '', authorization: authHeader },
  });
  if (!res.ok) return null;
  const user = (await res.json()) as { id?: string };
  return user.id ? { id: user.id } : null;
}

async function dbSelect<T>(table: string, query: string): Promise<T[]> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?${query}`, { headers: serviceHeaders() });
  if (!res.ok) throw new Error(`DB select ${table}: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as T[];
}

async function dbUpsert(table: string, rows: unknown, onConflict: string): Promise<void> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: 'POST',
    headers: { ...serviceHeaders(), prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`DB upsert ${table}: HTTP ${res.status} ${await res.text()}`);
}

async function dbUpdate(table: string, query: string, patch: unknown): Promise<void> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: { ...serviceHeaders(), prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`DB update ${table}: HTTP ${res.status} ${await res.text()}`);
}

// AES-GCM sifreleme/cozme (packages/ai/crypto.ts ile ayni bicim: v1.<iv>.<ciphertext>)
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
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(parts[1]!) }, key, b64ToBytes(parts[2]!));
  return new TextDecoder().decode(plain);
}

async function dbDelete(table: string, query: string): Promise<void> {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${table}?${query}`, { method: 'DELETE', headers: serviceHeaders() });
  if (!res.ok) throw new Error(`DB delete ${table}: HTTP ${res.status} ${await res.text()}`);
}

function strList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

interface ImapConfig {
  host: string;
  port?: number;
  secure?: boolean;
  username: string;
  sender_allowlist?: string[];
  subject_keywords?: string[];
  folder?: string;
  max_messages?: number;
}

interface IntegrationRow {
  id: string;
  tenant_id: string;
  user_id: string;
  provider: string;
  config: ImapConfig;
  encrypted_secret: string | null;
  is_active: boolean;
}

function textOf(node: { text?: string; html?: string } | string | undefined | null): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  return (node.text ?? node.html ?? '').replace(/\s+/g, ' ').trim();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Yalnizca POST desteklenir' }, 405);

  try {
    const user = await getAuthUser(req.headers.get('authorization'));
    if (!user) return json({ error: 'Oturum gerekli' }, 401);

    const body = await req.json().catch(() => ({}));
    const action = typeof body.action === 'string' ? body.action : 'sync';
    const encryptionKey = env('BYOK_ENCRYPTION_KEY');
    if (!encryptionKey) return json({ error: 'Sunucuda BYOK_ENCRYPTION_KEY tanimli degil' }, 500);

    // -------- IMAP yapilandirmasi kaydet --------
    if (action === 'configure') {
      const host = typeof body.host === 'string' ? body.host.trim() : '';
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!host || !username || !password) return json({ error: 'Sunucu, kullanici adi ve uygulama sifresi gerekli' }, 400);

      const memberships = await dbSelect<{ tenant_id: string }>('memberships', `user_id=eq.${user.id}&is_active=eq.true&limit=1&select=tenant_id`);
      const tenantId = memberships[0]?.tenant_id;
      if (!tenantId) return json({ error: 'Isletme uyeligi bulunamadi' }, 403);

      const config: ImapConfig = {
        host,
        port: typeof body.port === 'number' ? body.port : 993,
        secure: body.secure !== false,
        username,
        folder: typeof body.folder === 'string' && body.folder.trim() ? body.folder.trim() : 'INBOX',
        sender_allowlist: strList(body.senders),
        subject_keywords: strList(body.keywords),
        max_messages: typeof body.maxMessages === 'number' ? Math.min(100, Math.max(1, body.maxMessages)) : 30,
      };
      const encrypted = await encryptSecret(password, encryptionKey);
      const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/integrations?on_conflict=tenant_id,user_id,provider`, {
        method: 'POST',
        headers: { ...serviceHeaders(), prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          tenant_id: tenantId,
          user_id: user.id,
          provider: 'imap',
          config,
          encrypted_secret: encrypted,
          is_active: true,
          last_error: null,
        }),
      });
      if (!res.ok) throw new Error(`Entegrasyon kaydedilemedi: HTTP ${res.status} ${await res.text()}`);
      return json({ ok: true });
    }

    if (action === 'delete') {
      await dbDelete('integrations', `user_id=eq.${user.id}&provider=eq.imap`);
      await dbDelete('external_messages', `user_id=eq.${user.id}&source=eq.imap`);
      return json({ ok: true });
    }

    if (action !== 'sync') return json({ error: `Bilinmeyen islem: ${action}` }, 400);

    const integrationId = typeof body.integrationId === 'string' ? body.integrationId : null;

    const query = integrationId
      ? `id=eq.${integrationId}&user_id=eq.${user.id}&is_active=eq.true&select=*`
      : `user_id=eq.${user.id}&provider=eq.imap&is_active=eq.true&select=*`;
    const integrations = await dbSelect<IntegrationRow>('integrations', query);
    if (!integrations.length) return json({ error: 'Aktif IMAP entegrasyonu bulunamadi' }, 404);

    const results: Array<{ integrationId: string; fetched: number; inserted: number; error?: string }> = [];

    for (const integration of integrations) {
      let inserted = 0;
      let fetched = 0;
      let client: ImapFlow | null = null;
      try {
        const cfg = integration.config ?? ({} as ImapConfig);
        if (!cfg.host || !cfg.username || !integration.encrypted_secret) throw new Error('IMAP yapilandirmasi eksik');
        const password = await decryptSecret(integration.encrypted_secret, encryptionKey);

        client = new ImapFlow({
          host: cfg.host,
          port: cfg.port ?? 993,
          secure: cfg.secure ?? true,
          auth: { user: cfg.username, pass: password },
          logger: false,
        });
        await client.connect();

        const lock = await client.getMailboxLock(cfg.folder ?? 'INBOX');
        try {
          // Son 7 gunun mailleri; en fazla max_messages
          const since = new Date(Date.now() - 7 * 86400000);
          const searchCriteria: Record<string, unknown> = { since };
          if (cfg.sender_allowlist?.length) searchCriteria.from = cfg.sender_allowlist;
          const uids = (await client.search(searchCriteria, { uid: true })) || [];
          const slice = uids.slice(-(cfg.max_messages ?? 30));

          for await (const msg of client.fetch(slice, { envelope: true, source: false, bodyStructure: false, uid: true }, { uid: true })) {
            fetched += 1;
            const subject = msg.envelope?.subject ?? '';
            const sender = msg.envelope?.from?.[0]?.address ?? '';
            const senderName = msg.envelope?.from?.[0]?.name ?? '';
            if (cfg.subject_keywords?.length) {
              const lower = subject.toLocaleLowerCase('tr-TR');
              if (!cfg.subject_keywords.some((k) => lower.includes(k.toLocaleLowerCase('tr-TR')))) continue;
            }
            const messageId = msg.envelope?.messageId ?? `uid:${msg.uid}`;
            const summary = [senderName ? `${senderName} <${sender}>` : sender, subject].filter(Boolean).join(' - ');
            await dbUpsert(
              'external_messages',
              {
                tenant_id: integration.tenant_id,
                user_id: integration.user_id,
                integration_id: integration.id,
                source: 'imap',
                external_id: messageId,
                sender: senderName ? `${senderName} <${sender}>` : sender,
                subject,
                snippet: summary.slice(0, 500),
                received_at: (msg.envelope?.date ?? new Date()).toISOString(),
                payload: { uid: msg.uid, folder: cfg.folder ?? 'INBOX' },
              },
              'tenant_id,source,external_id',
            );
            inserted += 1;
          }
        } finally {
          lock.release();
        }
        await client.logout();
        client = null;

        await dbUpdate('integrations', `id=eq.${integration.id}`, {
          last_sync_at: new Date().toISOString(),
          last_error: null,
        });
        results.push({ integrationId: integration.id, fetched, inserted });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        try {
          if (client) await client.logout();
        } catch {
          /* yoksay */
        }
        await dbUpdate('integrations', `id=eq.${integration.id}`, { last_error: message.slice(0, 500) }).catch(() => {});
        results.push({ integrationId: integration.id, fetched, inserted, error: message });
      }
    }

    return json({ ok: true, results });
  } catch (err) {
    console.error('mail-sync hatasi', err);
    return json({ error: err instanceof Error ? err.message : 'Beklenmeyen hata' }, 500);
  }
});
