import { DEFAULT_BASE_URLS, chooseModel } from './routing.js';
import type { AiMessage, AiTask, GenerateParams, ProviderConfig, ProviderResult, RemainingQuota } from './types.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AdapterRequest extends GenerateParams {
  task: AiTask;
  model?: string;
}

function trimBase(url: string): string {
  return url.replace(/\/+$/, '');
}

function toNumber(value: string | null | undefined): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function openAiQuota(headers: Headers): RemainingQuota | null {
  const remainingTokens = toNumber(headers.get('x-ratelimit-remaining-tokens'));
  const remainingRequests = toNumber(headers.get('x-ratelimit-remaining-requests'));
  const limitTokens = toNumber(headers.get('x-ratelimit-limit-tokens'));
  const resetAt = headers.get('x-ratelimit-reset-tokens') ?? undefined;
  if (remainingTokens == null && remainingRequests == null) return null;
  return { remainingTokens, remainingRequests, limitTokens, resetAt };
}

function anthropicQuota(headers: Headers): RemainingQuota | null {
  const remainingTokens = toNumber(headers.get('anthropic-ratelimit-tokens-remaining'));
  const remainingRequests = toNumber(headers.get('anthropic-ratelimit-requests-remaining'));
  const limitTokens = toNumber(headers.get('anthropic-ratelimit-tokens-limit'));
  const resetAt = headers.get('anthropic-ratelimit-tokens-reset') ?? undefined;
  if (remainingTokens == null && remainingRequests == null) return null;
  return { remainingTokens, remainingRequests, limitTokens, resetAt };
}

function messagesForOpenAi(system: string, messages: AiMessage[]): Array<{ role: string; content: string }> {
  return [{ role: 'system', content: system }, ...messages];
}

async function errorText(res: Response): Promise<string> {
  let body = '';
  try {
    body = await res.text();
  } catch {
    body = '';
  }
  return `HTTP ${res.status}${body ? `: ${body.slice(0, 500)}` : ''}`;
}

async function openAiCompatible(
  config: ProviderConfig,
  req: AdapterRequest,
  fetchImpl: FetchLike,
  baseUrl: string,
): Promise<ProviderResult> {
  const model = req.model ?? chooseModel(config.provider, req.task, config).model;
  const body: Record<string, unknown> = {
    model,
    messages: messagesForOpenAi(req.system, req.messages),
    temperature: req.temperature ?? 0.2,
  };
  if (req.maxOutputTokens) body.max_tokens = req.maxOutputTokens;
  if (req.json) body.response_format = { type: 'json_object' };

  const res = await fetchImpl(`${trimBase(baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${config.provider} hatasi: ${await errorText(res)}`);

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content ?? '';
  return {
    text,
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    },
    remainingQuota: openAiQuota(res.headers),
    raw: data,
  };
}

async function gemini(config: ProviderConfig, req: AdapterRequest, fetchImpl: FetchLike): Promise<ProviderResult> {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URLS.gemini!;
  const model = req.model ?? chooseModel(config.provider, req.task, config).model;
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig: {
      temperature: req.temperature ?? 0.2,
      ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const url = `${trimBase(baseUrl)}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`gemini hatasi: ${await errorText(res)}`);

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  return {
    text,
    usage: {
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    },
    remainingQuota: null,
    raw: data,
  };
}

async function anthropic(config: ProviderConfig, req: AdapterRequest, fetchImpl: FetchLike): Promise<ProviderResult> {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URLS.anthropic!;
  const model = req.model ?? chooseModel(config.provider, req.task, config).model;
  const body: Record<string, unknown> = {
    model,
    max_tokens: req.maxOutputTokens ?? 1024,
    temperature: req.temperature ?? 0.2,
    system: req.system,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
  };
  const res = await fetchImpl(`${trimBase(baseUrl)}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`anthropic hatasi: ${await errorText(res)}`);

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = (data.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('');
  return {
    text,
    usage: {
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
    },
    remainingQuota: anthropicQuota(res.headers),
    raw: data,
  };
}

/** Saglayici bagimsiz tek cagri. */
export async function generateWithProvider(
  config: ProviderConfig,
  req: AdapterRequest,
  fetchImpl: FetchLike = fetch,
): Promise<ProviderResult> {
  switch (config.provider) {
    case 'openai':
      return openAiCompatible(config, req, fetchImpl, config.baseUrl ?? DEFAULT_BASE_URLS.openai!);
    case 'deepseek':
      return openAiCompatible(config, req, fetchImpl, config.baseUrl ?? DEFAULT_BASE_URLS.deepseek!);
    case 'local': {
      if (!config.baseUrl) throw new Error('local saglayici icin baseUrl zorunlu');
      return openAiCompatible(config, req, fetchImpl, config.baseUrl);
    }
    case 'gemini':
      return gemini(config, req, fetchImpl);
    case 'anthropic':
      return anthropic(config, req, fetchImpl);
    default: {
      const _exhaustive: never = config.provider;
      throw new Error(`Bilinmeyen saglayici: ${String(_exhaustive)}`);
    }
  }
}
