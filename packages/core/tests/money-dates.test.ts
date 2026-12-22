import { describe, expect, it } from 'vitest';
import {
  addDays,
  eachMonth,
  daysInMonth,
  formatKurusPlain,
  formatTRY,
  fromKurus,
  toKurus,
  round4,
  isBetweenDays,
  startOfWeekStr,
} from '../src/index.js';

describe('money', () => {
  it('TL -> kurus cevirir ve yuvarlar', () => {
    expect(toKurus(12.34)).toBe(1234);
    expect(toKurus(0.1 + 0.2)).toBe(30);
    expect(toKurus(1500)).toBe(150000);
  });

  it('kurus -> TL', () => {
    expect(fromKurus(1234)).toBe(12.34);
    expect(fromKurus(0)).toBe(0);
  });

  it('duz metin bicimi', () => {
    expect(formatKurusPlain(123456)).toBe('1.234,56');
    expect(formatKurusPlain(5)).toBe('0,05');
    expect(formatKurusPlain(-123456)).toBe('-1.234,56');
  });

  it('TRY bicimi rakam icerir', () => {
    const s = formatTRY(123456);
    expect(s).toContain('1.234,56');
  });

  it('round4 4 hane yuvarlar', () => {
    expect(round4(100.12345)).toBe(100.1235);
    expect(round4(100.00004)).toBe(100);
  });
});

describe('dates', () => {
  it('gun ekleme ay ve yil sinirini gecer', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('ay gun sayisi (artik yil dahil)', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('eachMonth araligi kapsar', () => {
    expect(eachMonth('2026-11-15', '2027-02-03')).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
      { year: 2027, month: 2 },
    ]);
    expect(eachMonth('2026-05-01', '2026-05-31')).toEqual([{ year: 2026, month: 5 }]);
  });

  it('haftanin ilk gunu pazartesidir', () => {
    expect(startOfWeekStr('2026-03-18')).toBe('2026-03-16');
    expect(startOfWeekStr('2026-03-16')).toBe('2026-03-16');
    expect(startOfWeekStr('2026-03-22')).toBe('2026-03-16');
    expect(startOfWeekStr('2026-03-23')).toBe('2026-03-23');
  });

  it('isBetweenDays ISO zaman damgasini gun bazinda kontrol eder', () => {
    expect(isBetweenDays('2026-03-10T22:30:00.000Z', '2026-03-01', '2026-03-31')).toBe(true);
    expect(isBetweenDays('2026-04-01T00:00:00.000Z', '2026-03-01', '2026-03-31')).toBe(false);
  });
});
