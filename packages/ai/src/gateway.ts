import { generateWithProvider, type FetchLike } from './providers.js';
import { chooseModel } from './routing.js';
import type { AiMessage, AiTask, ProviderConfig, ProviderResult, RemainingQuota, TokenUsage } from './types.js';

export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

export class GatewayError extends Error {
  attempts: Array<{ provider: string; error: string }>;
  constructor(message: string, attempts: Array<{ provider: string; error: string }>) {
    super(message);
    this.name = 'GatewayError';
    this.attempts = attempts;
  }
}

export interface GatewayRequest {
  task: AiTask;
  system: string;
  messages: AiMessage[];
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GatewayOptions {
  providers: ProviderConfig[];
  fetchImpl?: FetchLike;
  /** Uygulama kontoru icin kalan token; 0 veya altindaysa istek reddedilir. null/undefined = sinirsiz */
  budgetRemainingTokens?: number | null;
  /** Uygulama kontoru az kaldiysa (<= %20) yalnizca ucuz model/oncelikli saglayici tercih edilebilir */
  preferCheap?: boolean;
}

export interface GatewayResult {
  provider: ProviderConfig['provider'];
  model: string;
  text: string;
  usage: TokenUsage;
  remainingQuota?: RemainingQuota | null;
  attempts: Array<{ provider: string; error: string }>;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * Gorevi saglayicilar uzerinde sirayla dener; hata/kesintide sonraki saglayiciya gecer.
 * Saglayici secimi ve model yonlendirmesi (guclu/ucuz) burada yapilir.
 */
export async function runAiTask(req: GatewayRequest, opts: GatewayOptions): Promise<GatewayResult> {
  if (opts.budgetRemainingTokens != null && opts.budgetRemainingTokens <= 0) {
    throw new QuotaExceededError('Yapay zeka kotaniz doldu. Kendi API anahtarinizi tanimlayin veya yeni donemi bekleyin.');
  }
  if (!opts.providers.length) {
    throw new Error('Yapilandirilmis AI saglayicisi yok');
  }

  const attempts: Array<{ provider: string; error: string }> = [];

  for (const config of opts.providers) {
    if (!config.apiKey && config.provider !== 'local') {
      attempts.push({ provider: config.provider, error: 'API anahtari yok' });
      continue;
    }
    const route = chooseModel(config.provider, req.task, {
      ...(config.model ? { model: config.model } : {}),
      ...(config.cheapModel ? { cheapModel: config.cheapModel } : {}),
    });
    const model = opts.preferCheap && route.tier === 'strong' && config.cheapModel ? config.cheapModel : route.model;

    try {
      const result: ProviderResult = await generateWithProvider(
        config,
        {
          task: req.task,
          system: req.system,
          messages: req.messages,
          model,
          ...(req.json != null ? { json: req.json } : {}),
          ...(req.temperature != null ? { temperature: req.temperature } : {}),
          ...(req.maxOutputTokens != null ? { maxOutputTokens: req.maxOutputTokens } : {}),
        },
        opts.fetchImpl,
      );
      if (!result.text || !result.text.trim()) {
        throw new Error('Bos yanit');
      }
      return {
        provider: config.provider,
        model,
        text: result.text,
        usage: result.usage,
        remainingQuota: result.remainingQuota ?? null,
        attempts,
      };
    } catch (err) {
      attempts.push({ provider: config.provider, error: errorMessage(err) });
    }
  }

  const summary = attempts.map((a) => `${a.provider}: ${a.error}`).join(' | ');
  throw new GatewayError(`Tum AI saglayicilari basarisiz oldu (${summary})`, attempts);
}

/** Yapilandirilacak saglayici listesini ortam degiskenlerinden uretir (Edge Function / sunucu). */
export function buildProvidersFromEnv(env: Record<string, string | undefined>): ProviderConfig[] {
  const order = (env.AI_PROVIDER_ORDER ?? 'openai,gemini,anthropic,deepseek,local')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const map: Record<string, ProviderConfig | null> = {
    openai: env.OPENAI_API_KEY ? { provider: 'openai', apiKey: env.OPENAI_API_KEY } : null,
    gemini: env.GEMINI_API_KEY ? { provider: 'gemini', apiKey: env.GEMINI_API_KEY } : null,
    anthropic: env.ANTHROPIC_API_KEY ? { provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY } : null,
    deepseek: env.DEEPSEEK_API_KEY ? { provider: 'deepseek', apiKey: env.DEEPSEEK_API_KEY } : null,
    local:
      env.LOCAL_AI_BASE_URL
        ? { provider: 'local', apiKey: env.LOCAL_AI_API_KEY ?? '', baseUrl: env.LOCAL_AI_BASE_URL }
        : null,
  };
  const providers: ProviderConfig[] = [];
  for (const name of order) {
    const cfg = map[name];
    if (cfg) {
      if (name === 'openai' && env.OPENAI_MODEL) cfg.model = env.OPENAI_MODEL;
      if (name === 'gemini' && env.GEMINI_MODEL) cfg.model = env.GEMINI_MODEL;
      if (name === 'anthropic' && env.ANTHROPIC_MODEL) cfg.model = env.ANTHROPIC_MODEL;
      if (name === 'deepseek' && env.DEEPSEEK_MODEL) cfg.model = env.DEEPSEEK_MODEL;
      if (name === 'local' && env.LOCAL_AI_MODEL) cfg.model = env.LOCAL_AI_MODEL;
      providers.push(cfg);
    }
  }
  return providers;
}
