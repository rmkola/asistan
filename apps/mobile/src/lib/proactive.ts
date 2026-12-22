import AsyncStorage from '@react-native-async-storage/async-storage';
import { canNotify, formatKurusPlain } from '@asistan/core';
import {
  getBalance,
  insertAssistantMessage,
  listDueReceivables,
  listJobs,
  listLowStock,
  type Schedule,
} from './api';
import { callGateway } from './ai';
import { showLocalNotification } from './notify';

const PROACTIVE_KEY = 'asistan_proactive_v1';

interface ProactiveState {
  date: string;
  morningSent: boolean;
  eveningSent: boolean;
}

function istanbulNow(): { date: string; time: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const time = `${get('hour')}:${get('minute')}`;
  const [h, m] = time.split(':').map(Number);
  return { date, time, minutes: (h ?? 0) * 60 + (m ?? 0) };
}

function hmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

async function loadState(today: string): Promise<ProactiveState> {
  const raw = await AsyncStorage.getItem(PROACTIVE_KEY);
  const parsed = raw ? (JSON.parse(raw) as ProactiveState) : null;
  if (parsed && parsed.date === today) return parsed;
  return { date: today, morningSent: false, eveningSent: false };
}

async function saveState(state: ProactiveState): Promise<void> {
  await AsyncStorage.setItem(PROACTIVE_KEY, JSON.stringify(state));
}

export interface ProactiveContext {
  tenantId: string;
  userId: string;
  role: 'owner' | 'manager' | 'staff' | 'accountant';
  schedule: Schedule | null;
}

/**
 * Sabah brifingi / aksam ozeti zamani geldiyse verileri toplar, AI ile kisa ozet uretir,
 * bildirim gosterir ve asistan sohbet gecmisine ekler. Sessiz saatlerde calismaz.
 * Ayni gun ayni oturum icin tekrar uretmez.
 */
export async function runProactiveIfDue(ctx: ProactiveContext): Promise<{ shown: 'morning' | 'evening' | null; text?: string }> {
  const schedule = ctx.schedule;
  if (!schedule) return { shown: null };

  const now = istanbulNow();
  if (!canNotify(now.time, schedule.quiet_start, schedule.quiet_end)) return { shown: null };

  const state = await loadState(now.date);
  const morningDue =
    schedule.morning_briefing_enabled && !state.morningSent && now.minutes >= hmToMinutes(schedule.morning_briefing_time);
  const eveningDue =
    schedule.evening_summary_enabled && !state.eveningSent && now.minutes >= hmToMinutes(schedule.evening_summary_time);
  if (!morningDue && !eveningDue) return { shown: null };

  const kind: 'morning' | 'evening' = morningDue ? 'morning' : 'evening';
  const periodLabel = kind === 'morning' ? 'Gunluk brifing' : 'Aksam ozeti';

  try {
    const data: Record<string, unknown> = { period: kind, tarih: now.date };

    if (ctx.role !== 'staff') {
      try {
        const [balance, due, low] = await Promise.all([
          getBalance(ctx.tenantId, now.date, now.date),
          listDueReceivables(ctx.tenantId, 7),
          listLowStock(ctx.tenantId),
        ]);
        data.gunluk_odeme_dengesi = {
          giris_tl: formatKurusPlain(balance.inflow_kurus),
          cikis_tl: formatKurusPlain(balance.outflow_kurus),
          net_tl: formatKurusPlain(balance.net_kurus),
          acik_alacak_tl: formatKurusPlain(balance.open_receivables_kurus),
          acik_borc_tl: formatKurusPlain(balance.open_payables_kurus),
        };
        data.vadesi_gelen_alacaklar = due.slice(0, 5).map((d) => ({
          musteri: d.name,
          tutar_tl: formatKurusPlain(d.balance_kurus),
          vade: d.due_at?.slice(0, 10),
          gun_gecikme: d.days_overdue,
        }));
        data.dusuk_stok = low.slice(0, 5).map((p) => ({ urun: p.name, kalan: p.stock_qty, birim: p.unit }));
      } catch {
        /* rapor verisi alinamadi; yine de devam */
      }
    } else {
      try {
        const jobs = await listJobs();
        const open = jobs.filter((j) => j.status === 'open' || j.status === 'in_progress');
        data.acik_isler = open.slice(0, 8).map((j) => ({ is: j.title, musteri: j.customer_name, durum: j.status }));
        data.acik_is_sayisi = open.length;
      } catch {
        /* yoksay */
      }
    }

    const res = await callGateway<{ text?: string }>('briefing', { data });
    const text = (res.text ?? '').trim();
    if (!text) return { shown: null };

    const title = kind === 'morning' ? 'Gunaydin - gunluk brifing' : 'Aksam ozeti';
    await insertAssistantMessage({ tenantId: ctx.tenantId, userId: ctx.userId, direction: 'assistant', kind: 'briefing', content: text }).catch(
      () => {},
    );
    await showLocalNotification(title, text, { kind: kind === 'morning' ? 'morning_briefing' : 'evening_summary' });

    if (kind === 'morning') state.morningSent = true;
    else state.eveningSent = true;
    await saveState(state);

    return { shown: kind, text };
  } catch {
    return { shown: null };
  }
}

export async function resetProactiveToday(): Promise<void> {
  const now = istanbulNow();
  await saveState({ date: now.date, morningSent: false, eveningSent: false });
}

export function proactiveLabel(shown: 'morning' | 'evening'): string {
  return shown === 'morning' ? 'Gunluk brifing' : 'Aksam ozeti';
}
