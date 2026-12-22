import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatKurusPlain, toKurus } from '@asistan/core';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, Segmented, Sheet } from '../components/ui';
import {
  createCustomer,
  createJob,
  listCustomers,
  rpcWrite,
  updateCustomerCoords,
  type CustomerBalance,
} from '../lib';
import { getCurrentCoords } from '../lib/location';
import { colors, spacing } from '../theme';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

type Filter = 'all' | 'debtors' | 'suppliers';

export function CustomersScreen() {
  const app = useApp();
  const canWrite = app.membership.role !== 'accountant';
  const [list, setList] = useState<CustomerBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cariType, setCariType] = useState<'customer' | 'supplier' | 'both'>('customer');
  const [address, setAddress] = useState('');
  const [termDays, setTermDays] = useState('0');
  const [saving, setSaving] = useState(false);

  const [selected, setSelected] = useState<CustomerBalance | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectMethod, setCollectMethod] = useState<'cash' | 'bank' | 'pos' | 'other'>('cash');
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await listCustomers(app.tenant.id);
      setList(data);
      setError(null);
      setSelected((prev) => (prev ? data.find((c) => c.cari_id === prev.cari_id) ?? prev : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cariler yuklenemedi.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [app.tenant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.toLocaleLowerCase('tr-TR').trim();
    return list.filter((c) => {
      if (filter === 'debtors' && c.balance_kurus <= 0) return false;
      if (filter === 'suppliers' && c.type === 'customer') return false;
      if (!q) return true;
      return (
        c.name.toLocaleLowerCase('tr-TR').includes(q) ||
        (c.phone ?? '').includes(q)
      );
    });
  }, [list, search, filter]);

  async function submitCustomer() {
    if (name.trim().length < 2) {
      setError('Cari adi gerekli.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createCustomer({
        tenantId: app.tenant.id,
        userId: app.userId,
        name: name.trim(),
        phone: phone.trim() || undefined,
        type: cariType,
        address: address.trim() || undefined,
        paymentTermDays: Math.max(0, parseInt(termDays, 10) || 0),
      });
      setAddOpen(false);
      setName('');
      setPhone('');
      setCariType('customer');
      setAddress('');
      setTermDays('0');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Musteri eklenemedi.');
    } finally {
      setSaving(false);
    }
  }

  async function submitCollection() {
    if (!selected) return;
    const amount = toKurus(parseFloat(collectAmount.replace(',', '.')) || 0);
    if (amount <= 0) {
      setDetailErr('Gecerli bir tutar girin.');
      return;
    }
    setDetailBusy(true);
    setDetailErr(null);
    setDetailMsg(null);
    try {
      await rpcWrite(
        'record_collection',
        {
          p_tenant_id: app.tenant.id,
          p_customer_id: selected.cari_id,
          p_amount_kurus: amount,
          p_method: collectMethod,
          p_description: 'Tahsilat (mobil)',
          p_occurred_at: new Date().toISOString(),
          p_job_id: null,
          p_source: 'manual',
        },
        `Tahsilat: ${selected.name} ${tl(amount)}`,
      );
      setCollectAmount('');
      setDetailMsg(`Tahsilat kaydedildi: ${tl(amount)}.`);
      await load();
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Tahsilat kaydedilemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function startJob() {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      const jobId = await createJob({
        tenantId: app.tenant.id,
        userId: app.userId,
        customerId: selected.cari_id,
        title: `${selected.name} isi`,
        laborKurus: 0,
      });
      setDetailMsg(`Yeni is acildi (${jobId.slice(0, 8)}...). "Isler" sekmesinden duzenleyebilirsiniz.`);
      setSelected(null);
      Alert.alert('Is acildi', 'Isi "Isler" sekmesinden tamamlayabilirsiniz.');
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Is acilamadi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function saveLocation() {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      const coords = await getCurrentCoords();
      if (!coords) {
        setDetailErr('Konum alinamadi. Konum iznini kontrol edin ve tekrar deneyin.');
        return;
      }
      await updateCustomerCoords(selected.cari_id, coords.lat, coords.lng);
      setDetailMsg('Musterinin konumu kaydedildi. Is modunda yakin onerilerde gorunecek.');
      await load();
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Konum kaydedilemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  if (loading) return <Loading text="Cariler yukleniyor..." />;

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.top}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Musteri ara (ad veya telefon)"
          placeholderTextColor="#94A3B8"
          style={styles.search}
        />
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Tumu' },
            { value: 'debtors', label: 'Borclular' },
            { value: 'suppliers', label: 'Tedarikciler' },
          ]}
        />
        {canWrite ? (
          <Button title="+ Yeni Musteri" variant="secondary" onPress={() => { setError(null); setAddOpen(true); }} small style={{ marginTop: spacing(2) }} />
        ) : null}
        {error ? <Banner kind="danger" text={error} /> : null}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.cari_id}
        contentContainerStyle={{ paddingHorizontal: spacing(4), paddingBottom: spacing(8) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        ListEmptyComponent={<EmptyState title="Cari bulunamadi" hint="Yeni musteri ekleyin veya aramayi degistirin." />}
        renderItem={({ item }) => (
          <Card>
            <View style={styles.rowTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.sub}>{item.phone ?? 'Telefon yok'}{item.type !== 'customer' ? ' · Tedarikci' : ''}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.balance, { color: item.balance_kurus > 0 ? colors.expense : item.balance_kurus < 0 ? colors.warning : colors.muted }]}>
                  {item.balance_kurus === 0 ? '0 TL' : tl(Math.abs(item.balance_kurus))}
                </Text>
                <Text style={styles.sub}>{item.balance_kurus > 0 ? 'borclu' : item.balance_kurus < 0 ? 'alacagi var' : 'hesap kapali'}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(3) }}>
              <Button title="Detay" variant="secondary" small onPress={() => { setSelected(item); setDetailMsg(null); setDetailErr(null); setCollectAmount(''); }} />
              {item.phone ? (
                <Button title="Ara" variant="ghost" small onPress={() => void Linking.openURL(`tel:${item.phone}`)} />
              ) : null}
            </View>
          </Card>
        )}
      />

      {/* Yeni musteri */}
      <Sheet visible={addOpen} title="Yeni Musteri" onClose={() => setAddOpen(false)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <Input label="Ad Soyad / Unvan" value={name} onChangeText={setName} placeholder="Ornek: Ahmet Yilmaz" />
        <Input label="Telefon" value={phone} onChangeText={setPhone} placeholder="0532 123 45 67" keyboardType="phone-pad" />
        <Text style={styles.fieldLabel}>Cari tipi</Text>
        <View style={{ flexDirection: 'row', gap: spacing(2), marginBottom: spacing(3) }}>
          {(['customer', 'supplier', 'both'] as const).map((t) => (
            <Button
              key={t}
              title={t === 'customer' ? 'Musteri' : t === 'supplier' ? 'Tedarikci' : 'Ikisi de'}
              variant={cariType === t ? 'secondary' : 'ghost'}
              small
              onPress={() => setCariType(t)}
            />
          ))}
        </View>
        <Input label="Adres (opsiyonel)" value={address} onChangeText={setAddress} placeholder="Mahalle, cadde, no" multiline />
        <Input label="Odeme vadesi (gun)" value={termDays} onChangeText={setTermDays} keyboardType="number-pad" placeholder="0" />
        <Button title="Musteriyi kaydet" onPress={() => void submitCustomer()} loading={saving} />
      </Sheet>

      {/* Cari detay */}
      <Sheet visible={selected != null} title={selected?.name ?? ''} onClose={() => setSelected(null)}>
        {selected ? (
          <>
            <Card>
              <Text style={styles.fieldLabel}>Bakiye</Text>
              <Text style={[styles.balanceLarge, { color: selected.balance_kurus > 0 ? colors.expense : selected.balance_kurus < 0 ? colors.warning : colors.text }]}>
                {selected.balance_kurus === 0
                  ? '0 TL'
                  : selected.balance_kurus > 0
                    ? `${tl(selected.balance_kurus)} borclu`
                    : `${tl(Math.abs(selected.balance_kurus))} alacakli`}
              </Text>
              {selected.phone ? <Text style={styles.sub}>{selected.phone}</Text> : null}
              {selected.address ? <Text style={styles.sub}>{selected.address}</Text> : null}
            </Card>

            {detailMsg ? <Banner kind="success" text={detailMsg} /> : null}
            {detailErr ? <Banner kind="danger" text={detailErr} /> : null}

            {canWrite ? (
              <>
                <Card>
                  <Text style={styles.cardTitle}>Tahsilat al</Text>
                  <Input
                    label="Tutar (TL)"
                    value={collectAmount}
                    onChangeText={setCollectAmount}
                    keyboardType="decimal-pad"
                    placeholder="Ornek: 250"
                  />
                  <Text style={styles.fieldLabel}>Odeme yontemi</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2), marginBottom: spacing(3) }}>
                    {(['cash', 'bank', 'pos', 'other'] as const).map((m) => (
                      <Button
                        key={m}
                        title={m === 'cash' ? 'Nakit' : m === 'bank' ? 'Havale' : m === 'pos' ? 'Kart' : 'Diger'}
                        variant={collectMethod === m ? 'secondary' : 'ghost'}
                        small
                        onPress={() => setCollectMethod(m)}
                      />
                    ))}
                  </View>
                  <Button title="Tahsilati kaydet" onPress={() => void submitCollection()} loading={detailBusy} />
                </Card>
                <View style={{ flexDirection: 'row', gap: spacing(2), marginBottom: spacing(3) }}>
                  <Button title="Is Ac" variant="secondary" small style={{ flex: 1 }} onPress={() => void startJob()} disabled={detailBusy} />
                  <Button title="Konumu Kaydet" variant="secondary" small style={{ flex: 1 }} onPress={() => void saveLocation()} disabled={detailBusy} />
                </View>
              </>
            ) : (
              <Banner kind="info" text="Muhasebeci rolu salt okunurdur; kayit ekleyemez." />
            )}
            {selected.phone ? (
              <Button title="Telefonla ara" variant="ghost" onPress={() => void Linking.openURL(`tel:${selected.phone}`)} />
            ) : null}
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: spacing(4), paddingTop: spacing(2), gap: spacing(2), paddingBottom: spacing(2) },
  search: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: spacing(3),
    fontSize: 15,
    color: colors.text,
    backgroundColor: '#FFFFFF',
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing(2) },
  name: { fontSize: 16, fontWeight: '700', color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  balance: { fontSize: 15, fontWeight: '800' },
  balanceLarge: { fontSize: 22, fontWeight: '800', marginTop: 2 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: spacing(1.5) },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing(2) },
});
