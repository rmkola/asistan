import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ShareIntentProvider, useShareIntent } from 'expo-share-intent';
import type { Session } from '@supabase/supabase-js';
import 'react-native-url-polyfill/auto';
import { AppCtx, type AppState } from './src/context';
import { getMyContext, getSchedule, saveSharedMessage, scheduleDailyReminders } from './src/lib';
import { isSupabaseConfigured, supabase } from './src/lib/supabase';
import { AuthScreen } from './src/screens/AuthScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { MainTabs, type ScreenKey } from './src/screens/MainTabs';
import { colors, spacing } from './src/theme';

type Phase = 'loading' | 'no-config' | 'auth' | 'setup' | 'ready' | 'error';

function Root() {
  const [phase, setPhase] = useState<Phase>(isSupabaseConfigured ? 'loading' : 'no-config');
  const [session, setSession] = useState<Session | null>(null);
  const [appState, setAppState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<ScreenKey>('asistan');

  const share = useShareIntent({ scheme: 'asistan', resetOnBackground: false });

  async function loadContext(userId: string) {
    try {
      const ctx = await getMyContext(userId);
      if (!ctx.membership || !ctx.tenant) {
        setPhase('setup');
        return;
      }
      setAppState({ userId, profile: ctx.profile, tenant: ctx.tenant, membership: ctx.membership });
      setPhase('ready');
      try {
        const schedule = await getSchedule(ctx.tenant.id, userId);
        await scheduleDailyReminders(schedule);
      } catch {
        /* planlama basarisiz - kritik degil */
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bilgiler yuklenemedi.');
      setPhase('error');
    }
  }

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        setSession(data.session);
        setPhase('loading');
        void loadContext(data.session.user.id);
      } else {
        setPhase('auth');
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      if (!newSession) {
        setAppState(null);
        setPhase('auth');
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Paylas -> Asistan: gelen metni kaydet ve Mesajlar sekmesini ac
  useEffect(() => {
    const sharedText = share.shareIntent?.text ?? share.shareIntent?.webUrl ?? null;
    if (!share.hasShareIntent || !sharedText || !appState) return;
    const text = sharedText.trim();
    void (async () => {
      try {
        await saveSharedMessage({
          tenantId: appState.tenant.id,
          userId: appState.userId,
          text,
          source: 'share',
        });
        setInitialTab('mesajlar');
      } catch {
        /* sessiz gec */
      } finally {
        share.resetShareIntent();
      }
    })();
  }, [share.hasShareIntent, share.shareIntent, appState]);

  if (phase === 'no-config') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Asistan yapilandirilmamis</Text>
        <Text style={styles.text}>
          .env dosyasina EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_ANON_KEY degerlerini girip uygulamayi yeniden baslatin.
        </Text>
      </View>
    );
  }

  if (phase === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.text}>Yukleniyor...</Text>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Bir sorun olustu</Text>
        <Text style={styles.text}>{error}</Text>
        <Text style={styles.link} onPress={() => session && void loadContext(session.user.id)}>
          Tekrar dene
        </Text>
        <Text style={styles.link} onPress={() => void supabase.auth.signOut()}>
          Cikis yap
        </Text>
      </View>
    );
  }

  if (phase === 'auth' || !session) return <AuthScreen />;

  if (phase === 'setup') return <SetupScreen onCreated={() => void loadContext(session.user.id)} />;

  if (!appState) return <AuthScreen />;

  return (
    <AppCtx.Provider value={appState}>
      <MainTabs initialTab={initialTab} onInitialTabConsumed={() => setInitialTab('asistan')} />
    </AppCtx.Provider>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ShareIntentProvider options={{ scheme: 'asistan', resetOnBackground: false }}>
        <Root />
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing(6), backgroundColor: colors.bg },
  title: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: spacing(3), textAlign: 'center' },
  text: { fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 21, marginTop: spacing(2) },
  link: { fontSize: 15, color: colors.primary, fontWeight: '600', marginTop: spacing(4) },
});
