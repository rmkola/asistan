import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Schedule } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const CHANNEL_ID = 'asistan';
const SCHEDULE_KEY = 'asistan_scheduled_notifs_v1';

export async function ensureNotificationsReady(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Asistan Bildirimleri',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

export async function showLocalNotification(title: string, body: string, data?: Record<string, unknown>): Promise<void> {
  try {
    const ok = await ensureNotificationsReady();
    if (!ok) return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body: body.slice(0, 240),
        data: data ?? {},
        sound: 'default',
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    /* bildirim gosterilemedi - kritik degil */
  }
}

function parseHM(hhmm: string): { hour: number; minute: number } {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return { hour: Number.isFinite(h) ? (h as number) : 8, minute: Number.isFinite(m) ? (m as number) : 0 };
}

async function cancelScheduled(ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      /* yoksay */
    }
  }
}

/**
 * Sabah brifingi ve aksam ozeti icin gunluk tekrarlayan yerel bildirim planlar.
 * Uygulama kapaliyken de hatirlatici gelir; uygulama acildiginda gercek brifing uretilir.
 */
export async function scheduleDailyReminders(schedule: Schedule | null): Promise<void> {
  const raw = await AsyncStorage.getItem(SCHEDULE_KEY);
  const previous: string[] = raw ? (JSON.parse(raw) as string[]) : [];
  await cancelScheduled(previous);

  const ids: string[] = [];
  if (!schedule) {
    await AsyncStorage.setItem(SCHEDULE_KEY, JSON.stringify(ids));
    return;
  }

  try {
    const ok = await ensureNotificationsReady();
    if (!ok) {
      await AsyncStorage.setItem(SCHEDULE_KEY, JSON.stringify(ids));
      return;
    }

    if (schedule.morning_briefing_enabled) {
      const { hour, minute } = parseHM(schedule.morning_briefing_time);
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Gunaydin, gunluk brifingin hazir',
          body: 'Bakiyelerini, vadesi gelenleri ve bugunun islerini gormek icin dokun.',
          data: { kind: 'morning_briefing' },
          sound: 'default',
          ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute },
      });
      ids.push(id);
    }

    if (schedule.evening_summary_enabled) {
      const { hour, minute } = parseHM(schedule.evening_summary_time);
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Aksam ozeti',
          body: 'Bugunun satis, tahsilat ve odeme dengesini gormek icin dokun.',
          data: { kind: 'evening_summary' },
          sound: 'default',
          ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute },
      });
      ids.push(id);
    }
  } catch {
    /* planlama basarisiz */
  }

  await AsyncStorage.setItem(SCHEDULE_KEY, JSON.stringify(ids));
}
