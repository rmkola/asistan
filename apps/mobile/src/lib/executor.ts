import { addDays, formatKurusPlain, monthEndStr, monthStartStr, startOfWeekStr, toDateStr } from '@asistan/core';
import {
  OfflineQueuedError,
  addReminder,
  createCustomer,
  createJob,
  getBalance,
  listCustomers,
  listProducts,
  rpcWrite,
  setFixedExpenseAmount,
  type Product,
  type Role,
} from './api';
import type { Draft } from './ai';

export interface ExecContext {
  tenantId: string;
  userId: string;
  role: Role;
}

export interface ExecResult {
  reply: string;
  changed: boolean;
}

const WRITE_INTENTS = new Set<Draft['intent']>([
  'create_sale',
  'record_collection',
  'record_payment',
  'record_expense',
  'create_purchase',
  'create_customer',
  'create_job',
  'set_fixed_expense',
  'add_reminder',
]);

export function needsConfirmation(draft: Draft): boolean {
  return WRITE_INTENTS.has(draft.intent);
}

function norm(s: string): string {
  return s.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
}

function findByName<T extends { name: string }>(list: T[], name?: string | null): T | null {
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  const exact = list.find((x) => norm(x.name) === n);
  if (exact) return exact;
  return list.find((x) => norm(x.name).includes(n) || n.includes(norm(x.name))) ?? null;
}

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

function resolveMethod(method: Draft['method']): 'cash' | 'bank' | 'pos' | 'credit' | 'other' {
  return method ?? 'cash';
}

interface SaleItemPayload {
  kind: 'product' | 'service';
  product_service_id: string | null;
  description: string;
  qty: number;
  unit_price_kurus: number;
}

async function buildSaleItems(draft: Draft, tenantId: string): Promise<SaleItemPayload[]> {
  const items: SaleItemPayload[] = [];
  const needsCatalog = draft.items.some((it) => !it.productServiceId);
  const products: Product[] = needsCatalog ? await listProducts(tenantId) : [];

  for (const it of draft.items) {
    let prod: Product | undefined;
    if (it.productServiceId) {
      prod = products.find((p) => p.id === it.productServiceId);
      if (!prod) {
        const all = products.length ? products : await listProducts(tenantId);
        prod = all.find((p) => p.id === it.productServiceId);
      }
      if (!prod) throw new Error(`Urun/hizmet bulunamadi (${it.productServiceId}).`);
    } else {
      const name = it.productName ?? it.description;
      const match = findByName(products, name);
      if (match) prod = match;
    }

    if (prod) {
      items.push({
        kind: prod.kind,
        product_service_id: prod.id,
        description: it.description ?? prod.name,
        qty: it.qty || 1,
        unit_price_kurus: it.unitPriceKurus ?? prod.sale_price_kurus,
      });
      continue;
    }

    const name = it.productName ?? it.description;
    if (!name) throw new Error('Satis kaleminde urun adi veya aciklama gerekli.');

    const kind = it.kind ?? 'product';
    if (kind === 'service' && it.unitPriceKurus != null) {
      items.push({ kind: 'service', product_service_id: null, description: name, qty: it.qty || 1, unit_price_kurus: it.unitPriceKurus });
      continue;
    }
    if (kind === 'product') {
      throw new Error(`"${name}" stokta bulunamadi. Stok bolumunden urunu ekleyin ya da komutu urun adiyla tekrarlayin.`);
    }
    throw new Error(`"${name}" hizmeti icin tutar belirtilmedi.`);
  }

  if (!items.length && draft.amountKurus && draft.amountKurus > 0) {
    items.push({
      kind: 'service',
      product_service_id: null,
      description: draft.description?.trim() || 'Satis',
      qty: 1,
      unit_price_kurus: draft.amountKurus,
    });
  }
  if (!items.length) throw new Error('Satista kalem veya tutar bulunamadi.');
  return items;
}

async function resolveCustomer(tenantId: string, name?: string | null, requiredLabel?: string) {
  const customers = await listCustomers(tenantId);
  if (!name) {
    if (requiredLabel) throw new Error(`${requiredLabel} icin musteri adi gerekli.`);
    return { customer: null, customers };
  }
  const customer = findByName(customers, name);
  if (!customer) throw new Error(`"${name}" adli musteri bulunamadi. Once Cariler bolumunden ekleyin.`);
  return { customer, customers };
}

