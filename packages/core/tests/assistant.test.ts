import { describe, expect, it } from 'vitest';
import {
  canNotify,
  canTransitionJob,
  computeJobTotal,
  evaluateTokenQuota,
  haversineKm,
  isQuietTime,
  nextQuotaNotification,
  recommendNearby,
  transitionJob,
  type NearbyCandidate,
} from '../src/index.js';

describe('konum ve yakin musteri tavsiyesi', () => {
  it('haversine mesafeyi km cinsinden makul hesaplar', () => {
    // Istanbul Kadikoy -> Besiktas kus ucusu ~ 7-8 km
    const d = haversineKm(40.9903, 29.0296, 41.0422, 29.0067);
    expect(d).toBeGreaterThan(4);
    expect(d).toBeLessThan(9);
    expect(haversineKm(41, 29, 41, 29)).toBe(0);
  });

  const now = new Date('2026-03-20T10:00:00Z');
  const candidates: NearbyCandidate[] = [
    {
      cariId: 'c1', name: 'Borclu yakin', latitude: 41.0001, longitude: 29.0001,
      balanceKurus: 50000, lastVisitAt: null,
    },
    {
      cariId: 'c2', name: 'Borcsuz yakin zamanda ziyaret edilmis', latitude: 41.08, longitude: 29.0,
      balanceKurus: 0, lastVisitAt: '2026-03-18T10:00:00Z',
    },
    {
      cariId: 'c3', name: 'Cok uzak', latitude: 41.5, longitude: 29.0,
      balanceKurus: 100000, lastVisitAt: null,
    },
  ];

  it('yaricap disindakileri eler ve borclu/ziyareti gecikmis olani one alir', () => {
    const res = recommendNearby(candidates, 41.0, 29.0, { radiusKm: 10, now });
    expect(res.map((r) => r.cariId)).toEqual(['c1', 'c2']);
    expect(res[0]?.reason).toContain('borcu var');
    expect(res[0]?.reason).toContain('ziyaret edilmedi');
    expect(res[1]?.reason).toBe('yakininda');
  });

  it('limit uygular', () => {
    const res = recommendNearby(candidates, 41.0, 29.0, { radiusKm: 10, now, limit: 1 });
    expect(res).toHaveLength(1);
    expect(res[0]?.cariId).toBe('c1');
  });
});

describe('token kotasi', () => {
  it('esikler: %80 uyari, %100 limit doldu', () => {
    expect(evaluateTokenQuota(7900, 10000)).toMatchObject({ level: 'ok', shouldNotify: false });
    expect(evaluateTokenQuota(8000, 10000)).toMatchObject({ level: 'warning', usedPct: 80, shouldNotify: true });
    expect(evaluateTokenQuota(10000, 10000)).toMatchObject({ level: 'exceeded', remainingTokens: 0, shouldNotify: true });
    expect(evaluateTokenQuota(12000, 10000)).toMatchObject({ level: 'exceeded', usedPct: 120, remainingTokens: 0 });
  });

  it('limit tanimsizsa sinirsiz', () => {
    expect(evaluateTokenQuota(999999, null)).toMatchObject({ level: 'ok', shouldNotify: false });
    expect(evaluateTokenQuota(10, 0).level).toBe('ok');
  });

  it('ayni esik icin tekrar bildirim uretmez, uyari limit dolduya yukselir', () => {
    const warn = evaluateTokenQuota(8500, 10000);
    const first = nextQuotaNotification(warn, { warnedAt80: false, warnedAt100: false });
    expect(first.notify).toBe(true);
    const second = nextQuotaNotification(warn, first.state);
    expect(second.notify).toBe(false);
    const exceeded = evaluateTokenQuota(10500, 10000);
    const third = nextQuotaNotification(exceeded, second.state);
    expect(third).toMatchObject({ notify: true, level: 'exceeded' });
    expect(third.state.warnedAt100).toBe(true);
  });
});

describe('sessiz saatler', () => {
  it('gece yarisini asan aralik', () => {
    expect(isQuietTime('23:30', '22:00', '07:00')).toBe(true);
    expect(isQuietTime('06:59', '22:00', '07:00')).toBe(true);
    expect(isQuietTime('07:00', '22:00', '07:00')).toBe(false);
    expect(isQuietTime('12:00', '22:00', '07:00')).toBe(false);
  });

  it('gunduz araligi', () => {
    expect(canNotify('13:00', '12:00', '14:00')).toBe(false);
    expect(canNotify('14:00', '12:00', '14:00')).toBe(true);
    expect(canNotify('15:00', '12:00', '14:00')).toBe(true);
  });

  it('baslangic ve bitis ayniysa sessiz saat yoktur', () => {
    expect(isQuietTime('10:00', '09:00', '09:00')).toBe(false);
  });
});

describe('is / gorev', () => {
  it('toplam = iscilik + kalemler', () => {
    expect(
      computeJobTotal(50000, [
        { kind: 'product', qty: 2, unitPriceKurus: 12000 },
        { kind: 'service', qty: 1, unitPriceKurus: 15000 },
      ]),
    ).toBe(50000 + 24000 + 15000);
  });

  it('durum gecisleri', () => {
    expect(canTransitionJob('open', 'in_progress')).toBe(true);
    expect(canTransitionJob('open', 'done')).toBe(true);
    expect(canTransitionJob('done', 'open')).toBe(false);
    expect(() => transitionJob('done', 'cancelled', '2026-03-20T10:00:00Z')).toThrow(/degistirilemez/);
    expect(transitionJob('in_progress', 'done', '2026-03-20T10:00:00Z')).toEqual({
      status: 'done',
      closedAt: '2026-03-20T10:00:00Z',
    });
    expect(transitionJob('open', 'cancelled', '2026-03-20T10:00:00Z').closedAt).toBeNull();
  });
});
