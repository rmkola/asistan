function parse(dateStr: string): { y: number; m: number; d: number } {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Gecersiz tarih: ${dateStr}`);
  return { y, m, d };
}

export function toDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromDateStr(dateStr: string): Date {
  const { y, m, d } = parse(dateStr);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(dateStr: string, days: number): string {
  const dt = fromDateStr(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return toDateStr(dt);
}

/** Haftanin ilk gunu (Pazartesi) YYYY-MM-DD. */
export function startOfWeekStr(dateStr: string): string {
  const d = fromDateStr(dateStr);
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(dateStr, -dow);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthStartStr(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export function monthEndStr(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth(year, month)).padStart(2, '0')}`;
}

export function eachMonth(from: string, to: string): Array<{ year: number; month: number }> {
  const start = parse(from);
  const end = parse(to);
  const out: Array<{ year: number; month: number }> = [];
  let y = start.y;
  let m = start.m;
  while (y < end.y || (y === end.y && m <= end.m)) {
    out.push({ year: y, month: m });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function compareYearMonth(a: { year: number; month: number }, b: { year: number; month: number }): number {
  if (a.year !== b.year) return a.year - b.year;
  return a.month - b.month;
}

export function isBetweenDays(tsIso: string, from: string, to: string): boolean {
  const day = toDateStr(new Date(tsIso));
  return day >= from.slice(0, 10) && day <= to.slice(0, 10);
}

export function nowDateTimeTr(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}
