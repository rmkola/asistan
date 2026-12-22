export type QuotaLevel = 'ok' | 'warning' | 'exceeded';

export interface QuotaEvaluation {
  level: QuotaLevel;
  usedPct: number;
  remainingTokens: number;
  shouldNotify: boolean;
}

/**
 * AI saglayici token/kontor kotasi degerlendirmesi.
 * %80 ve uzeri: uyari, %100 ve uzeri: limit doldu.
 */
export function evaluateTokenQuota(usedTokens: number, limitTokens: number | null | undefined): QuotaEvaluation {
  if (limitTokens == null || limitTokens <= 0) {
    return { level: 'ok', usedPct: 0, remainingTokens: Number.POSITIVE_INFINITY, shouldNotify: false };
  }
  const used = Math.max(0, usedTokens);
  const usedPct = Math.round((used * 10000) / limitTokens) / 100;
  const remainingTokens = Math.max(0, limitTokens - used);
  if (used >= limitTokens) return { level: 'exceeded', usedPct, remainingTokens, shouldNotify: true };
  if (used >= limitTokens * 0.8) return { level: 'warning', usedPct, remainingTokens, shouldNotify: true };
  return { level: 'ok', usedPct, remainingTokens, shouldNotify: false };
}

export interface QuotaNotificationState {
  warnedAt80: boolean;
  warnedAt100: boolean;
}

/** Ayni esik icin tekrar bildirim uretmemek uzere durum gunceller. */
export function nextQuotaNotification(
  evaluation: QuotaEvaluation,
  state: QuotaNotificationState,
): { notify: boolean; level: QuotaLevel; state: QuotaNotificationState } {
  if (evaluation.level === 'exceeded' && !state.warnedAt100) {
    return { notify: true, level: 'exceeded', state: { ...state, warnedAt80: true, warnedAt100: true } };
  }
  if (evaluation.level === 'warning' && !state.warnedAt80) {
    return { notify: true, level: 'warning', state: { ...state, warnedAt80: true } };
  }
  return { notify: false, level: evaluation.level, state };
}
