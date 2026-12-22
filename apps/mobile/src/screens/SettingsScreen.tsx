import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatKurusPlain, toKurus } from '@asistan/core';
import { ROLE_LABELS, useApp } from '../context';
import { Banner, Button, Card, Chip, Input, Loading, SectionTitle, Sheet } from '../components/ui';
import {
  callGateway,
  flushQueue,
  getQueueLength,
  getSchedule,
  listFixedExpenses,
  listFixedPeriods,
  rpcWrite,
  showLocalNotification,
  updateTenant,
  upsertSchedule,
  type FixedExpense,
  type FixedExpensePeriod,
  type QuotaResponse,
  type Schedule,
} from '../lib';
import { scheduleDailyReminders } from '../lib/notify';
import { supabase } from '../lib/supabase';
import { colors, spacing } from '../theme';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

type Provider = 'openai' | 'gemini' | 'anthropic' | 'deepseek' | 'local';
const PROVIDERS: Array<{ value: Provider; label: string }> = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'local', label: 'Yerel (OpenAI uyumlu)' },
];

interface ByokItem {
  provider: string;
  key_hint: string | null;
  is_active: boolean;
}

function ToggleRow({ label, value, onToggle }: { label: string; value: boolean; onToggle: () => void }) {
  return (
    <View style={styles.toggleRow}>
      <Text style={styles.toggleLabel}>{label}</Text>
      <Button title={value ? 'ACIK' : 'KAPALI'} variant={value ? 'secondary' : 'ghost'} small onPress={onToggle} />
    </View>
  );
}

