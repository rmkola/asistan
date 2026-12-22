import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { formatKurusPlain, toDateStr } from '@asistan/core';
import { useApp, INTENT_LABELS, METHOD_LABELS } from '../context';
import { Button, Card, Chip, Loading } from '../components/ui';
import {
  callGateway,
  executeDraft,
  getBalance,
  insertAssistantMessage,
  listAssistantMessages,
  listJobs,
  listLowStock,
  needsConfirmation,
  speak,
  stopSpeaking,
  useVoiceInput,
  type AssistantMessage,
  type Draft,
  type ParseCommandResponse,
} from '../lib';
import { colors, radius, spacing } from '../theme';
import type { ScreenKey } from './MainTabs';

const SPEAK_KEY = 'asistan_speak_enabled_v1';

const EXAMPLES = [
  "Ahmet'e 2 filtre sattim, 500 lira nakit",
  "Mehmet'ten 300 lira tahsil ettim",
  '10 tane yag filtresi aldim, tanesi 150 lira',
  'Bugun odeme dengem nasil?',
  'Depoda kac filtre kaldi?',
];

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

function timeOf(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

interface ChatItem extends AssistantMessage {
  pending?: boolean;
}

export function AsistanScreen({ onNavigate, onChanged }: { onNavigate: (k: ScreenKey) => void; onChanged: () => void }) {
  const app = useApp();
  const isStaff = app.membership.role === 'staff';
  const [items, setItems] = useState<ChatItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<Draft | null>(null);
  const [lastRawText, setLastRawText] = useState('');
  const [speakEnabled, setSpeakEnabled] = useState(false);
  const [today, setToday] = useState<{ inflow: number; outflow: number; net: number; receivable: number } | null>(null);
  const [openJobs, setOpenJobs] = useState<number | null>(null);
  const [lowStock, setLowStock] = useState<number>(0);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const scrollToEnd = useCallback(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
  }, []);

  const loadChat = useCallback(async () => {
    try {
      const msgs = await listAssistantMessages(60);
      setItems(msgs);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Mesajlar yuklenemedi.');
    } finally {
      setLoading(false);
      scrollToEnd();
    }
  }, [scrollToEnd]);

  const loadStatus = useCallback(async () => {
    try {
      if (isStaff) {
        const jobs = await listJobs();
        setOpenJobs(jobs.filter((j) => j.status === 'open' || j.status === 'in_progress').length);
        return;
      }
      const d = toDateStr(new Date());
      const [b, low] = await Promise.all([
        getBalance(app.tenant.id, d, d).catch(() => null),
        isStaff ? Promise.resolve([]) : listLowStock(app.tenant.id).catch(() => []),
      ]);
      if (b) setToday({ inflow: b.inflow_kurus, outflow: b.outflow_kurus, net: b.net_kurus, receivable: b.open_receivables_kurus });
      setLowStock(low.length);
    } catch {
      /* yoksay */
    }
  }, [app.tenant.id, isStaff]);

  useEffect(() => {
    void loadChat();
    void loadStatus();
    AsyncStorage.getItem(SPEAK_KEY).then((v) => setSpeakEnabled(v === '1'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSpeak = async () => {
    const next = !speakEnabled;
    setSpeakEnabled(next);
    await AsyncStorage.setItem(SPEAK_KEY, next ? '1' : '0');
    if (!next) stopSpeaking();
  };

  const addLocal = (direction: 'user' | 'assistant', content: string, kind = 'chat'): ChatItem => {
    const item: ChatItem = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      direction,
      kind,
      content,
      created_at: new Date().toISOString(),
      pending: true,
    };
    setItems((prev) => [...prev, item]);
    scrollToEnd();
    return item;
  };

  const persist = useCallback(
    (direction: 'user' | 'assistant', content: string, kind = 'chat') => {
      void insertAssistantMessage({
        tenantId: app.tenant.id,
        userId: app.userId,
        direction,
        kind,
        content,
      }).catch(() => {});
    },
    [app.tenant.id, app.userId],
  );

  const reply = useCallback(
    (text: string) => {
      const item: ChatItem = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction: 'assistant',
        kind: 'chat',
        content: text,
        created_at: new Date().toISOString(),
        pending: true,
      };
      setItems((prev) => [...prev, item]);
      scrollToEnd();
      persist('assistant', text);
      speak(text, speakEnabled);
    },
    [persist, speakEnabled, scrollToEnd],
  );

  const confirmDraft = useCallback(
    async (draft: Draft) => {
      setPendingDraft(null);
      setBusy(true);
      try {
        const res = await executeDraft(
          { tenantId: app.tenant.id, userId: app.userId, role: app.membership.role },
          draft,
          draft.amountKurus,
        );
        reply(res.reply);
        if (res.changed) {
          onChanged();
          void loadStatus();
        }
      } catch (err) {
        reply(err instanceof Error ? err.message : 'Islem kaydedilemedi.');
      } finally {
        setBusy(false);
      }
    },
    [app.tenant.id, app.userId, app.membership.role, reply, onChanged, loadStatus],
  );

  const sendText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busy || connecting) return;
      setInput('');
      setLastRawText(text);
      addLocal('user', text);
      persist('user', text);
      setConnecting(true);
      try {
        const res = await callGateway<ParseCommandResponse>('parse_command', { text });
        const draft = res.draft;
        if (!draft) {
          setConnecting(false);
          reply('Komut anlasilamadi. Farkli bir ifadeyle tekrar deneyebilirsiniz.');
          return;
        }
        setConnecting(false);
        if (needsConfirmation(draft)) {
          setPendingDraft(draft);
          scrollToEnd();
          return;
        }
        setBusy(true);
        try {
          const exec = await executeDraft(
            { tenantId: app.tenant.id, userId: app.userId, role: app.membership.role },
            draft,
            draft.amountKurus,
          );
          reply(exec.reply);
        } catch (err) {
          reply(err instanceof Error ? err.message : 'Sorgu tamamlanamadi.');
        } finally {
          setBusy(false);
        }
      } catch (err) {
        setConnecting(false);
        const e = err as { code?: string; message?: string };
        if (e.code === 'quota_exceeded') {
          reply(e.message ?? 'Yapay zeka kotaniz doldu. Ayarlardan kendi API anahtarinizi tanimlayabilirsiniz.');
        } else if (e.code === 'network') {
          reply('Internet baglantisi yok. Sesli komutlar icin baglanti gerekli; baglanti gelince tekrar deneyin.');
        } else {
          reply(e.message ?? 'Asistan yanit veremedi. Tekrar deneyin.');
        }
      }
    },
    [app.tenant.id, app.userId, app.membership.role, busy, connecting, persist, reply, scrollToEnd],
  );

  const voice = useVoiceInput((text) => {
    setInput(text);
    void sendText(text);
  });

  const cancelDraft = () => {
    setPendingDraft(null);
    reply('Iptal edildi, kayit yapilmadi.');
  };

  const editDraft = () => {
    setInput(lastRawText);
    setPendingDraft(null);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={80}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.chat}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={scrollToEnd}
      >
        {/* Durum karti */}
        <Card>
          {isStaff ? (
            <>
              <Text style={styles.cardTitle}>Bugunun isleri</Text>
              <Text style={styles.bigNumber}>{openJobs == null ? '...' : String(openJobs)}</Text>
              <Text style={styles.muted}>acik is var. Yeni is acmak icin "Isler" sekmesini kullan.</Text>
            </>
          ) : today ? (
            <>
              <Text style={styles.cardTitle}>Bugunun odeme dengesi</Text>
              <View style={styles.statRow}>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>Giris</Text>
                  <Text style={[styles.statValue, { color: colors.income }]}>{tl(today.inflow)}</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>Cikis</Text>
                  <Text style={[styles.statValue, { color: colors.expense }]}>{tl(today.outflow)}</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>Net</Text>
                  <Text style={[styles.statValue, { color: today.net >= 0 ? colors.income : colors.expense }]}>{tl(today.net)}</Text>
                </View>
              </View>
              <Text style={styles.muted}>
                Acik alacak: {tl(today.receivable)}
                {lowStock > 0 ? ` · ${lowStock} urunde dusuk stok` : ''}
              </Text>
            </>
          ) : (
            <Text style={styles.muted}>Gunluk ozet yukleniyor...</Text>
          )}
        </Card>

        {/* Hizli erisim */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing(3) }} contentContainerStyle={{ gap: spacing(2) }}>
          <QuickChip label="Islem Gecmisi" onPress={() => onNavigate('gecmis')} />
          <QuickChip label="Yakin Musteriler" onPress={() => onNavigate('yakin')} />
          <QuickChip label="Mesajlar / Mail" onPress={() => onNavigate('mesajlar')} />
        </ScrollView>

        {loading ? (
          <Loading text="Sohbet yukleniyor..." />
        ) : loadError ? (
          <Card>
            <Text style={styles.errorText}>{loadError}</Text>
            <Button title="Tekrar dene" variant="secondary" small onPress={() => void loadChat()} />
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <Text style={styles.cardTitle}>Merhaba, ben Asistan.</Text>
            <Text style={styles.muted}>
              Mikrofona basip konusabilir veya yazabilirsiniz. Soyle ornek komutlar:
            </Text>
            <View style={{ marginTop: spacing(3), gap: spacing(2) }}>
              {EXAMPLES.map((ex) => (
                <Pressable key={ex} onPress={() => setInput(ex)} style={styles.example}>
                  <Text style={styles.exampleText}>{ex}</Text>
                </Pressable>
              ))}
            </View>
          </Card>
        ) : (
          items.map((m) => <Bubble key={m.id} item={m} />)
        )}

        {connecting ? (
          <View style={[styles.bubbleRow, styles.bubbleRowAssistant]}>
            <View style={[styles.bubble, styles.bubbleAssistant]}>
              <Text style={styles.bubbleText}>Dusunuyor...</Text>
            </View>
          </View>
        ) : null}

        {pendingDraft ? (
          <DraftCard
            draft={pendingDraft}
            busy={busy}
            onConfirm={() => void confirmDraft(pendingDraft)}
            onCancel={cancelDraft}
            onEdit={editDraft}
          />
        ) : null}
      </ScrollView>

      {/* Giris alani */}
      <View style={styles.inputBar}>
        <Pressable
          onPress={() => (voice.listening ? voice.stop() : void voice.start())}
          style={[styles.mic, voice.listening && styles.micActive]}
          accessibilityRole="button"
          accessibilityLabel={voice.listening ? 'Dinlemeyi durdur' : 'Sesli komut'}
        >
          <Text style={styles.micText}>{voice.listening ? 'DUR' : 'MIC'}</Text>
        </Pressable>
        <TextInput
          style={styles.textInput}
          value={voice.listening && voice.partial ? voice.partial : input}
          onChangeText={setInput}
          placeholder={voice.listening ? 'Dinliyorum...' : 'Ornek: Ahmete 500 lira veresiye yaz'}
          placeholderTextColor="#94A3B8"
          editable={!voice.listening && !busy && !connecting}
          multiline
          maxLength={500}
          onSubmitEditing={() => void sendText(input)}
        />
        <Pressable
          onPress={() => void sendText(input)}
          style={[styles.send, (!input.trim() || busy || connecting) && { opacity: 0.4 }]}
          disabled={!input.trim() || busy || connecting}
          accessibilityRole="button"
          accessibilityLabel="Gonder"
        >
          <Text style={styles.sendText}>Gonder</Text>
        </Pressable>
      </View>
      <View style={styles.footerBar}>
        <Pressable onPress={() => void toggleSpeak()} hitSlop={8}>
          <Text style={styles.footerLink}>{speakEnabled ? 'Sesli yanit: ACIK' : 'Sesli yanit: KAPALI'}</Text>
        </Pressable>
        <Text style={styles.footerHint}>
          {voice.listening ? 'Dinliyorum, bitince tekrar dokunun.' : busy ? 'Kaydediliyor...' : 'Kayitlar sizin onayinizla olusur.'}
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

