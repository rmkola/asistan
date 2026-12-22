function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) {
    throw new Error(`Gecersiz saat: ${hhmm}`);
  }
  return h * 60 + m;
}

/**
 * Sessiz saat araliginda mi? Gece yarisini asan araliklari destekler
 * (orn. 22:00 - 07:00).
 */
export function isQuietTime(nowHHMM: string, quietStart: string, quietEnd: string): boolean {
  const now = toMinutes(nowHHMM);
  const start = toMinutes(quietStart);
  const end = toMinutes(quietEnd);
  if (start === end) return false;
  if (start < end) return now >= start && now < end;
  return now >= start || now < end;
}

export function canNotify(nowHHMM: string, quietStart: string, quietEnd: string): boolean {
  return !isQuietTime(nowHHMM, quietStart, quietEnd);
}
