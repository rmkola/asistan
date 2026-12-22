import { formatKurusPlain, toDateStr } from "@asistan/core";

export function tl(kurus: number | null | undefined): string {
  if (kurus == null) return "-";
  return `${formatKurusPlain(Math.round(kurus))} TL`;
}

export function tlSigned(kurus: number | null | undefined): string {
  if (kurus == null) return "-";
  return `${kurus > 0 ? "+" : ""}${formatKurusPlain(Math.round(kurus))} TL`;
}

export function todayStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(new Date());
  return parts;
}

export function monthStartStr(): string {
  return `${todayStr().slice(0, 7)}-01`;
}

export function monthEndStr(dateStr: string = todayStr()): string {
  const [y, m] = dateStr.split("-").map(Number);
  return toDateStr(new Date(Date.UTC(y!, m!, 0)));
}

export function daysAgoStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return toDateStr(d);
}

export function dateLabel(iso: string | null | undefined): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso.slice(0, 16);
  }
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  try {
    return new Date(iso).toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function pct(v: number | null | undefined): string {
  if (v == null) return "-";
  return `%${v.toFixed(2).replace(".", ",")}`;
}

export function parseTlToKurus(input: string): number {
  const cleaned = input.replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export function kurusToInput(kurus: number): string {
  return formatKurusPlain(Math.round(kurus));
}

export const ROLE_LABELS: Record<string, string> = {
  owner: "Isletme Sahibi",
  manager: "Yonetici",
  staff: "Calisan",
  accountant: "Muhasebeci",
};

export const TYPE_LABELS: Record<string, string> = {
  sale: "Satis",
  collection: "Tahsilat",
  payment: "Tedarikci Odemesi",
  expense: "Gider",
  purchase: "Alis",
};

export const METHOD_LABELS: Record<string, string> = {
  cash: "Nakit",
  bank: "Havale/EFT",
  pos: "Kart/POS",
  credit: "Veresiye",
  other: "Diger",
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  open: "Acik",
  in_progress: "Devam ediyor",
  done: "Tamamlandi",
  cancelled: "Iptal",
};
