import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { formatKurusPlain, toKurus } from '@asistan/core';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, Segmented, Sheet } from '../components/ui';
import {
  addJobItem,
  completeJobWithSale,
  createJob,
  listCustomers,
  listJobItems,
  listJobs,
  listProducts,
  removeJobItem,
  rpcWrite,
  updateJobLabor,
  updateJobStatus,
  type CustomerBalance,
  type Job,
  type JobItem,
  type PaymentMethod,
  type Product,
} from '../lib';
import { colors, spacing } from '../theme';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

const STATUS_LABEL: Record<Job['status'], string> = {
  open: 'Acik',
  in_progress: 'Devam ediyor',
  done: 'Tamamlandi',
  cancelled: 'Iptal',
};

const STATUS_TONE: Record<Job['status'], 'info' | 'warning' | 'success' | 'danger'> = {
  open: 'info',
  in_progress: 'warning',
  done: 'success',
  cancelled: 'danger',
};

type Filter = 'active' | 'done' | 'all';

export function JobsScreen() {
  const app = useApp();
  const canWrite = app.membership.role !== 'accountant';
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('active');

  const [customers, setCustomers] = useState<CustomerBalance[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [labor, setLabor] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [selected, setSelected] = useState<Job | null>(null);
  const [items, setItems] = useState<JobItem[]>([]);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  const [itemProductId, setItemProductId] = useState<string | null>(null);
  const [itemQty, setItemQty] = useState('1');
  const [itemPrice, setItemPrice] = useState('');
  const [laborEdit, setLaborEdit] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [partialAmount, setPartialAmount] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await listJobs();
      setJobs(data);
      setError(null);
      setSelected((prev) => (prev ? data.find((j) => j.id === prev.id) ?? prev : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Isler yuklenemedi.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadCatalogs = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([listCustomers(app.tenant.id), listProducts(app.tenant.id)]);
      setCustomers(c);
      setProducts(p);
    } catch {
      /* yoksay */
    }
  }, [app.tenant.id]);

  useEffect(() => {
    void load();
    void loadCatalogs();
  }, [load, loadCatalogs]);

  const loadItems = useCallback(async (jobId: string) => {
    try {
      setItems(await listJobItems(jobId));
    } catch {
      setItems([]);
    }
  }, []);

  const openJob = useCallback(
    (job: Job) => {
      setSelected(job);
      setDetailMsg(null);
      setDetailErr(null);
      setLaborEdit(formatKurusPlain(job.labor_kurus).replace(/\./g, '').replace(',', '.'));
      setItemProductId(null);
      setItemQty('1');
      setItemPrice('');
      setPartialAmount('');
      void loadItems(job.id);
    },
    [loadItems],
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return jobs;
    if (filter === 'done') return jobs.filter((j) => j.status === 'done');
    return jobs.filter((j) => j.status === 'open' || j.status === 'in_progress');
  }, [jobs, filter]);

  async function submitJob() {
    if (title.trim().length < 2) {
      setError('Is basligi gerekli.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createJob({
        tenantId: app.tenant.id,
        userId: app.userId,
        customerId,
        title: title.trim(),
        description: description.trim() || undefined,
        laborKurus: toKurus(parseFloat(labor.replace(',', '.')) || 0),
      });
      setAddOpen(false);
      setTitle('');
      setDescription('');
      setLabor('');
      setCustomerId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Is acilamadi.');
    } finally {
      setSaving(false);
    }
  }

  async function addItemToJob() {
    if (!selected) return;
    const prod = products.find((p) => p.id === itemProductId);
    const qty = parseFloat(itemQty.replace(',', '.')) || 0;
    const priceTl = itemPrice.trim() ? parseFloat(itemPrice.replace(',', '.')) : prod?.sale_price_kurus != null ? prod.sale_price_kurus / 100 : 0;
    if (qty <= 0) {
      setDetailErr('Miktar sifirdan buyuk olmali.');
      return;
    }
    if (!prod) {
      setDetailErr('Once bir urun veya hizmet secin.');
      return;
    }
    setDetailBusy(true);
    setDetailErr(null);
    try {
      await addJobItem({
        tenantId: app.tenant.id,
        userId: app.userId,
        jobId: selected.id,
        kind: prod.kind,
        productServiceId: prod.id,
        description: prod.name,
        qty,
        unitPriceKurus: toKurus(priceTl || 0),
      });
      setItemProductId(null);
      setItemQty('1');
      setItemPrice('');
      await Promise.all([loadItems(selected.id), load()]);
      setDetailMsg('Kalem eklendi.');
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Kalem eklenemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function removeItem(itemId: string) {
    if (!selected) return;
    setDetailBusy(true);
    try {
      await removeJobItem(itemId);
      await Promise.all([loadItems(selected.id), load()]);
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Kalem silinemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function saveLabor() {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      await updateJobLabor(selected.id, toKurus(parseFloat(laborEdit.replace(',', '.')) || 0));
      await load();
      setDetailMsg('Iscilik tutari guncellendi.');
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Iscilik guncellenemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function takePayment() {
    if (!selected) return;
    const amount = toKurus(parseFloat(partialAmount.replace(',', '.')) || 0);
    if (amount <= 0) {
      setDetailErr('Tahsilat tutari girin.');
      return;
    }
    setDetailBusy(true);
    setDetailErr(null);
    try {
      let customerIdForCollection = selected.customer_supplier_id;
      if (!customerIdForCollection) {
        setDetailErr('Tahsilat icin ise musteri bagli olmali.');
        return;
      }
      await rpcWrite(
        'record_collection',
        {
          p_tenant_id: app.tenant.id,
          p_customer_id: customerIdForCollection,
          p_amount_kurus: amount,
          p_method: payMethod,
          p_description: `Is tahsilati: ${selected.title}`,
          p_occurred_at: new Date().toISOString(),
          p_job_id: selected.id,
          p_source: 'manual',
        },
        `Is tahsilati: ${selected.title} ${tl(amount)}`,
      );
      setPartialAmount('');
      await load();
      setDetailMsg(`Tahsilat kaydedildi: ${tl(amount)}.`);
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Tahsilat kaydedilemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function finishWithSale() {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      const txId = await completeJobWithSale(selected, payMethod, app.userId);
      setDetailMsg(`Is tamamlandi ve satis kaydedildi (fis: ${txId.slice(0, 8)}...). Stok guncellendi.`);
      await load();
      setSelected(null);
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Is tamamlanamadi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function changeStatus(status: Job['status']) {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      await updateJobStatus(selected.id, status);
      await load();
      setDetailMsg(`Durum guncellendi: ${STATUS_LABEL[status]}.`);
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Durum guncellenemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  if (loading) return <Loading text="Isler yukleniyor..." />;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), gap: spacing(2), paddingBottom: spacing(2) }}>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: 'Aktif' },
            { value: 'done', label: 'Tamamlanan' },
            { value: 'all', label: 'Tumu' },
          ]}
        />
        {canWrite ? (
          <Button title="+ Yeni Is" variant="secondary" small onPress={() => { setError(null); setAddOpen(true); }} />
        ) : null}
        {error ? <Banner kind="danger" text={error} /> : null}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(j) => j.id}
        contentContainerStyle={{ paddingHorizontal: spacing(4), paddingBottom: spacing(8) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        ListEmptyComponent={<EmptyState title="Is kaydi yok" hint="Musteri icin yeni is acin; yaptiginiz is ve aldigi parayi takip edin." />}
        renderItem={({ item }) => (
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) }}>
              <Text style={styles.title} numberOfLines={1}>
                {item.title}
              </Text>
              <Chip label={STATUS_LABEL[item.status]} tone={STATUS_TONE[item.status]} />
            </View>
            <Text style={styles.sub}>
              {item.customer_name ?? 'Musteri yok'} · Toplam {tl(item.total_kurus)} · Alinan {tl(item.paid_kurus)}
            </Text>
            <View style={{ marginTop: spacing(3) }}>
              <Button title="Detay" variant="secondary" small onPress={() => openJob(item)} />
            </View>
          </Card>
        )}
      />

      {/* Yeni is */}
      <Sheet visible={addOpen} title="Yeni Is" onClose={() => setAddOpen(false)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <Input label="Is basligi" value={title} onChangeText={setTitle} placeholder="Ornek: Yag degisimi" />
        <Input label="Aciklama (opsiyonel)" value={description} onChangeText={setDescription} placeholder="Arac, sikayet, not..." multiline />
        <Input label="Iscilik tutari (TL)" value={labor} onChangeText={setLabor} keyboardType="decimal-pad" placeholder="Ornek: 800" />
        <Text style={styles.fieldLabel}>Musteri</Text>
        <View style={styles.chipWrap}>
          <Button title="Musteri yok" variant={customerId === null ? 'secondary' : 'ghost'} small onPress={() => setCustomerId(null)} />
          {customers.slice(0, 30).map((c) => (
            <Button
              key={c.cari_id}
              title={c.name}
              variant={customerId === c.cari_id ? 'secondary' : 'ghost'}
              small
              onPress={() => setCustomerId(c.cari_id)}
            />
          ))}
        </View>
        <View style={{ height: spacing(3) }} />
        <Button title="Isi ac" onPress={() => void submitJob()} loading={saving} />
      </Sheet>

      {/* Is detay */}
      <Sheet visible={selected != null} title={selected?.title ?? ''} onClose={() => setSelected(null)}>
        {selected ? (
          <>
            <Card>
              <Text style={styles.sub}>{selected.customer_name ?? 'Musteri yok'}</Text>
              <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(2) }}>
                <Chip label={STATUS_LABEL[selected.status]} tone={STATUS_TONE[selected.status]} />
                <Chip label={`Toplam ${tl(selected.total_kurus)}`} tone="info" />
                <Chip label={`Alinan ${tl(selected.paid_kurus)}`} tone="success" />
              </View>
              {selected.description ? <Text style={[styles.sub, { marginTop: spacing(2) }]}>{selected.description}</Text> : null}
            </Card>

            {detailMsg ? <Banner kind="success" text={detailMsg} /> : null}
            {detailErr ? <Banner kind="danger" text={detailErr} /> : null}

            {canWrite ? (
              <>
                <Card>
                  <Text style={styles.cardTitle}>Parca / hizmet ekle</Text>
                  <Text style={styles.fieldLabel}>Urun veya hizmet</Text>
                  <View style={styles.chipWrap}>
                    {products.map((p) => (
                      <Button
                        key={p.id}
                        title={`${p.name}${p.kind === 'product' ? ` (stok: ${p.stock_qty})` : ' (hizmet)'}`}
                        variant={itemProductId === p.id ? 'secondary' : 'ghost'}
                        small
                        onPress={() => {
                          setItemProductId(p.id);
                          setItemPrice(formatKurusPlain(p.sale_price_kurus).replace(/\./g, '').replace(',', '.'));
                        }}
                      />
                    ))}
                  </View>
                  <View style={{ height: spacing(3) }} />
                  <View style={{ flexDirection: 'row', gap: spacing(2) }}>
                    <Input label="Adet" value={itemQty} onChangeText={setItemQty} keyboardType="decimal-pad" style={{ width: 90 }} />
                    <Input label="Birim fiyat (TL)" value={itemPrice} onChangeText={setItemPrice} keyboardType="decimal-pad" style={{ flex: 1 }} />
                  </View>
                  <Button title="Kalemi ekle" variant="secondary" onPress={() => void addItemToJob()} loading={detailBusy} />
                </Card>

                <Card>
                  <Text style={styles.cardTitle}>Kalemler</Text>
                  {items.length === 0 ? (
                    <Text style={styles.sub}>Henuz kalem yok.</Text>
                  ) : (
                    items.map((it) => (
                      <View key={it.id} style={styles.itemRow}>
                        <Text style={styles.itemText}>
                          {it.qty} x {it.description} · {tl(Math.round(it.qty * it.unit_price_kurus))}
                        </Text>
                        <Button title="Sil" variant="ghost" small onPress={() => void removeItem(it.id)} disabled={detailBusy} />
                      </View>
                    ))
                  )}
                  <View style={{ height: spacing(2) }} />
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing(2) }}>
                    <Input label="Iscilik (TL)" value={laborEdit} onChangeText={setLaborEdit} keyboardType="decimal-pad" style={{ flex: 1 }} />
                    <Button title="Kaydet" variant="secondary" small onPress={() => void saveLabor()} disabled={detailBusy} />
                  </View>
                </Card>

                <Card>
                  <Text style={styles.cardTitle}>Tahsilat / Tamamlama</Text>
                  <Text style={styles.fieldLabel}>Odeme yontemi</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2), marginBottom: spacing(3) }}>
                    {(['cash', 'bank', 'pos', 'credit'] as const).map((m) => (
                      <Button
                        key={m}
                        title={m === 'cash' ? 'Nakit' : m === 'bank' ? 'Havale' : m === 'pos' ? 'Kart' : 'Veresiye'}
                        variant={payMethod === m ? 'secondary' : 'ghost'}
                        small
                        onPress={() => setPayMethod(m)}
                      />
                    ))}
                  </View>
                  <Input label="Ara tahsilat tutari (TL)" value={partialAmount} onChangeText={setPartialAmount} keyboardType="decimal-pad" placeholder="Kismi odeme aldiysaniz" />
                  <Button title="Ara tahsilati kaydet" variant="secondary" onPress={() => void takePayment()} disabled={detailBusy} />
                  <View style={{ height: spacing(2) }} />
                  <Button
                    title={payMethod === 'credit' ? "Veresiye olarak sat ve tamamla" : "Satis yap ve isi tamamla"}
                    onPress={() => void finishWithSale()}
                    loading={detailBusy}
                  />
                  <Text style={[styles.sub, { marginTop: spacing(2) }]}>
                    Tamamlama: iscilik + kalemler satis kaydi olur, parca stoktan duser, kalan tutar cariye islenir.
                  </Text>
                </Card>

                <View style={{ flexDirection: 'row', gap: spacing(2), marginBottom: spacing(3) }}>
                  {selected.status === 'open' ? (
                    <Button title="Basla" variant="secondary" small style={{ flex: 1 }} onPress={() => void changeStatus('in_progress')} disabled={detailBusy} />
                  ) : null}
                  {selected.status !== 'cancelled' && selected.status !== 'done' ? (
                    <Button title="Iptal Et" variant="ghost" small style={{ flex: 1 }} onPress={() => void changeStatus('cancelled')} disabled={detailBusy} />
                  ) : null}
                  {selected.status === 'cancelled' ? (
                    <Button title="Yeniden Ac" variant="secondary" small style={{ flex: 1 }} onPress={() => void changeStatus('open')} disabled={detailBusy} />
                  ) : null}
                </View>
              </>
            ) : (
              <Banner kind="info" text="Muhasebeci rolu salt okunurdur." />
            )}
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 18 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: spacing(1.5) },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2) },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing(2) },
  itemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing(2), paddingVertical: spacing(1) },
  itemText: { fontSize: 13, color: colors.text, flex: 1 },
});
