import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { formatKurusPlain } from '@asistan/core';
import { useApp } from '../context';
import { Banner, Button, Card, Chip, EmptyState, Loading } from '../components/ui';
import { cancelTransaction, listCustomers, listTransactions, type CustomerBalance, type TransactionRow } from '../lib';
import { colors, spacing } from '../theme';

function tl(kurus: number): string {
  return `${formatKurusPlain(kurus)} TL`;
}

const TYPE_LABEL: Record<TransactionRow['type'], string> = {
  sale: 'Satis',
  collection: 'Tahsilat',
  payment: 'Tedarikci Odemesi',
  expense: 'Gider',
  purchase: 'Alis',
};

const METHOD_LABEL: Record<string, string> = {
  cash: 'Nakit',
  bank: 'Havale',
  pos: 'Kart',
  credit: 'Veresiye',
  other: 'Diger',
};

function isIncome(t: TransactionRow): boolean {
  const sign = t.is_reversal ? -1 : 1;
  const base = t.type === 'sale' || t.type === 'collection' ? 1 : -1;
  return sign * base > 0;
}

function timeLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(0, 16);
  }
}

export function HistoryScreen() {
  const app = useApp();
  const role = app.membership.role;
  const [list, setList] = useState<TransactionRow[]>([]);
  const [customers, setCustomers] = useState<CustomerBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [txs, caris] = await Promise.all([
        listTransactions(app.tenant.id, 100),
        listCustomers(app.tenant.id).catch(() => []),
      ]);
      setList(txs);
      setCustomers(caris);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Islemler yuklenemedi.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [app.tenant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of customers) m.set(c.cari_id, c.name);
    return m;
  }, [customers]);

  const canCancel = useCallback(
    (t: TransactionRow): boolean => {
      if (t.is_cancelled || t.is_reversal) return false;
      if (role === 'owner' || role === 'manager') return true;
      if (role === 'staff') return t.created_by === app.userId && app.membership.can_cancel_own;
      return false;
    },
    [role, app.userId, app.membership.can_cancel_own],
  );

  function confirmCancel(t: TransactionRow) {
    Alert.alert(
      'Islemi iptal et',
      `${TYPE_LABEL[t.type]} - ${tl(t.amount_kurus)}\n${t.description ?? ''}\n\nIptal edilirse ters kayit olusur; satista stok geri eklenir. Emin misiniz?`,
      [
        { text: 'Vazgec', style: 'cancel' },
        {
          text: 'Iptal Et',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(t.id);
              setError(null);
              setMsg(null);
              try {
                await cancelTransaction(t.id);
                setMsg('Islem iptal edildi (ters kayit olusturuldu).');
                await load();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Islem iptal edilemedi.');
              } finally {
                setBusyId(null);
              }
            })();
          },
        },
      ],
    );
  }

  if (loading) return <Loading text="Islemler yukleniyor..." />;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing(4), paddingTop: spacing(2) }}>
        {role === 'staff' ? (
          <Banner kind="info" text="Bu ekranda yalnizca sizin girdiginiz islemleri gorursunuz." />
        ) : null}
        {msg ? <Banner kind="success" text={msg} onPress={() => setMsg(null)} /> : null}
        {error ? <Banner kind="danger" text={error} onPress={() => setError(null)} /> : null}
      </View>
      <FlatList
        data={list}
        keyExtractor={(t) => t.id}
        contentContainerStyle={{ paddingHorizontal: spacing(4), paddingBottom: spacing(8) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        ListEmptyComponent={<EmptyState title="Henuz islem yok" hint="Asistan sekmesinden sesli veya yazarak ilk kaydinizi olusturun." />}
        renderItem={({ item }) => {
          const income = isIncome(item);
          return (
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing(2) }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing(2), flex: 1, flexWrap: 'wrap' }}>
                  <Text style={styles.type}>{TYPE_LABEL[item.type]}</Text>
                  {item.is_cancelled ? <Chip label="Iptal edildi" tone="danger" /> : null}
                  {item.is_reversal ? <Chip label="Ters kayit" tone="warning" /> : null}
                </View>
                <Text style={[styles.amount, { color: income ? colors.income : colors.expense }]}>
                  {income ? '+' : '-'}
                  {tl(item.amount_kurus)}
                </Text>
              </View>
              <Text style={styles.desc}>{item.description ?? TYPE_LABEL[item.type]}</Text>
              <Text style={styles.sub}>
                {item.customer_supplier_id ? `${nameById.get(item.customer_supplier_id) ?? 'Cari'} · ` : ''}
                {METHOD_LABEL[item.method] ?? item.method} · {timeLabel(item.occurred_at)}
              </Text>
              {canCancel(item) ? (
                <View style={{ marginTop: spacing(3) }}>
                  <Button
                    title="Iptal Et (Geri Al)"
                    variant="ghost"
                    small
                    onPress={() => confirmCancel(item)}
                    loading={busyId === item.id}
                    disabled={busyId != null}
                  />
                </View>
              ) : null}
            </Card>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  type: { fontSize: 15, fontWeight: '700', color: colors.text },
  amount: { fontSize: 16, fontWeight: '800' },
  desc: { fontSize: 14, color: colors.text, marginTop: spacing(1.5) },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
});
