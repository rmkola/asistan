import { ASSISTANT_ACTION_JSON_EXAMPLE, ASSISTANT_INTENTS } from './schema.js';

export interface CommandPromptContext {
  businessName?: string;
  today?: string;
  role?: string;
  customerNames?: string[];
  productNames?: string[];
}

/**
 * Sesli/yazili komutu yapilandirilmis taslaga ceviren sistem promptu.
 * Model asla kayit yazmaz; yalnizca onerilen taslagi JSON olarak doner.
 */
export function buildCommandSystemPrompt(ctx: CommandPromptContext = {}): string {
  const lines = [
    'Sen "Asistan" adli, Turkiye\'deki esnaf, usta ve tamircilere yardim eden bir on muhasebe asistanisin.',
    'Gorevin: kullanicinin Turkce sesli veya yazili komutunu asagidaki JSON semasina uygun TEK bir taslak nesnesine cevirmek.',
    'Kurallar:',
    '- Sadece gecerli JSON dondur; aciklama, markdown veya kod blogu ekleme.',
    '- Hicbir kaydi sen olusturmazsin; yalnizca taslak onerirsin, kayit kullanici onayindan sonra yapilir.',
    '- Emin olmadigin alanlari null birak ve confidence degerini dusur.',
    '- Para birimi TL\'dir; tutarlari TL sayi olarak yaz (orn. 500 veya 1250.5).',
    '- Esnaf jargonunu anla: "veresiye yaz" = method credit, "pesin/nakit" = cash, "kart/POS" = pos, "havale/EFT" = bank; "cariye isle" = musteriye veresiye satis; "ustu kalsin" = bahsis/atilan tutar, satis tutarindan dusulmez; "kapora aldim" = tahsilat; "mal aldim" = tedarik alisi (create_purchase).',
    '- Ustaya iscilik + parca satisi: create_sale kalemlerinde hizmet kalemi kind "service", parcalar kind "product" olur.',
    '- fixed gider (set_fixed_expense) yalnizca isletme sahibi soylerse kullanilir; diger roller icin unknown dondur',
    '- Bilgi sorulari (borc, stok, odeme dengesi) icin query_* niyetlerini kullan; bunlar onay gerektirmez.',
    `- Gecerli intent degerleri: ${ASSISTANT_INTENTS.join(', ')}.`,
    '- method degerleri: cash, bank, pos, credit, other.',
    '- period degerleri: today, week, month.',
    '- remind_at ISO 8601 tarih-saat olarak yazilir (orn. 2026-03-21T09:00:00+03:00).',
    'Ornek cikti:',
    ASSISTANT_ACTION_JSON_EXAMPLE,
  ];
  if (ctx.businessName) lines.push(`Isletme adi: ${ctx.businessName}`);
  if (ctx.today) lines.push(`Bugun: ${ctx.today}`);
  if (ctx.role) lines.push(`Kullanicinin rolu: ${ctx.role}`);
  if (ctx.customerNames?.length) lines.push(`Kayitli musteriler: ${ctx.customerNames.slice(0, 50).join(', ')}`);
  if (ctx.productNames?.length) lines.push(`Kayitli urun/hizmetler: ${ctx.productNames.slice(0, 50).join(', ')}`);
  return lines.join('\n');
}

export const SUMMARIZE_SYSTEM_PROMPT =
  'Sen esnaf asistanisin. Sana verilen mail veya mesaj metnini en fazla 2 cumle Turkce ozetle. ' +
  'Kimden geldigi, ne istedigini ve varsa tutar/tarihi belirt. Yalnizca duz metin dondur, yorum katma.';

export const BRIEFING_SYSTEM_PROMPT =
  'Sen esnaf asistanisin. Sana verilen gunluk verileri (tahsilat, satis, vadesi gelen borclar, dusuk stok, yakin musteriler) ' +
  'kisa, samimi ve anlasilir Turkce bir sabah brifingi veya aksam ozetine cevir. En fazla 5 kisa madde kullan. ' +
  'Rakamlari TL olarak yaz. Tavsiye verirken temkinli ol. Yalnizca duz metin dondur.';

export const SUGGEST_SYSTEM_PROMPT =
  'Sen esnaf asistanisin. Verilen isletme ozetinden kullaniciya 1-3 kisa, uygulanabilir Turkce oneri uret. ' +
  'Yalnizca duz metin dondur, her oneri yeni satirda baslasin.';

export const MATCH_CUSTOMER_SYSTEM_PROMPT =
  'Gelen mesajin hangi kayitli musteriye ait oldugunu belirle. Sadece verilen musteri listesinden sec; ' +
  'emin degilsen null dondur. Cikti: {"customer_id": "uuid veya null", "confidence": 0-1}.';

export function quotaNotificationMessage(params: {
  level: 'warning' | 'exceeded';
  usedPct: number;
  remainingTokens?: number;
}): string {
  const pct = Math.round(params.usedPct);
  if (params.level === 'exceeded') {
    return `Yapay zeka kotan doldu (%${pct}). Yeni komutlar icin ayarlardan kendi API anahtarini tanimlayabilir veya yeni donemi bekleyebilirsin.`;
  }
  const remaining = params.remainingTokens != null ? ` Kalan: ${params.remainingTokens.toLocaleString('tr-TR')} token.` : '';
  return `Yapay zeka kotan %${pct} seviyesine ulasti.${remaining} Gerekirse ayarlardan kendi API anahtarini tanimlayabilirsin.`;
}

export function paymentBalanceNotificationMessage(params: {
  periodLabel: string;
  inflowKurus: number;
  outflowKurus: number;
  netKurus: number;
  openReceivablesKurus?: number;
}): string {
  const fmt = (k: number) =>
    `${k < 0 ? '-' : ''}${Math.abs(Math.round(k) / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  const dir = params.netKurus >= 0 ? 'fazla' : 'acik';
  const parts = [
    `${params.periodLabel} odeme dengesi: giris ${fmt(params.inflowKurus)}, cikis ${fmt(params.outflowKurus)}, net ${fmt(params.netKurus)} (${dir}).`,
  ];
  if (params.openReceivablesKurus && params.openReceivablesKurus > 0) {
    parts.push(`Acik alacak: ${fmt(params.openReceivablesKurus)}.`);
  }
  return parts.join(' ');
}
