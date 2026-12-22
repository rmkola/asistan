import AsyncStorage from '@react-native-async-storage/async-storage';
import { functionsBaseUrl, supabase, supabaseAnonKey } from './supabase';

export type GatewayAction =
  | 'parse_command'
  | 'summarize'
  | 'briefing'
  | 'suggest'
  | 'match_customer'
  | 'quota'
  | 'set_byok'
  | 'delete_byok'
  | 'list_byok'
  | 'reply';

export interface GatewayErrorShape extends Error {
  code?: string;
  status?: number;
}

export async function callGateway<T = Record<string, unknown>>(
  action: GatewayAction,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw Object.assign(new Error('Oturum gerekli'), { code: 'no_session' });

  let res: Response;
  try {
    res = await fetch(`${functionsBaseUrl}/ai-gateway`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${session.access_token}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch {
    throw Object.assign(new Error('Internet baglantisi yok. Tekrar deneyin.'), { code: 'network' });
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error : `AI istegi basarisiz (HTTP ${res.status})`;
    throw Object.assign(new Error(message), { code: typeof data.code === 'string' ? data.code : undefined, status: res.status });
  }
  return data as T;
}

// ---------- Normalize taslak (gateway parse_command yaniti) ----------
export type DraftIntent =
  | 'create_sale'
  | 'record_collection'
  | 'record_payment'
  | 'record_expense'
  | 'create_purchase'
  | 'create_customer'
  | 'create_job'
  | 'query_customer_balance'
  | 'query_stock'
  | 'query_payment_balance'
  | 'set_fixed_expense'
  | 'add_reminder'
  | 'unknown';

export interface DraftItem {
  kind: 'product' | 'service';
  productName?: string;
  productServiceId?: string;
  description?: string;
  qty: number;
  unitPriceKurus?: number;
  unitCostKurus?: number;
}

export interface Draft {
  intent: DraftIntent;
  confidence: number;
  explanation: string;
  needsConfirmation: boolean;
  customerName?: string;
  supplierName?: string;
  amountKurus?: number;
  method?: 'cash' | 'bank' | 'pos' | 'credit' | 'other';
  description?: string;
  items: DraftItem[];
  title?: string;
  remindAt?: string;
  category?: string;
  period?: 'today' | 'week' | 'month';
}

export interface ParseCommandResponse {
  ok: boolean;
  provider: string;
  model: string;
  source: 'app' | 'byok';
  usage: { inputTokens: number; outputTokens: number };
  remainingQuota?: Record<string, unknown> | null;
  draft?: Draft;
  budgetRemainingTokens?: number;
  quotaNotification?: { level: string; message: string | null } | null;
}

export interface QuotaResponse {
  usedToday: number;
  usedMonth: number;
  limits: { daily?: number; monthly?: number };
  remainingTokens: number | null;
  dailyPct: number | null;
  monthlyPct: number | null;
  level: 'ok' | 'warning' | 'exceeded';
  providerQuota?: { provider: string; model: string; remaining_quota: Record<string, unknown> | null; created_at: string } | null;
}

// ---------- Kota uyarisi (gunluk tekrar engelleme) ----------
const QUOTA_KEY = 'asistan_quota_warn_v1';

export async function checkQuotaAndNotify(showNotification: (title: string, body: string) => Promise<void>): Promise<QuotaResponse | null> {
  try {
    const quota = await callGateway<QuotaResponse>('quota');
    if (quota.level === 'ok') return quota;

    const day = new Date().toISOString().slice(0, 10);
    const raw = await AsyncStorage.getItem(QUOTA_KEY);
    const state = raw ? (JSON.parse(raw) as { day: string; warned80: boolean; warned100: boolean }) : { day, warned80: false, warned100: false };
    if (state.day !== day) {
      state.day = day;
      state.warned80 = false;
      state.warned100 = false;
    }
    let shouldNotify = false;
    if (quota.level === 'exceeded' && !state.warned100) {
      state.warned80 = true;
      state.warned100 = true;
      shouldNotify = true;
    } else if (quota.level === 'warning' && !state.warned80) {
      state.warned80 = true;
      shouldNotify = true;
    }
    await AsyncStorage.setItem(QUOTA_KEY, JSON.stringify(state));
    if (shouldNotify) {
      const pct = Math.max(quota.dailyPct ?? 0, quota.monthlyPct ?? 0);
      const body =
        quota.level === 'exceeded'
          ? `Yapay zeka kotan doldu (%${pct}). Ayarlardan kendi API anahtarini tanimlayabilir veya yeni donemi bekleyebilirsin.`
          : `Yapay zeka kotan %${pct} seviyesine ulasti. Kendi API anahtarini tanimlamayi dusunebilirsin.`;
      await showNotification('Asistan - token uyarisi', body);
    }
    return quota;
  } catch {
    return null;
  }
}
