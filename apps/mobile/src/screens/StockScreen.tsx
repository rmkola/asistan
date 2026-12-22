import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatKurusPlain, toKurus } from '@asistan/core';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, Segmented, Sheet } from '../components/ui';
import { createProduct, listProducts, rpcWrite, updateProductPrices, type Product } from '../lib';
import { colors, spacing } from '../theme';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

type Filter = 'all' | 'low' | 'products' | 'services';

export function StockScreen() {
  const app = useApp();
  const canManage = app.membership.role === 'owner' || app.membership.role === 'manager';
  const [list, setList] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const [addOpen, setAddOpen] = useState(false);
  const [kind, setKind] = useState<'product' | 'service'>('product');
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('adet');
  const [cost, setCost] = useState('');
  const [price, setPrice] = useState('');
  const [minStock, setMinStock] = useState('');
  const [trackStock, setTrackStock] = useState(true);
  const [saving, setSaving] = useState(false);

  const [selected, setSelected] = useState<Product | null>(null);
  const [newQty, setNewQty] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCost, setNewCost] = useState('');
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await listProducts(app.tenant.id);
      setList(data);
      setError(null);
      setSelected((prev) => (prev ? data.find((p) => p.id === prev.id) ?? prev : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Urunler yuklenemedi.');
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
    return list.filter((p) => {
      if (filter === 'low' && !(p.kind === 'product' && p.track_stock && p.min_stock_qty > 0 && p.stock_qty <= p.min_stock_qty)) return false;
      if (filter === 'products' && p.kind !== 'product') return false;
      if (filter === 'services' && p.kind !== 'service') return false;
      if (!q) return true;
      return p.name.toLocaleLowerCase('tr-TR').includes(q);
    });
  }, [list, search, filter]);

  async function submitProduct() {
    if (name.trim().length < 2) {
      setError('Urun/hizmet adi gerekli.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createProduct({
        tenantId: app.tenant.id,
        userId: app.userId,
        kind,
        name: name.trim(),
        unit,
        costPriceKurus: toKurus(parseFloat(cost.replace(',', '.')) || 0),
        salePriceKurus: toKurus(parseFloat(price.replace(',', '.')) || 0),
        trackStock: kind === 'product' ? trackStock : false,
        minStockQty: parseFloat(minStock.replace(',', '.')) || 0,
      });
      setAddOpen(false);
      setName('');
      setCost('');
      setPrice('');
      setMinStock('');
      setTrackStock(true);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Urun eklenemedi.');
    } finally {
      setSaving(false);
    }
  }

  function openProduct(p: Product) {
    setSelected(p);
    setNewQty(String(p.stock_qty));
    setNewPrice(formatKurusPlain(p.sale_price_kurus).replace(/\./g, '').replace(',', '.'));
    setNewCost(formatKurusPlain(p.cost_price_kurus).replace(/\./g, '').replace(',', '.'));
    setDetailMsg(null);
    setDetailErr(null);
  }

  async function adjustStock() {
    if (!selected) return;
    const qty = parseFloat(newQty.replace(',', '.'));
    if (!Number.isFinite(qty) || qty < 0) {
      setDetailErr('Gecerli bir stok miktari girin.');
      return;
    }
    setDetailBusy(true);
    setDetailErr(null);
    try {
      await rpcWrite(
        'adjust_stock',
        { p_tenant_id: app.tenant.id, p_product_id: selected.id, p_new_qty: qty, p_note: 'Stok sayim/duzeltme (mobil)' },
        `Stok duzeltme: ${selected.name} -> ${qty}`,
      );
      await load();
      setDetailMsg(`Stok guncellendi: ${qty} ${selected.unit}.`);
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Stok guncellenemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  async function savePrices() {
    if (!selected) return;
    setDetailBusy(true);
    setDetailErr(null);
    try {
      await updateProductPrices(selected.id, {
        salePriceKurus: toKurus(parseFloat(newPrice.replace(',', '.')) || 0),
        costPriceKurus: toKurus(parseFloat(newCost.replace(',', '.')) || 0),
      });
      await load();
      setDetailMsg('Fiyatlar guncellendi.');
    } catch (err) {
      setDetailErr(err instanceof Error ? err.message : 'Fiyatlar guncellenemedi.');
    } finally {
      setDetailBusy(false);
    }
  }

  if (loading) return <Loading text="Stok yukleniyor..." />;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), gap: spacing(2), paddingBottom: spacing(2) }}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Urun veya hizmet ara"
          placeholderTextColor="#94A3B8"
          style={styles.search}
        />
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Tumu' },
            { value: 'low', label: 'Dusuk Stok' },
            { value: 'products', label: 'Urun' },
            { value: 'services', label: 'Hizmet' },
          ]}
        />
        {canManage ? (
          <Button title="+ Yeni Urun / Hizmet" variant="secondary" small onPress={() => { setError(null); setAddOpen(true); }} />
        ) : null}
        {error ? <Banner kind="danger" text={error} /> : null}
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: spacing(4), paddingBottom: spacing(8) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        ListEmptyComponent={<EmptyState title="Kayit yok" hint="Urun veya hizmet ekleyin; satista stok otomatik dussun." />}
        renderItem={({ item }) => {
          const low = item.kind === 'product' && item.track_stock && item.min_stock_qty > 0 && item.stock_qty <= item.min_stock_qty;
          return (
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) }}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <Chip label={item.kind === 'service' ? 'Hizmet' : low ? 'Dusuk stok' : 'Urun'} tone={item.kind === 'service' ? 'neutral' : low ? 'danger' : 'success'} />
              </View>
              <Text style={styles.sub}>
                {item.kind === 'product' && item.track_stock ? `Stok: ${item.stock_qty} ${item.unit}` : 'Stok takibi yok'} · Satis: {tl(item.sale_price_kurus)}
              </Text>
              {app.membership.role !== 'staff' ? (
                <Text style={styles.sub}>
                  Maliyet: {tl(Math.round(item.avg_cost_kurus))} {item.kind === 'product' ? '(ortalama)' : '(iscilik)'}
                </Text>
              ) : null}
              <View style={{ marginTop: spacing(3) }}>
                <Button title="Duzenle" variant="secondary" small onPress={() => openProduct(item)} />
              </View>
            </Card>
          );
        }}
      />

      {/* Yeni urun */}
      <Sheet visible={addOpen} title="Yeni Urun / Hizmet" onClose={() => setAddOpen(false)}>
        {error ? <Banner kind="danger" text={error} /> : null}
        <View style={{ flexDirection: 'row', gap: spacing(2), marginBottom: spacing(3) }}>
          <Button title="Urun" variant={kind === 'product' ? 'secondary' : 'ghost'} small style={{ flex: 1 }} onPress={() => setKind('product')} />
          <Button title="Hizmet / Iscilik" variant={kind === 'service' ? 'secondary' : 'ghost'} small style={{ flex: 1 }} onPress={() => setKind('service')} />
        </View>
        <Input label="Ad" value={name} onChangeText={setName} placeholder={kind === 'product' ? 'Ornek: Yag Filtresi' : 'Ornek: Yag Degisimi Isciligi'} />
        {kind === 'product' ? <Input label="Birim" value={unit} onChangeText={setUnit} placeholder="adet, litre, takim..." /> : null}
        <Input
          label={kind === 'product' ? 'Alis fiyati / birim maliyet (TL)' : 'Iscilik maliyeti (TL)'}
          value={cost}
          onChangeText={setCost}
          keyboardType="decimal-pad"
          placeholder="Ornek: 150"
        />
        <Input label="Satis fiyati (TL)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" placeholder="Ornek: 250" />
        {kind === 'product' ? (
          <>
            <Input label="Min. stok (uyari icin)" value={minStock} onChangeText={setMinStock} keyboardType="number-pad" placeholder="Ornek: 5" />
            <View style={{ flexDirection: 'row', gap: spacing(2), marginBottom: spacing(3) }}>
              <Button title={trackStock ? 'Stok takibi: ACIK' : 'Stok takibi: KAPALI'} variant={trackStock ? 'secondary' : 'ghost'} small onPress={() => setTrackStock(!trackStock)} />
            </View>
          </>
        ) : null}
        <Button title="Kaydet" onPress={() => void submitProduct()} loading={saving} />
      </Sheet>

      {/* Urun detay */}
      <Sheet visible={selected != null} title={selected?.name ?? ''} onClose={() => setSelected(null)}>
        {selected ? (
          <>
            <Card>
              <Text style={styles.sub}>
                {selected.kind === 'product' && selected.track_stock ? `Guncel stok: ${selected.stock_qty} ${selected.unit}` : 'Stok takibi yok'}
              </Text>
              <Text style={styles.sub}>Satis: {tl(selected.sale_price_kurus)}</Text>
              {app.membership.role !== 'staff' ? (
                <Text style={styles.sub}>
                  Ortalama maliyet: {tl(Math.round(selected.avg_cost_kurus))} · Son alis/isicilik maliyeti: {tl(Math.round(selected.cost_price_kurus))}
                </Text>
              ) : null}
            </Card>
            {detailMsg ? <Banner kind="success" text={detailMsg} /> : null}
            {detailErr ? <Banner kind="danger" text={detailErr} /> : null}
            {canManage ? (
              <>
                {selected.kind === 'product' && selected.track_stock ? (
                  <Card>
                    <Text style={styles.cardTitle}>Stok sayim / duzeltme</Text>
                    <Input label="Yeni stok miktari" value={newQty} onChangeText={setNewQty} keyboardType="decimal-pad" />
                    <Button title="Stogu guncelle" variant="secondary" onPress={() => void adjustStock()} loading={detailBusy} />
                    <Text style={[styles.sub, { marginTop: spacing(2) }]}>
                      Fark stok hareketi olarak islenir; ortalama maliyet degismez. Alis icin Asistan'a "10 tane urun aldim" deyin.
                    </Text>
                  </Card>
                ) : null}
                <Card>
                  <Text style={styles.cardTitle}>Fiyatlar</Text>
                  <Input label="Satis fiyati (TL)" value={newPrice} onChangeText={setNewPrice} keyboardType="decimal-pad" />
                  <Input label={selected.kind === 'product' ? 'Alis fiyati (TL)' : 'Iscilik maliyeti (TL)'} value={newCost} onChangeText={setNewCost} keyboardType="decimal-pad" />
                  <Button title="Fiyatlari guncelle" variant="secondary" onPress={() => void savePrices()} loading={detailBusy} />
                </Card>
              </>
            ) : (
              <Banner kind="info" text="Urun ekleme ve fiyat guncelleme icin isletme sahibi veya yonetici yetkisi gerekir." />
            )}
          </>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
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
  name: { fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 18 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing(2) },
});
