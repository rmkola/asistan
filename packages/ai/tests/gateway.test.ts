import { describe, expect, it } from 'vitest';
import {
  GatewayError,
  QuotaExceededError,
  buildProvidersFromEnv,
  runAiTask,
  type FetchLike,
  type ProviderConfig,
} from '../src/index.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function openAiOk(text: string, usage = { prompt_tokens: 10, completion_tokens: 5 }, headers: Record<string, string> = {}) {
  return jsonResponse({ choices: [{ message: { content: text } }], usage }, 200, headers);
}

const req = { task: 'parse_command' as const, system: 'sistem', messages: [{ role: 'user' as const, content: '500 lira gider' }], json: true };

describe('AI gateway', () => {
  it('ilk saglayici basarisizsa sonrakine gecer ve denemeleri raporlar', async () => {
    const providers: ProviderConfig[] = [
      { provider: 'openai', apiKey: 'k1' },
      { provider: 'gemini', apiKey: 'k2' },
    ];
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      calls.push(input);
      if (input.includes('openai.com')) return jsonResponse({ error: 'rate limit' }, 429);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok-gemini' }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 } });
    };

    const res = await runAiTask(req, { providers, fetchImpl });
    expect(res.provider).toBe('gemini');
    expect(res.text).toBe('ok-gemini');
    expect(res.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
    expect(res.attempts).toHaveLength(1);
    expect(res.attempts[0]?.provider).toBe('openai');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('api.openai.com');
    expect(calls[1]).toContain('generativelanguage.googleapis.com');
  });

  it('OpenAI istegi dogru govde ve basliklarla gider, kota basliklarini okur', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    let capturedAuth: string | null = null;
    const fetchImpl: FetchLike = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body));
      capturedAuth = (init?.headers as Record<string, string>).authorization ?? null;
      return openAiOk('{"intent":"record_expense"}', { prompt_tokens: 20, completion_tokens: 4 }, {
        'x-ratelimit-remaining-tokens': '12000',
        'x-ratelimit-remaining-requests': '58',
        'x-ratelimit-limit-tokens': '20000',
      });
    };
    const res = await runAiTask(req, { providers: [{ provider: 'openai', apiKey: 'sk-abc' }], fetchImpl });
    expect(capturedAuth).toBe('Bearer sk-abc');
    expect(capturedBody).toMatchObject({
      model: 'gpt-4o',
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: 'sistem' }, { role: 'user', content: '500 lira gider' }],
    });
    expect(res.remainingQuota).toMatchObject({ remainingTokens: 12000, remainingRequests: 58, limitTokens: 20000 });
    expect(res.model).toBe('gpt-4o');
  });

  it('deepseek OpenAI uyumlu uc noktayi kullanir', async () => {
    let url = '';
    let capturedModel = '';
    const fetchImpl: FetchLike = async (input, init) => {
      url = input;
      capturedModel = JSON.parse(String(init?.body)).model;
      return openAiOk('ok');
    };
    const res = await runAiTask({ ...req, task: 'summarize', json: false }, { providers: [{ provider: 'deepseek', apiKey: 'ds' }], fetchImpl });
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(capturedModel).toBe('deepseek-chat');
    expect(res.text).toBe('ok');
  });

  it('anthropic mesaj uc noktasini ve basliklarini kullanir', async () => {
    let url = '';
    let headers: Record<string, string> = {};
    const fetchImpl: FetchLike = async (input, init) => {
      url = input;
      headers = init?.headers as Record<string, string>;
      return jsonResponse(
        { content: [{ type: 'text', text: 'merhaba' }], usage: { input_tokens: 11, output_tokens: 2 } },
        200,
        { 'anthropic-ratelimit-tokens-remaining': '5000' },
      );
    };
    const res = await runAiTask(req, { providers: [{ provider: 'anthropic', apiKey: 'ant' }], fetchImpl });
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers['x-api-key']).toBe('ant');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(res.text).toBe('merhaba');
    expect(res.usage).toEqual({ inputTokens: 11, outputTokens: 2 });
    expect(res.remainingQuota).toMatchObject({ remainingTokens: 5000 });
  });

  it('bos yanit sonraki saglayiciya gecer', async () => {
    const providers: ProviderConfig[] = [
      { provider: 'openai', apiKey: 'a' },
      { provider: 'deepseek', apiKey: 'b' },
    ];
    const fetchImpl: FetchLike = async (input) => (input.includes('openai') ? openAiOk('   ') : openAiOk('dolu'));
    const res = await runAiTask(req, { providers, fetchImpl });
    expect(res.provider).toBe('deepseek');
    expect(res.attempts[0]?.error).toContain('Bos yanit');
  });

  it('tum saglayicilar basarisizsa GatewayError firlatir', async () => {
    const fetchImpl: FetchLike = async () => jsonResponse({ error: 'down' }, 503);
    await expect(
      runAiTask(req, { providers: [{ provider: 'openai', apiKey: 'a' }], fetchImpl }),
    ).rejects.toBeInstanceOf(GatewayError);
  });

  it('API anahtari olmayan saglayiciyi atlar', async () => {
    let called = 0;
    const fetchImpl: FetchLike = async () => {
      called += 1;
      return openAiOk('ok');
    };
    const res = await runAiTask(req, {
      providers: [{ provider: 'openai', apiKey: '' }, { provider: 'local', apiKey: '', baseUrl: 'http://localhost:11434/v1' }],
      fetchImpl,
    });
    expect(res.provider).toBe('local');
    expect(called).toBe(1);
    expect(res.attempts[0]).toEqual({ provider: 'openai', error: 'API anahtari yok' });
  });

  it('uygulama butcesi dolunca istek gonderilmez', async () => {
    let called = 0;
    const fetchImpl: FetchLike = async () => {
      called += 1;
      return openAiOk('ok');
    };
    await expect(
      runAiTask(req, { providers: [{ provider: 'openai', apiKey: 'a' }], fetchImpl, budgetRemainingTokens: 0 }),
    ).rejects.toBeInstanceOf(QuotaExceededError);
    expect(called).toBe(0);
  });

  it('preferCheap aciksa komut anlama gorevinde ucuz model kullanilir', async () => {
    let model = '';
    const fetchImpl: FetchLike = async (_input, init) => {
      model = JSON.parse(String(init?.body)).model;
      return openAiOk('ok');
    };
    await runAiTask(req, {
      providers: [{ provider: 'openai', apiKey: 'a', model: 'gpt-4o', cheapModel: 'gpt-4o-mini' }],
      fetchImpl,
      preferCheap: true,
    });
    expect(model).toBe('gpt-4o-mini');
  });
});

describe('ortamdan saglayici listesi', () => {
  it('sadece anahtari olanlari verilen sirayla kurar', () => {
    const providers = buildProvidersFromEnv({
      OPENAI_API_KEY: 'x',
      DEEPSEEK_API_KEY: 'y',
      LOCAL_AI_BASE_URL: 'http://localhost:11434/v1',
      AI_PROVIDER_ORDER: 'openai,gemini,deepseek,local',
    });
    expect(providers.map((p) => p.provider)).toEqual(['openai', 'deepseek', 'local']);
    expect(providers[2]?.baseUrl).toBe('http://localhost:11434/v1');
  });

  it('varsayilan sira ve bos ortam', () => {
    expect(buildProvidersFromEnv({})).toEqual([]);
    expect(buildProvidersFromEnv({ GEMINI_API_KEY: 'g' }).map((p) => p.provider)).toEqual(['gemini']);
  });
});
