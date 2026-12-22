import { z } from 'zod';
import type { PaymentMethod } from '@asistan/core';

export const ASSISTANT_INTENTS = [
  'create_sale',
  'record_collection',
  'record_payment',
  'record_expense',
  'create_purchase',
  'create_customer',
  'create_job',
  'query_customer_balance',
  'query_stock',
  'query_payment_balance',
  'set_fixed_expense',
  'add_reminder',
  'unknown',
] as const;

export type AssistantIntent = (typeof ASSISTANT_INTENTS)[number];

export const WRITE_INTENTS: AssistantIntent[] = [
  'create_sale',
  'record_collection',
  'record_payment',
  'record_expense',
  'create_purchase',
  'create_customer',
  'create_job',
  'set_fixed_expense',
  'add_reminder',
];

export const OWNER_ONLY_INTENTS: AssistantIntent[] = ['set_fixed_expense'];

const rawItemSchema = z.object({
  kind: z.enum(['product', 'service']).nullish(),
  product_name: z.string().nullish(),
  product_service_id: z.string().nullish(),
  description: z.string().nullish(),
  qty: z.number().positive().nullish(),
  unit_price_tl: z.number().nonnegative().nullish(),
  unit_cost_tl: z.number().nonnegative().nullish(),
});

const rawActionSchema = z.object({
  intent: z.enum(ASSISTANT_INTENTS),
  confidence: z.number().min(0).max(1).nullish(),
  explanation: z.string().nullish(),
  needs_confirmation: z.boolean().nullish(),
  customer_name: z.string().nullish(),
  supplier_name: z.string().nullish(),
  amount_tl: z.number().nonnegative().nullish(),
  method: z.enum(['cash', 'bank', 'pos', 'credit', 'other']).nullish(),
  description: z.string().nullish(),
  items: z.array(rawItemSchema).nullish(),
  title: z.string().nullish(),
  remind_at: z.string().nullish(),
  category: z.string().nullish(),
  period: z.enum(['today', 'week', 'month']).nullish(),
});

export type RawAssistantAction = z.infer<typeof rawActionSchema>;

export interface NormalizedItem {
  kind: 'product' | 'service';
  productName?: string;
  productServiceId?: string;
  description?: string;
  qty: number;
  unitPriceKurus?: number;
  unitCostKurus?: number;
}

export interface NormalizedAction {
  intent: AssistantIntent;
  confidence: number;
  explanation: string;
  needsConfirmation: boolean;
  customerName?: string;
  supplierName?: string;
  amountKurus?: number;
  method?: PaymentMethod;
  description?: string;
  items: NormalizedItem[];
  title?: string;
  remindAt?: string;
  category?: string;
  period?: 'today' | 'week' | 'month';
}

export class AiParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiParseError';
  }
}

function stripToJson(text: string): string {
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return s;
}

function cleanString(value: string | null | undefined): string | undefined {
  if (value == null) return undefined;
  const t = value.trim();
  return t.length ? t : undefined;
}

function tlToKurus(tl: number | null | undefined): number | undefined {
  if (tl == null) return undefined;
  return Math.round(tl * 100);
}

/**
 * Modelin dondurdugu metni (JSON) dogrular ve normalize eder.
 * Tutarlar TL'den kuruşa cevrilir; yazma niyetleri her zaman onay gerektirir.
 */
export function parseAssistantAction(rawText: string): NormalizedAction {
  let json: unknown;
  try {
    json = JSON.parse(stripToJson(rawText));
  } catch {
    throw new AiParseError('Model yaniti gecerli JSON degil');
  }

  const parsed = rawActionSchema.safeParse(json);
  if (!parsed.success) {
    throw new AiParseError(`Komut semasi gecersiz: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  const raw = parsed.data;
  const isWrite = WRITE_INTENTS.includes(raw.intent);

  return {
    intent: raw.intent,
    confidence: raw.confidence ?? 0.5,
    explanation: cleanString(raw.explanation) ?? '',
    needsConfirmation: isWrite ? true : (raw.needs_confirmation ?? false),
    customerName: cleanString(raw.customer_name),
    supplierName: cleanString(raw.supplier_name),
    amountKurus: tlToKurus(raw.amount_tl),
    method: raw.method ?? undefined,
    description: cleanString(raw.description),
    items: (raw.items ?? []).map((item) => ({
      kind: item.kind ?? 'product',
      productName: cleanString(item.product_name),
      productServiceId: cleanString(item.product_service_id),
      description: cleanString(item.description),
      qty: item.qty ?? 1,
      unitPriceKurus: tlToKurus(item.unit_price_tl),
      unitCostKurus: tlToKurus(item.unit_cost_tl),
    })),
    title: cleanString(raw.title),
    remindAt: cleanString(raw.remind_at),
    category: cleanString(raw.category),
    period: raw.period ?? undefined,
  };
}

export const ASSISTANT_ACTION_JSON_EXAMPLE = `{
  "intent": "create_sale",
  "confidence": 0.95,
  "explanation": "Ahmet'e 2 adet yag filtresi satis, 500 TL, nakit",
  "needs_confirmation": true,
  "customer_name": "Ahmet",
  "supplier_name": null,
  "amount_tl": 500,
  "method": "cash",
  "description": null,
  "items": [
    { "kind": "product", "product_name": "Yag filtresi", "product_service_id": null, "description": null, "qty": 2, "unit_price_tl": 250, "unit_cost_tl": null }
  ],
  "title": null,
  "remind_at": null,
  "category": null,
  "period": null
}`;
