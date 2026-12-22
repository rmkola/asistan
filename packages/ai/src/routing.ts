import type { AiProvider, AiTask } from './types.js';

export const DEFAULT_MODELS: Record<AiProvider, { strong: string; cheap: string }> = {
  openai: { strong: 'gpt-4o', cheap: 'gpt-4o-mini' },
  gemini: { strong: 'gemini-2.0-flash', cheap: 'gemini-2.0-flash-lite' },
  anthropic: { strong: 'claude-sonnet-4-5', cheap: 'claude-haiku-4-5' },
  deepseek: { strong: 'deepseek-chat', cheap: 'deepseek-chat' },
  local: { strong: 'local', cheap: 'local' },
};

export interface RouteDecision {
  tier: 'strong' | 'cheap';
  model: string;
}

/** Goreve gore model secimi: komut anlama guclu model, ozet/brifing ucuz model. */
export function chooseModel(provider: AiProvider, task: AiTask, config?: { model?: string; cheapModel?: string }): RouteDecision {
  const defaults = DEFAULT_MODELS[provider];
  const cheapTasks: AiTask[] = ['summarize', 'briefing', 'suggest', 'match_customer'];
  if (cheapTasks.includes(task)) {
    return { tier: 'cheap', model: config?.cheapModel ?? defaults.cheap };
  }
  return { tier: 'strong', model: config?.model ?? defaults.strong };
}

export const DEFAULT_BASE_URLS: Record<AiProvider, string | undefined> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  local: undefined,
};
