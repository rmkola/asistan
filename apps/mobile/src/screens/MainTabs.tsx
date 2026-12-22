import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ROLE_LABELS, useApp } from '../context';
import { Button, Banner } from '../components/ui';
import { AsistanScreen } from './AsistanScreen';
import { CustomersScreen } from './CustomersScreen';
import { JobsScreen } from './JobsScreen';
import { StockScreen } from './StockScreen';
import { SettingsScreen } from './SettingsScreen';
import { HistoryScreen } from './HistoryScreen';
import { NearbyScreen } from './NearbyScreen';
import { MessagesScreen } from './MessagesScreen';
import { flushQueue, getQueueLength, getSchedule } from '../lib';
import { runProactiveIfDue } from '../lib/proactive';
import { colors, spacing } from '../theme';

export type TabKey = 'asistan' | 'cariler' | 'isler' | 'stok' | 'ayarlar';
export type ExtraKey = 'gecmis' | 'yakin' | 'mesajlar';
export type ScreenKey = TabKey | ExtraKey;

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'asistan', label: 'Asistan' },
  { key: 'cariler', label: 'Cariler' },
  { key: 'isler', label: 'Isler' },
  { key: 'stok', label: 'Stok' },
  { key: 'ayarlar', label: 'Ayarlar' },
];

const EXTRA_TITLES: Record<ExtraKey, string> = {
  gecmis: 'Islem Gecmisi',
  yakin: 'Yakin Musteriler (Is Modu)',
  mesajlar: 'Mesajlar ve Mail',
};

export function MainTabs({ initialTab, onInitialTabConsumed }: { initialTab: ScreenKey; onInitialTabConsumed: () => void }) {
  const app = useApp();
  const [screen, setScreen] = useState<ScreenKey>(initialTab);
  const [queueLen, setQueueLen] = useState(0);
  const [flushing, setFlushing] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialTab !== 'asistan') {
      setScreen(initialTab);
      onInitialTabConsumed();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);

  const refreshQueue = useCallback(async () => {
    const len = await getQueueLength();
    if (mounted.current) setQueueLen(len);
  }, []);

  const doFlush = useCallback(async () => {
    if (flushing) return;
    setFlushing(true);
    try {
      const res = await flushQueue();
      await refreshQueue();
      if (res.flushed > 0) setBanner(`${res.flushed} bekleyen islem kaydedildi.`);
      if (res.failed > 0) setBanner(`Bekleyen islemlerden ${res.failed} tanesi kaydedilemedi (yetki veya veri hatasi).`);
      if (res.remaining > 0) setBanner(`Internet gelince ${res.remaining} islem kaydedilecek.`);
    } catch {
      /* yoksay */
    } finally {
      if (mounted.current) setFlushing(false);
    }
  }, [flushing, refreshQueue]);

  useEffect(() => {
    void refreshQueue();
    let lastFlush = 0;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshQueue().then(() => {
          if (Date.now() - lastFlush > 10000) {
            lastFlush = Date.now();
            void doFlush();
          }
        });
      }
    });
    const interval = setInterval(() => {
      void getQueueLength().then((len) => {
        if (len !== queueLen) {
          void refreshQueue();
          if (len > 0) void doFlush();
        }
      });
    }, 15000);
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [doFlush, queueLen, refreshQueue]);

  useEffect(() => {
    if (screen !== 'asistan') return;
    let cancelled = false;
    const run = async () => {
      try {
        const schedule = await getSchedule(app.tenant.id, app.userId);
        const res = await runProactiveIfDue({
          tenantId: app.tenant.id,
          userId: app.userId,
          role: app.membership.role,
          schedule,
        });
        if (!cancelled && res.shown && res.text) {
          setBanner(res.text);
        }
      } catch {
        /* yoksay */
      }
    };
    void run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void run();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [screen, app.tenant.id, app.userId, app.membership.role]);

  const navigate = (key: ScreenKey) => setScreen(key);
  const isExtra = screen === 'gecmis' || screen === 'yakin' || screen === 'mesajlar';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        {isExtra ? (
          <Pressable onPress={() => setScreen('asistan')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Geri">
            <Text style={styles.back}>‹ Geri</Text>
          </Pressable>
        ) : (
          <View>
            <Text style={styles.business} numberOfLines={1}>
              {app.tenant.name}
            </Text>
            <Text style={styles.role}>
              {app.profile?.full_name ? `${app.profile.full_name} · ` : ''}
              {ROLE_LABELS[app.membership.role] ?? app.membership.role}
            </Text>
          </View>
        )}
        {isExtra ? <Text style={styles.extraTitle}>{EXTRA_TITLES[screen]}</Text> : null}
      </View>

      {queueLen > 0 ? (
        <View style={styles.queueWrap}>
          <Banner
            kind="warning"
            text={
              flushing
                ? `${queueLen} bekleyen islem kaydediliyor...`
                : `${queueLen} islem cevrimdisi sirada. Internet gelince otomatik kaydedilecek. Dokunarak simdi dene.`
            }
            onPress={() => void doFlush()}
          />
        </View>
      ) : null}

      {banner && screen === 'asistan' ? (
        <View style={styles.queueWrap}>
          <Banner kind="info" text={banner} onPress={() => setBanner(null)} />
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
        {screen === 'asistan' ? <AsistanScreen onNavigate={navigate} onChanged={() => void refreshQueue()} /> : null}
        {screen === 'cariler' ? <CustomersScreen /> : null}
        {screen === 'isler' ? <JobsScreen /> : null}
        {screen === 'stok' ? <StockScreen /> : null}
        {screen === 'ayarlar' ? <SettingsScreen /> : null}
        {screen === 'gecmis' ? <HistoryScreen /> : null}
        {screen === 'yakin' ? <NearbyScreen /> : null}
        {screen === 'mesajlar' ? <MessagesScreen onNavigate={navigate} /> : null}
      </View>

      <View style={styles.tabbar}>
        {TABS.map((t) => {
          const active = screen === t.key || (t.key === 'asistan' && isExtra);
          return (
            <Pressable
              key={t.key}
              onPress={() => setScreen(t.key)}
              style={styles.tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <View style={[styles.tabDot, active && styles.tabDotActive]} />
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing(4),
    paddingTop: spacing(2),
    paddingBottom: spacing(2),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.bg,
  },
  business: { fontSize: 18, fontWeight: '800', color: colors.text, maxWidth: 220 },
  role: { fontSize: 12, color: colors.muted, marginTop: 2 },
  back: { fontSize: 16, color: colors.primary, fontWeight: '700' },
  extraTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  queueWrap: { paddingHorizontal: spacing(4) },
  tabbar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: '#FFFFFF',
    paddingBottom: spacing(2),
    paddingTop: spacing(1),
  },
  tab: { flex: 1, alignItems: 'center', paddingVertical: spacing(1.5) },
  tabDot: { width: 18, height: 3, borderRadius: 2, backgroundColor: 'transparent', marginBottom: spacing(1) },
  tabDotActive: { backgroundColor: colors.primary },
  tabLabel: { fontSize: 12, color: colors.muted, fontWeight: '600' },
  tabLabelActive: { color: colors.primaryDark, fontWeight: '800' },
});