export function SettingsScreen() {
  const app = useApp();
  const role = app.membership.role;
  const isOwner = role === 'owner';
  const canSeeReports = role === 'owner' || role === 'manager' || role === 'accountant';

  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Isletme duzenleme
  const [tenantOpen, setTenantOpen] = useState(false);
  const [tName, setTName] = useState(app.tenant.name);
  const [tPhone, setTPhone] = useState(app.tenant.phone ?? '');
  const [tAddress, setTAddress] = useState(app.tenant.address ?? '');
  const [tTerm, setTTerm] = useState(String(app.tenant.default_payment_term_days ?? 0));
  const [tenantBusy, setTenantBusy] = useState(false);

  // Tercihler
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleBusy, setScheduleBusy] = useState(false);

  // Kota
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);

  // BYOK
  const [byok, setByok] = useState<ByokItem[]>([]);
  const [byokOpen, setByokOpen] = useState(false);
  const [provider, setProvider] = useState<Provider>('openai');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [modelName, setModelName] = useState('');
  const [byokBusy, setByokBusy] = useState(false);

  // Sabit giderler
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpense[]>([]);
  const [periods, setPeriods] = useState<FixedExpensePeriod[]>([]);
  const [fixedLoading, setFixedLoading] = useState(false);
  const [fixedBusy, setFixedBusy] = useState(false);
  const [editPeriod, setEditPeriod] = useState<FixedExpensePeriod | null>(null);
  const [editAmount, setEditAmount] = useState('');

  // Kuyruk
  const [queueLen, setQueueLen] = useState(0);
  const [flushing, setFlushing] = useState(false);

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const flash = (text: string) => {
    setMsg(text);
    setError(null);
  };

  const loadSchedule = useCallback(async () => {
    try {
      const s = await getSchedule(app.tenant.id, app.userId);
      setSchedule(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tercihler yuklenemedi.');
    } finally {
      setScheduleLoading(false);
    }
  }, [app.tenant.id, app.userId]);

  const loadQuota = useCallback(async () => {
    setQuotaBusy(true);
    try {
      const q = await callGateway<QuotaResponse>('quota');
      setQuota(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kota bilgisi alinamadi.');
    } finally {
      setQuotaBusy(false);
    }
  }, []);

  const loadByok = useCallback(async () => {
    if (!isOwner) return;
    try {
      const res = await callGateway<{ credentials?: ByokItem[] }>('list_byok');
      setByok(res.credentials ?? []);
    } catch {
      /* yoksay */
    }
  }, [isOwner]);

  const loadFixed = useCallback(async () => {
    if (!canSeeReports) return;
    setFixedLoading(true);
    try {
      if (isOwner) {
        await rpcWrite('ensure_fixed_expense_periods', { p_tenant_id: app.tenant.id, p_year: year, p_month: month }, 'Sabit gider donemleri');
      }
      const [exps, pers] = await Promise.all([
        listFixedExpenses(app.tenant.id),
        listFixedPeriods(app.tenant.id, year, month),
      ]);
      setFixedExpenses(exps);
      setPeriods(pers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sabit giderler yuklenemedi.');
    } finally {
      setFixedLoading(false);
    }
  }, [app.tenant.id, canSeeReports, isOwner, year, month]);

  const loadQueue = useCallback(async () => {
    setQueueLen(await getQueueLength());
  }, []);

  useEffect(() => {
    void loadSchedule();
    void loadQueue();
    if (canSeeReports) {
      void loadQuota();
      void loadFixed();
    }
    if (isOwner) void loadByok();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveTenant() {
    if (tName.trim().length < 2) {
      setError('Isletme adi gerekli.');
      return;
    }
    setTenantBusy(true);
    setError(null);
    try {
      await updateTenant(app.tenant.id, {
        name: tName.trim(),
        phone: tPhone.trim() || null,
        address: tAddress.trim() || null,
        default_payment_term_days: Math.max(0, parseInt(tTerm, 10) || 0),
      });
      setTenantOpen(false);
      flash('Isletme bilgileri guncellendi. Ust bilgide gormek icin uygulamayi yeniden baslatin.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Isletme guncellenemedi.');
    } finally {
      setTenantBusy(false);
    }
  }

  function patchSchedule(patch: Partial<Schedule>) {
    setSchedule((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  async function saveSchedule() {
    if (!schedule) return;
    setScheduleBusy(true);
    setError(null);
    try {
      await upsertSchedule(app.tenant.id, app.userId, schedule);
      await scheduleDailyReminders(schedule);
      flash('Bildirim tercihleri kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tercihler kaydedilemedi.');
    } finally {
      setScheduleBusy(false);
    }
  }

  async function testNotification() {
    const ok = await import('../lib/notify').then((m) => m.ensureNotificationsReady());
    if (!ok) {
      setError('Bildirim izni verilmedi. Telefon ayarlarindan Asistan bildirimlerine izin verin.');
      return;
    }
    await showLocalNotification('Asistan test bildirimi', 'Bildirimler calisiyor. Brifing ve uyarilar bu sekilde gorunecek.');
    flash('Test bildirimi gonderildi.');
  }

  async function saveByok() {
    if (!apiKey.trim()) {
      setError('API anahtari gerekli.');
      return;
    }
    if (provider === 'local' && !baseUrl.trim()) {
      setError('Yerel saglayici icin sunucu adresi (baseUrl) gerekli.');
      return;
    }
    setByokBusy(true);
    setError(null);
    try {
      await callGateway('set_byok', {
        provider,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || undefined,
        model: modelName.trim() || undefined,
      });
      setApiKey('');
      setBaseUrl('');
      setModelName('');
      setByokOpen(false);
      flash(`${provider} API anahtari sifrelenerek kaydedildi. Bundan sonra AI istekleri bu anahtarla yapilacak.`);
      await Promise.all([loadByok(), loadQuota()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'API anahtari kaydedilemedi.');
    } finally {
      setByokBusy(false);
    }
  }

  async function removeByok(p: string) {
    setByokBusy(true);
    setError(null);
    try {
      await callGateway('delete_byok', { provider: p });
      flash(`${p} anahtari silindi.`);
      await Promise.all([loadByok(), loadQuota()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Anahtar silinemedi.');
    } finally {
      setByokBusy(false);
    }
  }

  function openEditPeriod(p: FixedExpensePeriod) {
    setEditPeriod(p);
    setEditAmount(formatKurusPlain(p.amount_kurus).replace(/\./g, '').replace(',', '.'));
    setError(null);
  }

  async function savePeriod() {
    if (!editPeriod) return;
    const amount = toKurus(parseFloat(editAmount.replace(',', '.')) || 0);
    if (amount < 0) {
      setError('Gecerli bir tutar girin.');
      return;
    }
    setFixedBusy(true);
    setError(null);
    try {
      await rpcWrite(
        'update_fixed_expense_period',
        { p_period_id: editPeriod.id, p_amount_kurus: amount, p_note: 'Mobil panelden guncellendi' },
        'Sabit gider guncelleme',
      );
      setEditPeriod(null);
      flash('Sabit gider tutari guncellendi (taslak). Onaylayinca kesinlesir.');
      await loadFixed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sabit gider guncellenemedi.');
    } finally {
      setFixedBusy(false);
    }
  }

  async function confirmPeriods() {
    setFixedBusy(true);
    setError(null);
    try {
      await rpcWrite(
        'confirm_fixed_expense_periods',
        { p_tenant_id: app.tenant.id, p_year: year, p_month: month, p_fixed_expense_id: null },
        `${month}/${year} sabit gider onayi`,
      );
      flash(`${month}/${year} sabit giderleri onaylandi. Kar/zarar raporunda kesin tutar olarak kullanilacak.`);
      await loadFixed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Onaylanamadi.');
    } finally {
      setFixedBusy(false);
    }
  }

  async function flushNow() {
    setFlushing(true);
    try {
      const res = await flushQueue();
      await loadQueue();
      flash(`Kuyruk: ${res.flushed} kaydedildi, ${res.failed} hata, ${res.remaining} bekliyor.`);
    } finally {
      setFlushing(false);
    }
  }

  if (scheduleLoading) return <Loading text="Ayarlar yukleniyor..." />;

  const draftCount = periods.filter((p) => p.status === 'draft').length;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {msg ? <Banner kind="success" text={msg} onPress={() => setMsg(null)} /> : null}
      {error ? <Banner kind="danger" text={error} onPress={() => setError(null)} /> : null}

      <Card>
        <Text style={styles.cardTitle}>Hesap</Text>
        <Text style={styles.line}>{app.profile?.full_name ?? 'Isim girilmemis'} · {ROLE_LABELS[role]}</Text>
        <Text style={styles.sub}>{app.tenant.name}</Text>
        {isOwner ? (
          <View style={{ marginTop: spacing(3) }}>
            <Button title="Isletme Bilgilerini Duzenle" variant="secondary" small onPress={() => { setTName(app.tenant.name); setTPhone(app.tenant.phone ?? ''); setTAddress(app.tenant.address ?? ''); setTTerm(String(app.tenant.default_payment_term_days ?? 0)); setTenantOpen(true); }} />
          </View>
        ) : null}
      </Card>

      <SectionTitle>Asistan Bildirim Tercihleri</SectionTitle>
      {schedule ? (
        <Card>
          <ToggleRow label="Sabah brifingi" value={schedule.morning_briefing_enabled} onToggle={() => patchSchedule({ morning_briefing_enabled: !schedule.morning_briefing_enabled })} />
          <Input label="Sabah brifing saati (SS:DD)" value={schedule.morning_briefing_time?.slice(0, 5) ?? '08:00'} onChangeText={(v) => patchSchedule({ morning_briefing_time: v })} placeholder="08:00" />
          <ToggleRow label="Aksam ozeti" value={schedule.evening_summary_enabled} onToggle={() => patchSchedule({ evening_summary_enabled: !schedule.evening_summary_enabled })} />
          <Input label="Aksam ozeti saati (SS:DD)" value={schedule.evening_summary_time?.slice(0, 5) ?? '19:00'} onChangeText={(v) => patchSchedule({ evening_summary_time: v })} placeholder="19:00" />
          <View style={{ flexDirection: 'row', gap: spacing(2) }}>
            <View style={{ flex: 1 }}>
              <Input label="Sessiz saat baslangic" value={schedule.quiet_start?.slice(0, 5) ?? '22:00'} onChangeText={(v) => patchSchedule({ quiet_start: v })} placeholder="22:00" />
            </View>
            <View style={{ flex: 1 }}>
              <Input label="Sessiz saat bitis" value={schedule.quiet_end?.slice(0, 5) ?? '07:00'} onChangeText={(v) => patchSchedule({ quiet_end: v })} placeholder="07:00" />
            </View>
          </View>
          <ToggleRow label="Odeme dengesi uyarilari" value={schedule.payment_balance_alerts} onToggle={() => patchSchedule({ payment_balance_alerts: !schedule.payment_balance_alerts })} />
          <ToggleRow label="Dusuk stok uyarilari" value={schedule.low_stock_alerts} onToggle={() => patchSchedule({ low_stock_alerts: !schedule.low_stock_alerts })} />
          <ToggleRow label="Vadesi gelen borc uyarilari" value={schedule.debt_due_alerts} onToggle={() => patchSchedule({ debt_due_alerts: !schedule.debt_due_alerts })} />
          <ToggleRow label="Token / kota uyarilari" value={schedule.quota_alerts} onToggle={() => patchSchedule({ quota_alerts: !schedule.quota_alerts })} />
          <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(2) }}>
            <Button title="Tercihleri Kaydet" onPress={() => void saveSchedule()} loading={scheduleBusy} style={{ flex: 1 }} />
            <Button title="Test Bildirimi" variant="secondary" onPress={() => void testNotification()} />
          </View>
        </Card>
      ) : (
        <Banner kind="warning" text="Tercihler bulunamadi." />
      )}

      {canSeeReports ? (
        <>
          <SectionTitle>Yapay Zeka ve Kota</SectionTitle>
          <Card>
            {quota ? (
              <>
                <Text style={styles.line}>
                  Gunluk kullanim: {quota.usedToday.toLocaleString('tr-TR')} token
                  {quota.dailyPct != null ? ` (%${quota.dailyPct})` : ''}
                </Text>
                <Text style={styles.sub}>
                  Aylik kullanim: {quota.usedMonth.toLocaleString('tr-TR')} token
                  {quota.monthlyPct != null ? ` (%${quota.monthlyPct})` : ''}
                </Text>
                <View style={{ flexDirection: 'row', marginTop: spacing(2) }}>
                  <Chip
                    label={quota.level === 'ok' ? 'Kota durumu: Normal' : quota.level === 'warning' ? 'Kota %80 doldu' : 'Kota doldu'}
                    tone={quota.level === 'ok' ? 'success' : quota.level === 'warning' ? 'warning' : 'danger'}
                  />
                </View>
                {quota.providerQuota?.remaining_quota ? (
                  <Text style={[styles.sub, { marginTop: spacing(2) }]}>
                    Son saglayici yaniti ({quota.providerQuota.provider}): kalan token{' '}
                    {String((quota.providerQuota.remaining_quota as { remainingTokens?: number }).remainingTokens ?? '-')}
                  </Text>
                ) : null}
              </>
            ) : (
              <Text style={styles.sub}>{quotaBusy ? 'Kota bilgisi aliniyor...' : 'Kota bilgisi yok.'}</Text>
            )}
            <View style={{ marginTop: spacing(3) }}>
              <Button title="Kotayi Yenile" variant="secondary" small onPress={() => void loadQuota()} loading={quotaBusy} />
            </View>
          </Card>

          {isOwner ? (
            <Card>
              <Text style={styles.cardTitle}>Kendi API Anahtariniz (BYOK)</Text>
              <Text style={styles.sub}>
                Anahtarinizi tanimlarsaniz AI istekleri uygulama kontoru yerine kendi hesabinizdan yapilir. Anahtarlar sifrelenerek saklanir; mobil uygulama geri okuyamaz.
              </Text>
              {byok.length ? (
                <View style={{ marginTop: spacing(2) }}>
                  {byok.map((b) => (
                    <View key={b.provider} style={styles.byokRow}>
                      <Text style={styles.line}>
                        {b.provider} · {b.key_hint ?? '****'}
                      </Text>
                      <Button title="Sil" variant="ghost" small onPress={() => void removeByok(b.provider)} disabled={byokBusy} />
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={[styles.sub, { marginTop: spacing(2) }]}>Henuz anahtar tanimlanmamis; uygulama kontoru kullaniliyor.</Text>
              )}
              <View style={{ marginTop: spacing(3) }}>
                <Button title="+ API Anahtari Ekle" variant="secondary" small onPress={() => { setProvider('openai'); setApiKey(''); setBaseUrl(''); setModelName(''); setError(null); setByokOpen(true); }} />
              </View>
            </Card>
          ) : null}

          <SectionTitle>Aylik Sabit Giderler ({String(month).padStart(2, '0')}/{year})</SectionTitle>
          <Card>
            {fixedLoading ? (
              <Text style={styles.sub}>Yukleniyor...</Text>
            ) : fixedExpenses.length === 0 ? (
              <Text style={styles.sub}>Henuz sabit gider tanimli degil. Asistan'a "kira 15000 oldu" diyerek ekleyebilir veya web paneli kullanabilirsiniz.</Text>
            ) : (
              periods.map((p) => {
                const fe = fixedExpenses.find((e) => e.id === p.fixed_expense_id);
                return (
                  <View key={p.id} style={styles.periodRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.line}>{fe?.name ?? 'Sabit gider'}</Text>
                      <Text style={styles.sub}>
                        {tl(p.amount_kurus)} · {p.status === 'confirmed' ? 'Onayli (kesin)' : 'Taslak (tahmini)'}
                      </Text>
                    </View>
                    {isOwner ? (
                      <Button title="Tutari Duzenle" variant="ghost" small onPress={() => openEditPeriod(p)} />
                    ) : (
                      <Chip label={p.status === 'confirmed' ? 'Kesin' : 'Tahmini'} tone={p.status === 'confirmed' ? 'success' : 'warning'} />
                    )}
                  </View>
                );
              })
            )}
            {isOwner && periods.length > 0 ? (
              <View style={{ marginTop: spacing(3), gap: spacing(2) }}>
                {draftCount > 0 ? (
                  <Button title={`Bu Ayin Sabit Giderlerini Onayla (${draftCount} taslak)`} onPress={() => void confirmPeriods()} loading={fixedBusy} />
                ) : (
                  <Chip label="Bu ay tum sabit giderler onayli" tone="success" />
                )}
                <Button title="Listeyi Yenile" variant="secondary" small onPress={() => void loadFixed()} />
              </View>
            ) : null}
            <Text style={[styles.sub, { marginTop: spacing(3) }]}>
              Onaylanmayan taslaklar kar/zarar raporunda "tahmini" olarak isaretlenir. Alt kullanicilar bu bolumu goremez.
            </Text>
          </Card>
        </>
      ) : null}

      <SectionTitle>Cevrimdisi Kuyruk</SectionTitle>
      <Card>
        <Text style={styles.line}>{queueLen} bekleyen islem var</Text>
        <Text style={styles.sub}>Internet yokken yapilan kayitlar burada birikir ve baglanti gelince otomatik kaydedilir.</Text>
        {queueLen > 0 ? (
          <View style={{ marginTop: spacing(3) }}>
            <Button title="Simdi Kaydetmeyi Dene" variant="secondary" small onPress={() => void flushNow()} loading={flushing} />
          </View>
        ) : null}
      </Card>

      <Button title="Cikis Yap" variant="danger" onPress={() => void supabase.auth.signOut()} style={{ marginTop: spacing(4) }} />
      <Text style={styles.version}>Asistan 0.1.0</Text>

      {/* Isletme sheet */}
      <Sheet visible={tenantOpen} title="Isletme Bilgileri" onClose={() => setTenantOpen(false)}>
        <Input label="Isletme adi" value={tName} onChangeText={setTName} />
        <Input label="Telefon" value={tPhone} onChangeText={setTPhone} keyboardType="phone-pad" />
        <Input label="Adres" value={tAddress} onChangeText={setTAddress} multiline />
        <Input label="Varsayilan odeme vadesi (gun)" value={tTerm} onChangeText={setTTerm} keyboardType="number-pad" />
        <Button title="Kaydet" onPress={() => void saveTenant()} loading={tenantBusy} />
      </Sheet>

      {/* BYOK sheet */}
      <Sheet visible={byokOpen} title="API Anahtari Ekle" onClose={() => setByokOpen(false)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <Text style={styles.fieldLabel}>Saglayici</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2), marginBottom: spacing(3) }}>
          {PROVIDERS.map((p) => (
            <Button key={p.value} title={p.label} variant={provider === p.value ? 'secondary' : 'ghost'} small onPress={() => setProvider(p.value)} />
          ))}
        </View>
        <Input label="API anahtari" value={apiKey} onChangeText={setApiKey} placeholder="sk-..." secureTextEntry autoCapitalize="none" />
        {provider === 'local' ? <Input label="Sunucu adresi (baseUrl)" value={baseUrl} onChangeText={setBaseUrl} placeholder="http://192.168.1.10:11434/v1" autoCapitalize="none" /> : null}
        <Input label="Model (opsiyonel)" value={modelName} onChangeText={setModelName} placeholder="Bos birakirsaniz varsayilan kullanilir" autoCapitalize="none" />
        <Button title="Sifrelenmis Olarak Kaydet" onPress={() => void saveByok()} loading={byokBusy} />
      </Sheet>

      {/* Sabit gider duzenleme */}
      <Sheet visible={editPeriod != null} title="Sabit Gider Tutari" onClose={() => setEditPeriod(null)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <Input label={`${month}/${year} tutari (TL)`} value={editAmount} onChangeText={setEditAmount} keyboardType="decimal-pad" />
        <Text style={styles.sub}>Kaydettiginizde donem yeniden taslak (tahmini) durumuna duser; onaylamadan kesin tutar sayilmaz.</Text>
        <View style={{ height: spacing(3) }} />
        <Button title="Kaydet" onPress={() => void savePeriod()} loading={fixedBusy} />
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: spacing(4), paddingTop: spacing(2), paddingBottom: spacing(10) },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing(2) },
  line: { fontSize: 14, fontWeight: '600', color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 18 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: spacing(1.5) },
  toggleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing(1.5) },
  toggleLabel: { fontSize: 14, color: colors.text, flex: 1 },
  byokRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing(1.5), gap: spacing(2) },
  periodRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing(2), gap: spacing(2), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  version: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: spacing(4) },
});
