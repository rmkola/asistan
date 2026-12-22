import { round4 } from './money.js';

export interface ProductStockState {
  id: string;
  name: string;
  kind: 'product' | 'service';
  salePriceKurus: number;
  avgCostKurus: number;
  costPriceKurus: number;
  trackStock: boolean;
  stockQty: number;
}

/**
 * Agirlikli ortalama maliyet (kurus / birim).
 * SQL create_purchase fonksiyonu ile ayni yuvarlama: 4 hane.
 * Mevcut stok sifir veya negatifse yeni maliyet dogrudan giris maliyeti olur.
 */
export function weightedAverageCost(
  oldQty: number,
  oldAvgCostKurus: number,
  inQty: number,
  inUnitCostKurus: number,
): number {
  if (inQty <= 0) return round4(oldAvgCostKurus);
  if (oldQty <= 0) return round4(inUnitCostKurus);
  return round4((oldQty * oldAvgCostKurus + inQty * inUnitCostKurus) / (oldQty + inQty));
}

export interface SaleItemInput {
  kind?: 'product' | 'service';
  productServiceId?: string | null;
  description?: string;
  qty?: number;
  unitPriceKurus?: number;
}

export interface SaleLine {
  kind: 'product' | 'service';
  productServiceId: string | null;
  description: string;
  qty: number;
  unitPriceKurus: number;
  unitCostKurus: number;
  totalKurus: number;
}

export function computeSaleLines(
  items: SaleItemInput[],
  findProduct: (id: string) => ProductStockState | undefined,
): { lines: SaleLine[]; totalKurus: number } {
  if (!items.length) throw new Error('Satis icin en az bir kalem gerekli');

  const lines: SaleLine[] = items.map((item) => {
    const qty = item.qty ?? 1;
    if (qty <= 0) throw new Error('Miktar sifirdan buyuk olmali');

    const pid = item.productServiceId ?? null;
    if (pid) {
      const prod = findProduct(pid);
      if (!prod) throw new Error(`Urun/hizmet bulunamadi: ${pid}`);
      const unitPriceKurus = item.unitPriceKurus ?? prod.salePriceKurus;
      const unitCostKurus = prod.kind === 'product' ? prod.avgCostKurus : prod.costPriceKurus;
      return {
        kind: prod.kind,
        productServiceId: pid,
        description: item.description ?? prod.name,
        qty,
        unitPriceKurus,
        unitCostKurus,
        totalKurus: Math.round(qty * unitPriceKurus),
      };
    }

    if (!item.description) throw new Error('Serbest kalem icin aciklama gerekli');
    const unitPriceKurus = item.unitPriceKurus ?? 0;
    return {
      kind: item.kind ?? 'product',
      productServiceId: null,
      description: item.description,
      qty,
      unitPriceKurus,
      unitCostKurus: 0,
      totalKurus: Math.round(qty * unitPriceKurus),
    };
  });

  const totalKurus = lines.reduce((sum, l) => sum + l.totalKurus, 0);
  if (totalKurus <= 0) throw new Error('Satis tutari sifirdan buyuk olmali');
  return { lines, totalKurus };
}

export interface PurchaseItemInput {
  productServiceId: string;
  qty: number;
  unitCostKurus?: number;
  description?: string;
}

export interface PurchaseLine {
  productServiceId: string;
  description: string;
  qty: number;
  unitCostKurus: number;
  totalKurus: number;
}

export function computePurchaseLines(
  items: PurchaseItemInput[],
  findProduct: (id: string) => ProductStockState | undefined,
): { lines: PurchaseLine[]; totalKurus: number } {
  if (!items.length) throw new Error('Alis icin en az bir kalem gerekli');

  const lines: PurchaseLine[] = items.map((item) => {
    const prod = findProduct(item.productServiceId);
    if (!prod) throw new Error(`Urun bulunamadi: ${item.productServiceId}`);
    if (prod.kind !== 'product') throw new Error('Sadece urunler stoga alinabilir');
    if (item.qty <= 0) throw new Error('Miktar sifirdan buyuk olmali');
    const unitCostKurus = item.unitCostKurus ?? prod.costPriceKurus;
    if (unitCostKurus < 0) throw new Error('Birim maliyet negatif olamaz');
    return {
      productServiceId: item.productServiceId,
      description: item.description ?? prod.name,
      qty: item.qty,
      unitCostKurus,
      totalKurus: Math.round(item.qty * unitCostKurus),
    };
  });

  const totalKurus = lines.reduce((sum, l) => sum + l.totalKurus, 0);
  if (totalKurus <= 0) throw new Error('Alis tutari sifirdan buyuk olmali');
  return { lines, totalKurus };
}

export interface StockAfterPurchase {
  stockQty: number;
  avgCostKurus: number;
  costPriceKurus: number;
}

export function applyPurchaseToProduct(
  prod: Pick<ProductStockState, 'stockQty' | 'avgCostKurus'>,
  qty: number,
  unitCostKurus: number,
): StockAfterPurchase {
  const avgCostKurus = weightedAverageCost(prod.stockQty, prod.avgCostKurus, qty, unitCostKurus);
  return {
    stockQty: prod.stockQty + qty,
    avgCostKurus,
    costPriceKurus: unitCostKurus,
  };
}

export function applySaleToStock(prod: Pick<ProductStockState, 'stockQty' | 'trackStock'>, qty: number): number {
  if (!prod.trackStock) return prod.stockQty;
  return prod.stockQty - qty;
}
