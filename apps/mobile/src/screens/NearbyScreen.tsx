import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Linking, RefreshControl, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { formatKurusPlain } from '@asistan/core';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Loading } from '../components/ui';
import { listNearby, recordVisit, type NearbyCustomer } from '../lib';
import { ensureLocationPermission, getCurrentCoords, type Coords } from '../lib/location';
import { colors, spacing } from '../theme';

const WORK_MODE_KEY = 'asistan_work_mode_v1';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

function reasonText(c: NearbyCustomer): string {
  const parts: string[] = [];
  if (c.balance_kurus > 0) parts.push(`borcu var (${tl(c.balance_kurus)})`);
  if (!c.last_visit_at) parts.push('hic ziyaret edilmedi');
  else if (Date.now() - new Date(c.last_visit_at).getTime() > 14 * 86400000) parts.push('uzun suredir ziyaret edilmedi');
  return parts.length ? parts.join(', ') : 'yakininda';
}

export function NearbyScreen() {
  const app = useApp();
  const canWrite = app.membership.role !== 'accountant';
  const [workMode, setWorkMode] = useState(false);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [list, setList] = useState<NearbyCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    const pos = await getCurrentCoords();
    if (!pos) {
      setCoords(null);
      setList([]);
      setError('Konum alinamadi. Konum iznini acin ve tekrar deneyin.');
      setRefreshing(false);
      return;
    }
    setCoords(pos);
    try {
      const data = await listNearby(app.tenant.id, pos.lat, pos.lng, 10);
      setList(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yakin musteriler alinamadi.');
    } finally {
      setRefreshing(false);
    }
  }, [app.tenant.id]);

  useEffect(() => {
    AsyncStorage.getItem(WORK_MODE_KEY).then((v) => {
      if (v === '1') {
        setWorkMode(true);
        setLoading(true);
        void refresh().finally(() => setLoading(false));
      }
    });
  }, [refresh]);

  async function toggleWorkMode() {
    if (workMode) {
      setWorkMode(false);
      await AsyncStorage.setItem(WORK_MODE_KEY, '0');
      setList([]);
      setCoords(null);
      setMsg(null);
      setError(null);
      return;
    }
    const ok = await ensureLocationPermission();
    if (!ok) {
      Alert.alert('Konum izni gerekli', 'Is modu yakininizdaki musterileri onermek icin konum izni ister. Konum yalnizca is modu acikken kullanilir.');
      return;
    }
    setWorkMode(true);
    await AsyncStorage.setItem(WORK_MODE_KEY, '1');
    setLoading(true);
    await refresh();
    setLoading(false);
  }

  function markVisited(c: NearbyCustomer) {
    void (async () => {
      if (!coords) {
        setError('Konum yok. Yenile butonuna basin.');
        return;
      }
      setBusyId(c.cari_id);
      setError(null);
      setMsg(null);
      try {
        await recordVisit({
          tenantId: app.tenant.id,
          userId: app.userId,
          customerId: c.cari_id,
          lat: coords.lat,
          lng: coords.lng,
          note: 'Is modu - ugradim',
        });
        setMsg(`${c.name} icin ziyaret kaydedildi.`);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ziyaret kaydedilemedi.');
      } finally {
        setBusyId(null);
      }
    })();
  }

  function navigateTo(c: NearbyCustomer) {
    const dest = c.address?.trim() ? `${c.address.trim()}, ${c.name}` : c.name;
    void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`);
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), gap: spacing(2) }}>
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Is Modu</Text>
              <Text style={styles.sub}>
                {workMode ? 'Acik: Konumunuz yalnizca bu mod acikken kullanilir.' : 'Kapali: Konum hesaplanmaz ve gonderilmez.'}
              </Text>
            </View>
            <Button title={workMode ? 'Kapat' : 'Ac'} variant={workMode ? 'danger' : 'primary'} small onPress={() => void toggleWorkMode()} />
          </View>
          {workMode ? (
            <View style={{ marginTop: spacing(3) }}>
              <Button title="Konumu yenile ve musterileri getir" variant="secondary" small onPress={() => { setRefreshing(true); void refresh(); }} loading={refreshing} />
            </View>
          ) : null}
        </Card>
        {msg ? <Banner kind="success" text={msg} onPress={() => setMsg(null)} /> : null}
        {error ? <Banner kind="danger" text={error} onPress={() => setError(null)} /> : null}
      </View>

      {workMode ? (
        loading ? (
          <Loading text="Konum aliniyor..." />
        ) : (
          <FlatList
            data={list}
            keyExtractor={(c) => c.cari_id}
            contentContainerStyle={{ paddingHorizontal: spacing(4), paddingTop: spacing(2), paddingBottom: spacing(8) }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void refresh(); }} />}
            ListEmptyComponent={
              <EmptyState
                title="Yakinda musteri yok"
                hint="Musteri kartlarina adres noktasi kaydettikce (Cariler > Detay > Konumu Kaydet) burada onerilir."
              />
            }
            renderItem={({ item }) => (
              <Card>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Chip label={`${item.distance_km.toFixed(1)} km`} tone="info" />
                </View>
                <Text style={styles.reason}>{reasonText(item)}</Text>
                <Text style={styles.sub}>{item.address ?? 'Adres yok'}</Text>
                {canWrite ? (
                  <View style={{ flexDirection: 'row', gap: spacing(2), marginTop: spacing(3), flexWrap: 'wrap' }}>
                    <Button title="Ugradim" variant="secondary" small onPress={() => markVisited(item)} loading={busyId === item.cari_id} />
                    <Button title="Yol Tarifi" variant="secondary" small onPress={() => navigateTo(item)} />
                    {item.phone ? <Button title="Ara" variant="ghost" small onPress={() => void Linking.openURL(`tel:${item.phone}`)} /> : null}
                  </View>
                ) : null}
              </Card>
            )}
          />
        )
      ) : (
        <EmptyState title="Is modu kapali" hint="Is modunu acinca yakininizdaki borclu veya ziyareti gecikmis musteriler onerilir." />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2, lineHeight: 18 },
  name: { fontSize: 16, fontWeight: '700', color: colors.text, flex: 1 },
  reason: { fontSize: 13, color: colors.warning, marginTop: spacing(1.5), fontWeight: '600' },
});