export async function executeDraft(ctx: ExecContext, draft: Draft, declaredTotal?: number): Promise<ExecResult> {
  const method = resolveMethod(draft.method);

  try {
    switch (draft.intent) {
      case 'create_sale': {
        const { customer } = await resolveCustomer(
          ctx.tenantId,
          draft.customerName,
          method === 'credit' ? 'Veresiye satis' : undefined,
        );
        const items = await buildSaleItems(draft, ctx.tenantId);
        const total = items.reduce((sum, it) => sum + Math.round(it.qty * it.unit_price_kurus), 0);
        await rpcWrite(
          'create_sale',
          {
            p_tenant_id: ctx.tenantId,
            p_items: items,
            p_customer_id: customer?.cari_id ?? null,
            p_method: method,
            p_description: draft.description ?? 'Satis (asistan)',
            p_occurred_at: new Date().toISOString(),
            p_job_id: null,
            p_source: 'assistant',
          },
          `Satis: ${tl(total)}`,
        );
        const who = customer ? `${customer.name} adina ` : '';
        const stockNote = items.some((it) => it.product_service_id) ? ' Stok guncellendi.' : '';
        return {
          reply: `Satis kaydedildi: ${who}${tl(total)}, ${methodLabel(method)}.${stockNote}`,
          changed: true,
        };
      }

      case 'record_collection': {
        if (!draft.amountKurus || draft.amountKurus <= 0) throw new Error('Tahsilat tutari bulunamadi.');
        if (method === 'credit') throw new Error('Tahsilatta veresiye secilemez.');
        const { customer } = await resolveCustomer(ctx.tenantId, draft.customerName, 'Tahsilat');
        if (!customer) throw new Error('Musteri bulunamadi.');
        await rpcWrite(
          'record_collection',
          {
            p_tenant_id: ctx.tenantId,
            p_customer_id: customer.cari_id,
            p_amount_kurus: draft.amountKurus,
            p_method: method,
            p_description: draft.description ?? 'Tahsilat (asistan)',
            p_occurred_at: new Date().toISOString(),
            p_job_id: null,
            p_source: 'assistant',
          },
          `Tahsilat: ${customer.name} ${tl(draft.amountKurus)}`,
        );
        const newBalance = customer.balance_kurus - draft.amountKurus;
        return {
          reply: `Tahsilat kaydedildi: ${customer.name}'den ${tl(draft.amountKurus)} (${methodLabel(method)}). Kalan bakiye: ${tl(newBalance)}.`,
          changed: true,
        };
      }

      case 'record_payment': {
        if (!draft.amountKurus || draft.amountKurus <= 0) throw new Error('Odeme tutari bulunamadi.');
        if (method === 'credit') throw new Error('Odemede veresiye secilemez.');
        const { customer } = await resolveCustomer(ctx.tenantId, draft.supplierName ?? draft.customerName, 'Tedarikci odemesi');
        if (!customer) throw new Error('Tedarikci bulunamadi.');
        await rpcWrite(
          'record_payment',
          {
            p_tenant_id: ctx.tenantId,
            p_supplier_id: customer.cari_id,
            p_amount_kurus: draft.amountKurus,
            p_method: method,
            p_description: draft.description ?? 'Tedarikci odemesi (asistan)',
            p_occurred_at: new Date().toISOString(),
            p_source: 'assistant',
          },
          `Odeme: ${customer.name} ${tl(draft.amountKurus)}`,
        );
        return { reply: `Tedarikciye odeme kaydedildi: ${customer.name}, ${tl(draft.amountKurus)} (${methodLabel(method)}).`, changed: true };
      }

      case 'record_expense': {
        const amount = draft.amountKurus ?? declaredTotal ?? 0;
        if (amount <= 0) throw new Error('Gider tutari bulunamadi.');
        if (method === 'credit') throw new Error('Giderde veresiye secilemez.');
        const desc = draft.description?.trim() || draft.title?.trim() || 'Gider (asistan)';
        await rpcWrite(
          'record_expense',
          {
            p_tenant_id: ctx.tenantId,
            p_amount_kurus: amount,
            p_description: desc,
            p_method: method,
            p_occurred_at: new Date().toISOString(),
            p_is_fixed_expense_payment: false,
            p_source: 'assistant',
          },
          `Gider: ${tl(amount)} - ${desc}`,
        );
        return { reply: `Gider kaydedildi: ${tl(amount)} - ${desc}.`, changed: true };
      }

      case 'create_purchase': {
        if (!draft.items.length) throw new Error('Alis icin urun ve miktar gerekli.');
        const products = await listProducts(ctx.tenantId);
        const supplier = draft.supplierName || draft.customerName
          ? findByName(await listCustomers(ctx.tenantId), draft.supplierName ?? draft.customerName)
          : null;
        if ((draft.supplierName || draft.customerName) && !supplier) {
          throw new Error(`"${draft.supplierName ?? draft.customerName}" adli tedarikci bulunamadi.`);
        }
        const items = draft.items.map((it) => {
          const prod = it.productServiceId
            ? products.find((p) => p.id === it.productServiceId)
            : findByName(products, it.productName ?? it.description);
          if (!prod) throw new Error(`"${it.productName ?? it.description ?? 'Urun'}" stok kartlarinda bulunamadi.`);
          if (prod.kind !== 'product') throw new Error(`"${prod.name}" hizmet oldugu icin stoga alinamaz.`);
          return {
            product_service_id: prod.id,
            qty: it.qty || 1,
            unit_cost_kurus: it.unitCostKurus ?? it.unitPriceKurus ?? prod.cost_price_kurus,
            description: it.description ?? prod.name,
          };
        });
        const total = items.reduce((sum, it) => sum + Math.round(it.qty * it.unit_cost_kurus), 0);
        await rpcWrite(
          'create_purchase',
          {
            p_tenant_id: ctx.tenantId,
            p_items: items,
            p_supplier_id: supplier?.cari_id ?? null,
            p_method: method === 'credit' ? 'credit' : method,
            p_description: draft.description ?? 'Alis (asistan)',
            p_occurred_at: new Date().toISOString(),
            p_source: 'assistant',
          },
          `Alis: ${tl(total)}`,
        );
        return { reply: `Alis kaydedildi: ${tl(total)}, ortalama maliyet guncellendi.`, changed: true };
      }

      case 'create_customer': {
        const name = draft.customerName ?? draft.title ?? draft.description;
        if (!name) throw new Error('Musteri adi gerekli.');
        const isSupplier = Boolean(draft.supplierName) && !draft.customerName;
        await createCustomer({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          name: isSupplier ? (draft.supplierName as string) : name,
          type: isSupplier ? 'supplier' : 'customer',
        });
        return { reply: `Yeni ${isSupplier ? 'tedarikci' : 'musteri'} eklendi: ${isSupplier ? draft.supplierName : name}.`, changed: true };
      }

      case 'create_job': {
        const title = draft.title ?? draft.description ?? (draft.customerName ? `${draft.customerName} isi` : 'Is');
        const { customer } = await resolveCustomer(ctx.tenantId, draft.customerName);
        await createJob({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          customerId: customer?.cari_id ?? null,
          title,
          description: draft.description,
          laborKurus: draft.amountKurus ?? 0,
        });
        return { reply: `Yeni is acildi: ${title}${customer ? ` (${customer.name})` : ''}.`, changed: true };
      }

      case 'set_fixed_expense': {
        if (ctx.role !== 'owner') throw new Error('Sabit giderleri yalnizca isletme sahibi guncelleyebilir.');
        const name = draft.title ?? draft.description ?? draft.customerName;
        const amount = draft.amountKurus;
        if (!name) throw new Error('Sabit gider adi gerekli.');
        if (!amount || amount <= 0) throw new Error('Sabit gider tutari gerekli.');
        await setFixedExpenseAmount({ tenantId: ctx.tenantId, name, amountKurus: amount, category: draft.category });
        return { reply: `Sabit gider guncellendi: ${name} bu ay icin ${tl(amount)}.`, changed: true };
      }

      case 'add_reminder': {
        const title = draft.title ?? draft.description ?? draft.customerName;
        if (!title) throw new Error('Hatirlatici basligi gerekli.');
        if (!draft.remindAt) throw new Error('Hatirlatma zamani belirtilmedi. Ornek: "yarin saat 9da Ahmeti ara".');
        const remindAt = new Date(draft.remindAt);
        if (Number.isNaN(remindAt.getTime())) throw new Error('Hatirlatma zamani anlasilamadi.');
        await addReminder({ tenantId: ctx.tenantId, userId: ctx.userId, title, remindAt: remindAt.toISOString(), note: draft.description });
        return { reply: `Hatirlatici eklendi: ${title} - ${remindAt.toLocaleString('tr-TR')}.`, changed: true };
      }

      case 'query_customer_balance': {
        const { customers } = await resolveCustomer(ctx.tenantId, draft.customerName);
        const name = draft.customerName;
        if (!name) {
          const debtors = customers.filter((c) => c.balance_kurus > 0).sort((a, b) => b.balance_kurus - a.balance_kurus);
          if (!debtors.length) return { reply: 'Su an borclu musteri yok.', changed: false };
          const top = debtors.slice(0, 5).map((c) => `${c.name}: ${tl(c.balance_kurus)}`).join('\n');
          return { reply: `Borclu musteriler:\n${top}`, changed: false };
        }
        const c = findByName(customers, name);
        if (!c) return { reply: `"${name}" adli musteri bulunamadi.`, changed: false };
        if (c.balance_kurus > 0) return { reply: `${c.name} bakiyesi: ${tl(c.balance_kurus)} borclu.`, changed: false };
        if (c.balance_kurus < 0) return { reply: `${c.name} bakiyesi: ${tl(Math.abs(c.balance_kurus))} alacakli (biz borcluyuz).`, changed: false };
        return { reply: `${c.name} ile hesap kapali (bakiye 0 TL).`, changed: false };
      }

      case 'query_stock': {
        const products = await listProducts(ctx.tenantId);
        const query = draft.description ?? draft.title ?? draft.items[0]?.productName ?? draft.items[0]?.description;
        const prod = findByName(products, query);
        if (prod) {
          if (prod.kind !== 'product' || !prod.track_stock) return { reply: `${prod.name} hizmet olarak satiliyor; stok takibi yok.`, changed: false };
          const low = prod.min_stock_qty > 0 && prod.stock_qty <= prod.min_stock_qty;
          return {
            reply: `${prod.name}: ${prod.stock_qty} ${prod.unit} stokta${low ? ' (dusuk stok!)' : ''}. Satis fiyati: ${tl(prod.sale_price_kurus)}.`,
            changed: false,
          };
        }
        const tracked = products.filter((p) => p.kind === 'product' && p.track_stock);
        const low = tracked.filter((p) => p.min_stock_qty > 0 && p.stock_qty <= p.min_stock_qty);
        if (low.length) {
          return {
            reply: `Dusuk stoklular:\n${low.slice(0, 8).map((p) => `${p.name}: ${p.stock_qty} ${p.unit}`).join('\n')}`,
            changed: false,
          };
        }
        return { reply: `Stokta ${tracked.length} urun var, dusuk stok uyarisi yok.`, changed: false };
      }

      case 'query_payment_balance': {
        if (ctx.role === 'staff') return { reply: 'Odeme dengesi raporunu yalnizca isletme sahibi, yonetici veya muhasebeci gorebilir.', changed: false };
        const today = toDateStr(new Date());
        const period = draft.period ?? 'today';
        let from = today;
        let to = today;
        let label = 'Bugun';
        if (period === 'week') {
          from = startOfWeekStr(today);
          to = addDays(from, 6);
          label = 'Bu hafta';
        } else if (period === 'month') {
          const d = new Date();
          from = monthStartStr(d.getFullYear(), d.getMonth() + 1);
          to = monthEndStr(d.getFullYear(), d.getMonth() + 1);
          label = 'Bu ay';
        }
        const b = await getBalance(ctx.tenantId, from, to);
        const dir = b.net_kurus >= 0 ? 'fazla' : 'acik';
        return {
          reply: `${label} odeme dengesi: giris ${tl(b.inflow_kurus)}, cikis ${tl(b.outflow_kurus)}, net ${tl(b.net_kurus)} (${dir}). Acik alacak: ${tl(b.open_receivables_kurus)}.`,
          changed: false,
        };
      }

      case 'unknown':
      default:
        return {
          reply:
            draft.explanation?.trim() ||
            'Komutu tam anlayamadim. Ornek: "Ahmet\'e 500 lira veresiye yaz", "Ayse\'den 200 lira tahsil ettim", "10 tane filtre aldim".',
          changed: false,
        };
    }
  } catch (err) {
    if (err instanceof OfflineQueuedError) {
      return { reply: err.message, changed: true };
    }
    throw err;
  }
}

export function methodLabel(method: string): string {
  switch (method) {
    case 'cash':
      return 'nakit';
    case 'bank':
      return 'havale/EFT';
    case 'pos':
      return 'kart/POS';
    case 'credit':
      return 'veresiye';
    default:
      return 'diger';
  }
}
