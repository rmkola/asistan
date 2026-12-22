export type Kurus = number;

export function toKurus(tl: number): Kurus {
  return Math.round(tl * 100);
}

export function fromKurus(kurus: Kurus): number {
  return kurus / 100;
}

export function roundKurus(value: number): Kurus {
  return Math.round(value);
}

export function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

const tryFormatter = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatTRY(kurus: Kurus): string {
  return tryFormatter.format(kurus / 100);
}

export function formatKurusPlain(kurus: Kurus): string {
  const sign = kurus < 0 ? '-' : '';
  const abs = Math.abs(Math.round(kurus));
  const lira = Math.floor(abs / 100);
  const cr = String(abs % 100).padStart(2, '0');
  const withDots = String(lira).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${withDots},${cr}`;
}
