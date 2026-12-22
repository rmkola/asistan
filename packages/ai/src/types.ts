export type AiProvider = 'openai' | 'gemini' | 'anthropic' | 'deepseek' | 'local';

export const AI_PROVIDERS: AiProvider[] = ['openai', 'gemini', 'anthropic', 'deepseek', 'local'];

export type AiTask =
  | 'parse_command'
  | 'summarize'
  | 'briefing'
  | 'suggest'
  | 'match_customer'
  | 'reply';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProviderConfig {
  provider: AiProvider;
  apiKey: string;
  baseUrl?: string;
  /** Guclu model (komut anlama, yanit) */
  model?: string;
  /** Ucuz/hizli model (ozet, brifing, oneri) */
  cheapModel?: string;
}

export interface GenerateParams {
  system: string;
  messages: AiMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  json?: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface RemainingQuota {
  remainingTokens?: number;
  remainingRequests?: number;
  limitTokens?: number;
  resetAt?: string;
  raw?: Record<string, string>;
}

export interface ProviderResult {
  text: string;
  usage: TokenUsage;
  remainingQuota?: RemainingQuota | null;
  raw?: unknown;
}
