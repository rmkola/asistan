import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, Sheet } from '../components/ui';
import {
  callGateway,
  callMailSync,
  createJob,
  getMyIntegration,
  listCustomers,
  listExternalMessages,
  updateExternalMessage,
  type CustomerBalance,
  type ExternalMessage,
  type IntegrationRow,
} from '../lib';
import { colors, spacing } from '../theme';
import type { ScreenKey } from './MainTabs';

const SOURCE_LABEL: Record<ExternalMessage['source'], string> = {
  imap: 'Mail',
  share: 'Paylasim',
  whatsapp_share: 'WhatsApp',
};

function dateLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(0, 16);
  }
}

export function MessagesScreen({ onNavigate }: { onNavigate: (k: ScreenKey) => void }) {
  const app = useApp();
  const [list, setList] = useState<ExternalMessage[]>([]);
  const [customers, setCustomers] = useState<CustomerBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [imapOpen, setImapOpen] = useState(false);
  const [integration, setIntegration] = useState<IntegrationRow | null>(null);
  const [host, setHost] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [senders, setSenders] = useState('');
  const [keywords, setKeywords] = useState('');
  const [savingImap, setSavingImap] = useState(false);

  const load = useCallback(async () => {
    try {
      const [msgs, caris, integ] = await Promise.all([
        listExternalMessages(60),
        listCustomers(app.tenant.id).catch(() => []),
        getMyIntegration().catch(() => null),
      ]);
      setList(msgs);
      setCustomers(caris);
      setIntegration(integ);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mesajlar yuklenemedi.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [app.tenant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  function openImap() {
    const cfg = (integration?.config ?? {}) as { host?: string; username?: string; sender_allowlist?: string[]; subject_keywords?: string[] };
    setHost(cfg.host ?? '');
    setUsername(cfg.username ?? '');
    setSenders((cfg.sender_allowlist ?? []).join(', '));
    setKeywords((cfg.subject_keywords ?? []).join(', '));
    setPassword('');
    setError(null);
    setImapOpen(true);
  }

  async function saveImap() {
    if (!host.trim() || !username.trim() || !password.trim()) {
      setError('Sunucu, e-posta ve uygulama sifresi gerekli.');
      return;
    }
    setSavingImap(true);
    setError(null);
    try {
      await callMailSync('configure', {
        host: host.trim(),
        username: username.trim(),
        password,
        senders,
        keywords,
        port: 993,
        secure: true,
      });
      setPassword('');
      setImapOpen(false);
      setMsg('IMAP mail baglantisi kaydedildi. Simdi senkronize edebilirsiniz.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'IMAP kaydedilemedi.');
    } finally {
      setSavingImap(false);
    }
  }

  async function syncImap() {
    setSyncing(true);
    setError(null);
    setMsg(null);
    try {
      const res = (await callMailSync('sync')) as { results?: Array<{ fetched: number; inserted: number; error?: string }> };
      const first = res.results?.[0];
      if (first?.error) {
        setError(`Senkronizasyon hatasi: ${first.error}`);
      } else {
        setMsg(`Mail tarandi: ${first?.inserted ?? 0} yeni mail eklendi.`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mail senkronizasyonu basarisiz.');
    } finally {
      setSyncing(false);
    }
  }

  async function removeImap() {
    setSavingImap(true);
    try {
      await callMailSync('delete');
      setIntegration(null);
      setImapOpen(false);
      setMsg('IMAP baglantisi ve kayitli mailler silindi.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'IMAP silinemedi.');
    } finally {
      setSavingImap(false);
    }
  }

  async function summarize(message: ExternalMessage) {
    const sourceText = message.snippet ?? message.summary ?? '';
    if (!sourceText.trim()) {
      setError('Bu mesajin icerigi bos.');
      return;
    }
    setBusyId(message.id);
    setError(null);
    setMsg(null);
    try {
      const res = await callGateway<{ text?: string }>('summarize', { data: { gonderen: message.sender, konu: message.subject, metin: sourceText } });
      const summary = (res.text ?? '').trim();
      if (!summary) throw new Error('Ozet uretilemedi.');

      let matchedId: string | null = message.matched_customer_supplier_id;
      try {
        const candidates = customers.slice(0, 40).map((c) => ({ id: c.cari_id, name: c.name }));
        if (candidates.length) {
          const m = await callGateway<{ match?: { customer_id?: string | null; confidence?: number } }>('match_customer', {
            text: `${message.sender ?? ''} ${message.subject ?? ''} ${sourceText}`.slice(0, 800),
            candidates,
          });
          const cid = m.match?.customer_id ?? null;
          const conf = m.match?.confidence ?? 0;
          if (cid && conf >= 0.6 && customers.some((c) => c.cari_id === cid)) matchedId = cid;
        }
      } catch {
        /* eslestirme basarisiz - ozet yine de kaydedilir */
      }

      await updateExternalMessage(message.id, { summary, is_read: true, matched_customer_supplier_id: matchedId });
      setMsg(
        matchedId
          ? `Ozet kaydedildi ve ${customers.find((c) => c.cari_id === matchedId)?.name ?? 'musteri'} ile eslestirildi.`
          : 'Ozet kaydedildi.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ozetlenemedi.');
    } finally {
      setBusyId(null);
    }
  }

  async function createJobFromMessage(message: ExternalMessage) {
    try {
      const matched = message.matched_customer_supplier_id;
      const title = (message.subject ?? message.summary ?? 'Paylasilan istek').slice(0, 80);
      await createJob({
        tenantId: app.tenant.id,
        userId: app.userId,
        customerId: matched,
        title,
        description: `${message.sender ?? ''}\n${message.snippet ?? ''}`.trim().slice(0, 500),
        laborKurus: 0,
      });
      setMsg('Mesajdan is kaydi olusturuldu. "Isler" sekmesinden duzenleyebilirsiniz.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Is kaydi olusturulamadi.');
    }
  }

  if (loading) return <Loading text="Mesajlar yukleniyor..." />;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), gap: spacing(2) }}>
        <Banner kind="info" text="WhatsApp veya diger uygulamalardan metin paylasirken 'Asistan'i secin; mesaj burada listelenir. Mail icin asagidan IMAP baglayabilirsiniz." />
        {msg ? <Banner kind="success" text={msg} onPress={() => setMsg(null)} /> : null}
        {error ? <Banner kind="danger" text={error} onPress={() => setError(null)} /> : null}
        <View style={{ flexDirection: 'row', gap: spacing(2), flexWrap: 'wrap' }}>
          <Button title={integration ? 'IMAP Baglantisini Duzenle' : 'IMAP Mail Bagla'} variant="secondary" small onPress={openImap} />
          {integration ? (
            <Button title="Mailleri Tara" variant="secondary" small onPress={() => void syncImap()} loading={syncing} />
          ) : null}
          <Button title="Asistan'a Sor" variant="ghost" small onPress={() => onNavigate('asistan')} />
        </View>
        {integration ? (
          <Text style={styles.integrationInfo}>
            IMAP: {(integration.config as { username?: string }).username ?? 'bagli'} · Son tarama:{' '}
            {integration.last_sync_at ? dateLabel(integration.last_sync_at) : 'henuz yok'}
            {integration.last_error ? ` · Son hata: ${integration.last_error}` : ''}
          </Text>
        ) : null}
      </View>

      <FlatList
        data={list}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), paddingBottom: spacing(8) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        ListEmptyComponent={
          <EmptyState
            title="Henuz mesaj yok"
            hint="WhatsApp'ta mesaja basili tutup Paylas > Asistan'i secin veya IMAP mail baglayip senkronize edin."
          />
        }
        renderItem={({ item }) => {
          const matched = customers.find((c) => c.cari_id === item.matched_customer_supplier_id);
          return (
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) }}>
                <Chip label={SOURCE_LABEL[item.source]} tone={item.source === 'imap' ? 'info' : 'success'} />
                <Text style={styles.sub}>{dateLabel(item.received_at)}</Text>
              </View>
              <Text style={styles.sender} numberOfLines={1}>
                {item.sender ?? 'Bilinmeyen'}
                {item.subject ? ` · ${item.subject}` : ''}
              </Text>
              <Text style={styles.snippet} numberOfLines={3}>
                {item.snippet ?? ''}
              </Text>
              {item.summary ? (
                <View style={styles.summaryBox}>
                  <Text style={styles.summaryLabel}>Asistan ozeti</Text>
                  <Text style={styles.summaryText}>{item.summary}</Text>
                </View>
              ) : null}
              {matched ? <Text style={styles.matched}>Eslesen musteri: {matched.name}</Text> : null}
              <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(3), flexWrap: 'wrap' }}>
                <Button
                  title={item.summary ? 'Yeniden Ozetle' : 'Ozetle ve Eslestir'}
                  variant="secondary"
                  small
                  onPress={() => void summarize(item)}
                  loading={busyId === item.id}
                />
                <Button title="Is Ac" variant="secondary" small onPress={() => void createJobFromMessage(item)} />
              </View>
            </Card>
          );
        }}
      />

      <Sheet visible={imapOpen} title="IMAP Mail Baglantisi" onClose={() => setImapOpen(false)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <Banner
          kind="info"
          text="Gmail vb. icin uygulama sifresi kullanin (2 adimli dogrulama + uygulama sifresi). Sifre sifrelenerek saklanir, yalnizca secili gonderen/konulardaki son 7 gunun mail basliklari kaydedilir."
        />
        <Input label="IMAP sunucusu" value={host} onChangeText={setHost} placeholder="Ornek: imap.gmail.com" autoCapitalize="none" />
        <Input label="E-posta adresi" value={username} onChangeText={setUsername} placeholder="ornek@gmail.com" keyboardType="email-address" autoCapitalize="none" />
        <Input label="Uygulama sifresi" value={password} onChangeText={setPassword} placeholder="16 haneli uygulama sifresi" secureTextEntry autoCapitalize="none" />
        <Input label="Izinli gonderenler (virgulle, opsiyonel)" value={senders} onChangeText={setSenders} placeholder="fatura@firma.com, muhasebe@..." autoCapitalize="none" />
        <Input label="Konu anahtar kelimeleri (virgulle, opsiyonel)" value={keywords} onChangeText={setKeywords} placeholder="fatura, odeme, teklif" autoCapitalize="none" />
        <Button title="Baglantiyi kaydet" onPress={() => void saveImap()} loading={savingImap} />
        {integration ? (
          <View style={{ marginTop: spacing(2) }}>
            <Button title="Baglantiyi ve Kayitli Mailleri Sil" variant="ghost" onPress={() => void removeImap()} disabled={savingImap} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  sub: { fontSize: 12, color: colors.muted },
  integrationInfo: { fontSize: 11, color: colors.muted, lineHeight: 16 },
  sender: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: spacing(2) },
  snippet: { fontSize: 13, color: colors.text, marginTop: spacing(1), lineHeight: 19 },
  summaryBox: { backgroundColor: colors.primarySoft, borderRadius: 8, padding: spacing(2.5), marginTop: spacing(2) },
  summaryLabel: { fontSize: 10, fontWeight: '800', color: colors.primaryDark, textTransform: 'uppercase', marginBottom: 2 },
  summaryText: { fontSize: 13, color: colors.primaryDark, lineHeight: 19 },
  matched: { fontSize: 12, color: colors.success, fontWeight: '700', marginTop: spacing(2) },
});
