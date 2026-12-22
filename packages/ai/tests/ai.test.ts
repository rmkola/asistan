import { describe, expect, it } from 'vitest';
import {
  AiParseError,
  chooseModel,
  decryptSecret,
  encryptSecret,
  keyHint,
  parseAssistantAction,
  quotaNotificationMessage,
} from '../src/index.js';
import { describe as d2, expect as e2, it as i2 } from 'vitest';

describe('komut semasi', () => {
  it('duz JSON taslagi normalize eder, TL -> kurus', () => {
    const action = parseAssistantAction(
      '{"intent":"create_sale","confidence":0.9,"customer_name":"Ahmet","amount_tl":500,"method":"cash","items":[{"kind":"product","product_name":"Yag filtresi","qty":2,"unit_price_tl":250}]}',
    );
    expect(action.intent).toBe('create_sale');
    expect(action.needsConfirmation).toBe(true);
    expect(action.customerName).toBe('Ahmet');
    expect(action.amountKurus).toBe(50000);
    expect(action.items[0]).toMatchObject({ kind: 'product', productName: 'Yag filtresi', qty: 2, unitPriceKurus: 25000 });
  });

  it('kod blogu icindeki JSON ve onundeki/sonundeki metni temizler', () => {
    const action = parseAssistantAction('Iste taslak:\n```json\n{"intent":"query_customer_balance","customer_name":"Mehmet"}\n```\nBaska bir sey yok.');
    expect(action.intent).toBe('query_customer_balance');
    expect(action.needsConfirmation).toBe(false);
  });

  it('gecersiz JSON ve bilinmeyen niyet hata firlatir', () => {
    expect(() => parseAssistantAction('merhaba')).toThrow(AiParseError);
    expect(() => parseAssistantAction('{"intent":"delete_all"}')).toThrow(AiParseError);
  });

  it('negatif tutar ve gecersiz method reddedilir', () => {
    expect(() => parseAssistantAction('{"intent":"record_expense","amount_tl":-5}')).toThrow(AiParseError);
    expect(() => parseAssistantAction('{"intent":"record_expense","method":"bitcoin"}')).toThrow(AiParseError);
  });

  it('bos alanlar undefined olur, onay her zaman true (yazma niyeti)', () => {
    const action = parseAssistantAction('{"intent":"set_fixed_expense","title":"Kira","amount_tl":1500,"category":"Kira","needs_confirmation":false}');
    expect(action.needsConfirmation).toBe(true);
    expect(action.customerName).toBeUndefined();
    expect(action.items).toEqual([]);
    expect(action.amountKurus).toBe(150000);
  });
});

describe('model yonlendirme', () => {
  it('komut anlama guclu, ozet/brifing ucuz model kullanir', () => {
    expect(chooseModel('openai', 'parse_command')).toEqual({ tier: 'strong', model: 'gpt-4o' });
    expect(chooseModel('openai', 'summarize')).toEqual({ tier: 'cheap', model: 'gpt-4o-mini' });
    expect(chooseModel('anthropic', 'briefing').model).toBe('claude-haiku-4-5');
    expect(chooseModel('gemini', 'parse_command').model).toBe('gemini-2.0-flash');
  });

  it('ozel model adi yapilandirmasi uygulanir', () => {
    expect(chooseModel('openai', 'parse_command', { model: 'gpt-4.1' })).toEqual({ tier: 'strong', model: 'gpt-4.1' });
    expect(chooseModel('openai', 'briefing', { cheapModel: 'gpt-4.1-nano' }).model).toBe('gpt-4.1-nano');
  });
});

d2('BYOK sifreleme', () => {
  const key = Buffer.alloc(32, 7).toString('base64');

  i2('sifreler ve cozer, her seferinde farkli IV', async () => {
    const a = await encryptSecret('sk-test-1234567890', key);
    const b = await encryptSecret('sk-test-1234567890', key);
    e2(a).not.toBe(b);
    e2(a.startsWith('v1.')).toBe(true);
    e2(await decryptSecret(a, key)).toBe('sk-test-1234567890');
    e2(await decryptSecret(b, key)).toBe('sk-test-1234567890');
  });

  i2('yanlis anahtar ve bozuk veri reddedilir', async () => {
    const otherKey = Buffer.alloc(32, 9).toString('base64');
    const a = await encryptSecret('sk-test-1234567890', key);
    await e2(decryptSecret(a, otherKey)).rejects.toThrow();
    await e2(decryptSecret('bozuk', key)).rejects.toThrow();
  });

  i2('yanlis anahtar uzunlugu reddedilir', async () => {
    await e2(encryptSecret('x', Buffer.alloc(16, 1).toString('base64'))).rejects.toThrow(/32 byte/);
  });

  i2('ipucu son 4 karakteri gosterir', () => {
    e2(keyHint('sk-test-1234567890')).toBe('****7890');
    e2(keyHint('abc')).toBe('****');
  });
});

d2('kota bildirim metni', () => {
  i2('uyari ve limit doldu mesaji', () => {
    e2(quotaNotificationMessage({ level: 'warning', usedPct: 82.4, remainingTokens: 1760 })).toContain('%82');
    e2(quotaNotificationMessage({ level: 'warning', usedPct: 82.4, remainingTokens: 1760 })).toContain('1.760');
    e2(quotaNotificationMessage({ level: 'exceeded', usedPct: 100 })).toContain('doldu');
  });
});
