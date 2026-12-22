import { describe, expect, it } from 'vitest';
import {
  applyPurchaseToProduct,
  applySaleToStock,
  computePurchaseLines,
  computeSaleLines,
  weightedAverageCost,
  type ProductStockState,
} from '../src/index.js';

const filtre: ProductStockState = {
  id: 'p1',
  name: 'Yag Filtresi',
  kind: 'product',
  salePriceKurus: 25000,
  avgCostKurus: 15000,
  costPriceKurus: 14000,
  trackStock: true,
  stockQty: 10,
};

const iscilik: ProductStockState = {
  id: 's1',
  name: 'Yag Degisimi Isciligi',
  kind: 'service',
  salePriceKurus: 30000,
  avgCostKurus: 0,
  costPriceKurus: 8000,
  trackStock: false,
  stockQty: 0,
};

const lookup = (id: string) => [filtre, iscilik].find((p) => p.id === id);

describe('agirlikli ortalama maliyet', () => {
  it('mevcut stok ve yeni alisi agirliklandirir', () => {
    expect(weightedAverageCost(10, 10000, 10, 12000)).toBe(11000);
  });

  it('farkli oranlarda dogru hesaplar ve 4 haneye yuvarlar', () => {
    expect(weightedAverageCost(3, 100, 1, 101)).toBe(100.25);
    expect(weightedAverageCost(2, 100, 1, 101)).toBe(100.3333);
  });

  it('stok sifir veya negatifse yeni maliyet giris maliyetidir', () => {
    expect(weightedAverageCost(0, 5000, 4, 12000)).toBe(12000);
    expect(weightedAverageCost(-3, 5000, 4, 12000)).toBe(12000);
  });

  it('giris miktari sifirsa mevcut ortalama korunur', () => {
    expect(weightedAverageCost(10, 10000, 0, 12000)).toBe(10000);
  });

  it('applyPurchaseToProduct stok, ortalama ve son alis fiyatini gunceller', () => {
    const res = applyPurchaseToProduct({ stockQty: 10, avgCostKurus: 15000 }, 10, 17000);
    expect(res).toEqual({ stockQty: 20, avgCostKurus: 16000, costPriceKurus: 17000 });
  });
});

describe('satis kalemleri', () => {
  it('urun icin ortalama maliyet, hizmet icin iscilik maliyetini kullanir', () => {
    const { lines, totalKurus } = computeSaleLines(
      [
        { productServiceId: 'p1', qty: 2 },
        { productServiceId: 's1', qty: 1 },
      ],
      lookup,
    );
    expect(totalKurus).toBe(50000 + 30000);
    expect(lines[0]).toMatchObject({ kind: 'product', unitPriceKurus: 25000, unitCostKurus: 15000, totalKurus: 50000 });
    expect(lines[1]).toMatchObject({ kind: 'service', unitPriceKurus: 30000, unitCostKurus: 8000, totalKurus: 30000 });
  });

  it('fiyat verilirse urunun satis fiyatini ezer', () => {
    const { lines } = computeSaleLines([{ productServiceId: 'p1', qty: 1, unitPriceKurus: 27000 }], lookup);
    expect(lines[0]?.unitPriceKurus).toBe(27000);
  });

  it('serbest kalem aciklama ister ve maliyeti sifirdir', () => {
    const { lines, totalKurus } = computeSaleLines([{ description: 'Nakliye', qty: 1, unitPriceKurus: 5000 }], lookup);
    expect(lines[0]).toMatchObject({ kind: 'product', productServiceId: null, unitCostKurus: 0 });
    expect(totalKurus).toBe(5000);
    expect(() => computeSaleLines([{ qty: 1, unitPriceKurus: 5000 }], lookup)).toThrow(/aciklama/);
  });

  it('bulunamayan urun, sifir miktar ve sifir toplam hata verir', () => {
    expect(() => computeSaleLines([{ productServiceId: 'yok', qty: 1 }], lookup)).toThrow(/bulunamadi/);
    expect(() => computeSaleLines([{ productServiceId: 'p1', qty: 0 }], lookup)).toThrow(/Miktar/);
    expect(() => computeSaleLines([{ description: 'Bedava', qty: 1, unitPriceKurus: 0 }], lookup)).toThrow(/tutari/);
    expect(() => computeSaleLines([], lookup)).toThrow(/en az bir kalem/);
  });

  it('kesirli miktarda satir toplamini yuvarlar', () => {
    const { totalKurus } = computeSaleLines([{ description: 'Metre', qty: 2.5, unitPriceKurus: 333 }], lookup);
    expect(totalKurus).toBe(833);
  });
});

describe('alis kalemleri', () => {
  it('birim maliyet verilmezse urunun alis fiyatini kullanir', () => {
    const { lines, totalKurus } = computePurchaseLines([{ productServiceId: 'p1', qty: 3 }], lookup);
    expect(totalKurus).toBe(42000);
    expect(lines[0]?.unitCostKurus).toBe(14000);
  });

  it('hizmet stoga alinamaz, sifir maliyet reddedilir', () => {
    expect(() => computePurchaseLines([{ productServiceId: 's1', qty: 1, unitCostKurus: 100 }], lookup)).toThrow(/Sadece urunler/);
    expect(() => computePurchaseLines([{ productServiceId: 'p1', qty: 1, unitCostKurus: 0 }], lookup)).toThrow(/tutari/);
    expect(() => computePurchaseLines([{ productServiceId: 'p1', qty: -1, unitCostKurus: 100 }], lookup)).toThrow(/Miktar/);
  });
});

describe('stok dusumu', () => {
  it('stok takibi olan urunde duser, olmayanda degismez', () => {
    expect(applySaleToStock({ stockQty: 10, trackStock: true }, 3)).toBe(7);
    expect(applySaleToStock({ stockQty: 10, trackStock: false }, 3)).toBe(10);
  });
});