function QuickChip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.quickChip} accessibilityRole="button">
      <Text style={styles.quickChipText}>{label}</Text>
    </Pressable>
  );
}

function Bubble({ item }: { item: ChatItem }) {
  const isUser = item.direction === 'user';
  return (
    <View style={[styles.bubbleRow, isUser ? styles.bubbleRowUser : styles.bubbleRowAssistant]}>
      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
        {item.kind !== 'chat' && !isUser ? (
          <Text style={styles.bubbleKind}>{item.kind === 'briefing' ? 'Brifing' : 'Asistan'}</Text>
        ) : null}
        <Text style={[styles.bubbleText, isUser && { color: '#FFFFFF' }]}>{item.content}</Text>
        <Text style={[styles.bubbleTime, isUser && { color: '#CCFBF1' }]}>{timeOf(item.created_at)}</Text>
      </View>
    </View>
  );
}

function DraftCard({
  draft,
  busy,
  onConfirm,
  onCancel,
  onEdit,
}: {
  draft: Draft;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onEdit: () => void;
}) {
  const items = draft.items ?? [];
  return (
    <Card style={styles.draft}>
      <View style={styles.draftHeader}>
        <Chip label={`TASLAK · ${INTENT_LABELS[draft.intent] ?? draft.intent}`} tone="warning" />
        <Text style={styles.confidence}>Guven: %{Math.round(draft.confidence * 100)}</Text>
      </View>
      <Text style={styles.draftExplanation}>{draft.explanation || 'Komut taslagi'}</Text>
      {draft.customerName || draft.supplierName ? (
        <Text style={styles.draftLine}>Cari: {draft.customerName ?? draft.supplierName}</Text>
      ) : null}
      {draft.amountKurus != null ? (
        <Text style={styles.draftLine}>
          {draft.intent === 'set_fixed_expense' ? 'Aylik tutar' : 'Tutar'}: {tl(draft.amountKurus)}
        </Text>
      ) : null}
      {draft.method ? <Text style={styles.draftLine}>Odeme: {METHOD_LABELS[draft.method] ?? draft.method}</Text> : null}
      {draft.title ? <Text style={styles.draftLine}>Baslik: {draft.title}</Text> : null}
      {draft.description ? <Text style={styles.draftLine}>Aciklama: {draft.description}</Text> : null}
      {draft.remindAt ? <Text style={styles.draftLine}>Zaman: {draft.remindAt}</Text> : null}
      {draft.period ? <Text style={styles.draftLine}>Donem: {draft.period}</Text> : null}
      {items.length > 0 ? (
        <View style={{ marginTop: spacing(2) }}>
          {items.map((it, idx) => (
            <Text key={idx} style={styles.draftItem}>
              • {it.qty} x {it.productName ?? it.description ?? 'Kalem'}
              {it.unitPriceKurus != null ? ` (${tl(it.unitPriceKurus)})` : ''}
              {it.kind === 'service' ? ' [iscilik/hizmet]' : ' [urun]'}
            </Text>
          ))}
        </View>
      ) : null}
      <Text style={styles.draftWarn}>Bu bilgiler dogruysa onaylayin. Kayit onaydan sonra olusturulur.</Text>
      <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(3) }}>
        <Button title="Onayla" onPress={onConfirm} loading={busy} style={{ flex: 1 }} />
        <Button title="Vazgec" variant="ghost" onPress={onCancel} disabled={busy} />
        <Button title="Duzenle" variant="secondary" onPress={onEdit} disabled={busy} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  chat: { paddingHorizontal: spacing(4), paddingBottom: spacing(6) },
  cardTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: spacing(1) },
  bigNumber: { fontSize: 28, fontWeight: '800', color: colors.primary, marginVertical: spacing(1) },
  muted: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  errorText: { fontSize: 14, color: colors.danger, marginBottom: spacing(2) },
  statRow: { flexDirection: 'row', gap: spacing(3), marginVertical: spacing(2) },
  stat: { flex: 1 },
  statLabel: { fontSize: 11, color: colors.muted, fontWeight: '600' },
  statValue: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  quickChip: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing(3),
    paddingVertical: spacing(2),
    borderRadius: 999,
  },
  quickChipText: { color: colors.primaryDark, fontSize: 13, fontWeight: '700' },
  example: {
    backgroundColor: '#F1F5F9',
    borderRadius: radius.sm,
    paddingHorizontal: spacing(3),
    paddingVertical: spacing(2.5),
  },
  exampleText: { fontSize: 14, color: colors.primaryDark, fontWeight: '600' },
  bubbleRow: { flexDirection: 'row', marginBottom: spacing(2.5) },
  bubbleRowUser: { justifyContent: 'flex-end' },
  bubbleRowAssistant: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '86%', borderRadius: radius.md, paddingHorizontal: spacing(3), paddingVertical: spacing(2.5) },
  bubbleUser: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
  bubbleAssistant: { backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, color: colors.text, lineHeight: 21 },
  bubbleKind: { fontSize: 10, fontWeight: '800', color: colors.primary, marginBottom: 2, textTransform: 'uppercase' },
  bubbleTime: { fontSize: 10, color: colors.muted, marginTop: spacing(1), textAlign: 'right' },
  draft: { borderColor: colors.warning, borderWidth: 1, backgroundColor: '#FFFBEB' },
  draftHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing(2) },
  confidence: { fontSize: 11, color: colors.muted },
  draftExplanation: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing(1.5) },
  draftLine: { fontSize: 14, color: colors.text, marginTop: 2 },
  draftItem: { fontSize: 13, color: colors.text, marginTop: 2 },
  draftWarn: { fontSize: 12, color: colors.warning, marginTop: spacing(3), lineHeight: 17 },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing(2),
    paddingHorizontal: spacing(3),
    paddingTop: spacing(2),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: '#FFFFFF',
  },
  mic: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micActive: { backgroundColor: colors.danger },
  micText: { fontSize: 12, fontWeight: '800', color: colors.primaryDark },
  textInput: {
    flex: 1,
    minHeight: 48,
    maxHeight: 110,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing(3),
    paddingVertical: spacing(2.5),
    fontSize: 15,
    color: colors.text,
  },
  send: {
    height: 48,
    paddingHorizontal: spacing(3),
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  footerBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing(4),
    paddingBottom: spacing(1),
    paddingTop: spacing(1),
    backgroundColor: '#FFFFFF',
  },
  footerLink: { fontSize: 11, color: colors.primary, fontWeight: '700' },
  footerHint: { fontSize: 11, color: colors.muted },
});
