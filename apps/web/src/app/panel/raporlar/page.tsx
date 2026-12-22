"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toDateStr } from "@asistan/core";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Field, inputClass, PageHeader, Stat, Table } from "@/components/ui";
import {
  friendlyError,
  getPaymentBalance,
  listCustomerBalances,
  listProducts,
  listSaleItemsForRange,
  listTransactions,
  type BalanceRow,
  type CustomerBalanceRow,
  type ProductRow,
  type SaleItemRow,
  type TransactionRow,
} from "@/lib/data";
import { exportExcel, exportPdf, type ExportTable } from "@/lib/export";
import { dateLabel, METHOD_LABELS, monthEndStr, monthStartStr, tl, todayStr } from "@/lib/format";

const AGING_BUCKETS = [
  { label: "0-30 gun", min: 0, max: 30 },
  { label: "31-60 gun", min: 31, max: 60 },
  { label: "61-90 gun", min: 61, max: 90 },
  { label: "90+ gun", min: 91, max: 100000 },
];

export default function ReportsPage() {
  const ctx = useApp();
  const [from, setFrom] = useState(monthStartStr());
  const [to, setTo] = useState(monthEndStr());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [balance, setBalance] = useState<BalanceRow | null>(null);
  const [txs, setTxs] = useState<TransactionRow[]>([]);
  const [items, setItems] = useState<SaleItemRow[]>([]);
  const [caris, setCaris] = useState<CustomerBalanceRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [b, t, i, c, p] = await Promise.all([
        getPaymentBalance(ctx.tenant.id, from, to),
        listTransactions({ tenantId: ctx.tenant.id, from, to, limit: 2000 }),
        listSaleItemsForRange(ctx.tenant.id, from, to),
        listCustomerBalances(ctx.tenant.id),
        listProducts(ctx.tenant.id),
      ]);
      setBalance(b);
      setTxs(t);
      setItems(i);
      setCaris(c);
      setProducts(p);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Gunluk nakit akisi
  const daily = useMemo(() => {
    const map = new Map<string, { day: string; inflow: number; outflow: number }>();
    for (const t of txs) {
      if (t.is_cancelled || t.method === "credit") continue;
      const day = toDateStr(new Date(t.occurred_at));
      if (day < from || day > to) continue;
      const rec = map.get(day) ?? { day, inflow: 0, outflow: 0 };
      const amount = (t.is_reversal ? -1 : 1) * t.amount_kurus;
      if (t.type === "sale" || t.type === "collection") rec.inflow += amount;
      else if (t.type === "purchase" || t.type === "payment" || t.type === "expense") rec.outflow += amount;
      map.set(day, rec);
    }
    return Array.from(map.values())
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((r) => ({ day: r.day.slice(5), giris: r.inflow / 100, cikis: -(r.outflow / 100) }));
  }, [txs, from, to]);

  // En cok satan / en karli urunler
  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number; cost: number; kind: string }>();
    for (const it of items) {
      const key = it.product_service_id ?? `free:${it.description}`;
      const rec = map.get(key) ?? { name: it.description, qty: 0, revenue: 0, cost: 0, kind: it.kind };
      rec.qty += it.qty;
      rec.revenue += it.total_kurus;
      rec.cost += Math.round(it.qty * it.unit_cost_kurus);
      map.set(key, rec);
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [items]);

  // Borc yaslandirma (acik alacaklarin yasina gore dagilimi, cari bazinda bakiye)
  const aging = useMemo(() => {
    const today = new Date();
    const buckets = AGING_BUCKETS.map((b) => ({ ...b, total: 0, count: 0 }));
    const rows: Array<{ name: string; balance: number; last: string | null; days: number; bucket: string }> = [];
    for (const c of caris) {
      if (c.balance_kurus <= 0) continue;
      const last = c.last_transaction_at ? new Date(c.last_transaction_at) : null;
      const days = last ? Math.max(0, Math.floor((today.getTime() - last.getTime()) / 86400000)) : 999;
      const bucket = buckets.find((b) => days >= b.min && days <= b.max) ?? buckets[buckets.length - 1]!;
      bucket.total += c.balance_kurus;
      bucket.count += 1;
      rows.push({ name: c.name, balance: c.balance_kurus, last: c.last_transaction_at, days, bucket: bucket.label });
    }
    rows.sort((a, b) => b.balance - a.balance);
    return { buckets, rows };
  }, [caris]);

  const lowStock = useMemo(
    () => products.filter((p) => p.kind === "product" && p.track_stock && p.min_stock_qty > 0 && p.stock_qty <= p.min_stock_qty),
    [products],
  );

  // Stok deger ozeti (ortalama maliyet uzerinden)
  const stockValue = useMemo(
    () => products.filter((p) => p.kind === "product" && p.track_stock).reduce((sum, p) => sum + Math.round(p.stock_qty * p.avg_cost_kurus), 0),
    [products],
  );

  const methodRows = useMemo(() => {
    if (!balance) return [];
    const methods = new Set([...Object.keys(balance.inflow_by_method ?? {}), ...Object.keys(balance.outflow_by_method ?? {})]);
    return Array.from(methods).map((m) => ({
      method: m,
      inflow: balance.inflow_by_method[m] ?? 0,
      outflow: balance.outflow_by_method[m] ?? 0,
    }));
  }, [balance]);

  function buildTables(): ExportTable[] {
    if (!balance) return [];
    const tables: ExportTable[] = [
      {
        title: "Donem Ozeti",
        filename: "Donem-Ozeti",
        summary: [
          ["Donem", `${from} - ${to}`],
          ["Giris", tl(balance.inflow_kurus)],
          ["Cikis", tl(balance.outflow_kurus)],
          ["Net", tl(balance.net_kurus)],
          ["Acik Alacak", tl(balance.open_receivables_kurus)],
          ["Acik Borc", tl(balance.open_payables_kurus)],
        ],
        headers: ["Odeme Yontemi", "Giris (TL)", "Cikis (TL)"],
        rows: methodRows.map((r) => [METHOD_LABELS[r.method] ?? r.method, (r.inflow / 100).toFixed(2), (r.outflow / 100).toFixed(2)]),
      },
      {
        title: "En Cok Satan Urun ve Hizmetler",
        filename: "En-Cok-Satan",
        headers: ["Urun/Hizmet", "Tur", "Adet", "Ciro (TL)", "Maliyet (TL)", "Brut Kar (TL)"],
        rows: topProducts.map((p) => [
          p.name,
          p.kind === "service" ? "Hizmet" : "Urun",
          String(p.qty),
          (p.revenue / 100).toFixed(2),
          (p.cost / 100).toFixed(2),
          ((p.revenue - p.cost) / 100).toFixed(2),
        ]),
      },
      {
        title: "Borc Yaslandirma",
        filename: "Borc-Yaslandirma",
        headers: ["Musteri", "Bakiye (TL)", "Son Islem", "Gun", "Yas Grubu"],
        rows: aging.rows.map((r) => [r.name, (r.balance / 100).toFixed(2), r.last ? r.last.slice(0, 10) : "-", String(r.days), r.bucket]),
      },
      {
        title: "Dusuk Stok",
        filename: "Dusuk-Stok",
        headers: ["Urun", "Kalan", "Min. Stok", "Birim", "Ortalama Maliyet (TL)"],
        rows: lowStock.map((p) => [p.name, String(p.stock_qty), String(p.min_stock_qty), p.unit, (p.avg_cost_kurus / 100).toFixed(2)]),
      },
    ];
    return tables;
  }

  async function doExport(kind: "excel" | "pdf") {
    setExporting(true);
    try {
      if (kind === "excel") await exportExcel(buildTables());
      else await exportPdf(buildTables());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disa aktarim basarisiz.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Satis ve Nakit Raporlari"
        subtitle="Ciro, tahsilat, nakit akisi, borc yaslandirma, en cok satanlar ve stok degeri"
        actions={
          <>
            <Button variant="secondary" onClick={() => void doExport("excel")} disabled={!balance || exporting}>
              Excel Indir
            </Button>
            <Button variant="secondary" onClick={() => void doExport("pdf")} disabled={!balance || exporting}>
              PDF Indir
            </Button>
          </>
        }
      />

      {error ? <Banner kind="danger">{error}</Banner> : null}

      <Card className="mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <Button variant="secondary" onClick={() => { setFrom(monthStartStr()); setTo(monthEndStr()); }}>Bu Ay</Button>
          <Button variant="secondary" onClick={() => { setFrom(todayStr()); setTo(todayStr()); }}>Bugun</Button>
          <Field label="Baslangic">
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Bitis">
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      </Card>

      {loading && !balance ? <div className="py-10 text-center text-sm text-slate-500">Rapor yukleniyor...</div> : null}

      {balance ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Donem Nakit Girisi" value={tl(balance.inflow_kurus)} tone="good" hint="Satis (veresiye haric) + tahsilat" />
            <Stat label="Donem Nakit Cikisi" value={tl(balance.outflow_kurus)} tone="bad" hint="Alis + tedarikci odemesi + gider" />
            <Stat label="Donem Net Nakit" value={tl(balance.net_kurus)} tone={balance.net_kurus >= 0 ? "good" : "bad"} />
            <Stat label="Stok Degeri (ortalama maliyet)" value={tl(stockValue)} hint={`${products.filter((p) => p.kind === "product" && p.track_stock).length} stok takipli urun`} />
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <h2 className="mb-3 text-base font-bold text-slate-900">Gunluk Nakit Akisi (TL)</h2>
              {daily.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">Donemde nakit hareketi yok.</p>
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => v.toLocaleString("tr-TR")} width={70} />
                      <Tooltip formatter={(v) => `${Number(v ?? 0).toLocaleString("tr-TR", { minimumFractionDigits: 2 })} TL`} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="giris" name="Giris" fill="#10b981" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="cikis" name="Cikis" fill="#ef4444" radius={[0, 0, 4, 4]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-base font-bold text-slate-900">Odeme Yontemine Gore</h2>
              {methodRows.length === 0 ? (
                <p className="py-6 text-sm text-slate-500">Hareket yok.</p>
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Yontem</th>
                      <th className="py-2 pr-3 text-right">Giris</th>
                      <th className="py-2 text-right">Cikis</th>
                    </>
                  }
                >
                  {methodRows.map((m) => (
                    <tr key={m.method}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{METHOD_LABELS[m.method] ?? m.method}</td>
                      <td className="num py-2 pr-3 text-right text-emerald-700">{tl(m.inflow)}</td>
                      <td className="num py-2 text-right text-red-600">{tl(m.outflow)}</td>
                    </tr>
                  ))}
                </Table>
              )}
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Acik alacak toplami: <b className="num">{tl(balance.open_receivables_kurus)}</b>
                <br />
                Acik borc toplami: <b className="num">{tl(balance.open_payables_kurus)}</b>
                <br />
                Veresiye satislar nakit akisinda sayilmaz; acik alacaklarda izlenir.
              </div>
            </Card>
          </div>

          <Card className="mt-6">
            <h2 className="mb-3 text-base font-bold text-slate-900">En Cok Satan Urun ve Hizmetler ({from} - {to})</h2>
            {topProducts.length === 0 ? (
              <p className="py-6 text-sm text-slate-500">Donemde satis kalemi yok.</p>
            ) : (
              <Table
                head={
                  <>
                    <th className="py-2 pr-3">Urun / Hizmet</th>
                    <th className="py-2 pr-3">Tur</th>
                    <th className="py-2 pr-3 text-right">Adet</th>
                    <th className="py-2 pr-3 text-right">Ciro</th>
                    <th className="py-2 pr-3 text-right">Maliyet</th>
                    <th className="py-2 pr-3 text-right">Brut Kar</th>
                    <th className="py-2 text-right">Kar Marj</th>
                  </>
                }
              >
                {topProducts.slice(0, 15).map((p) => {
                  const profit = p.revenue - p.cost;
                  const margin = p.revenue > 0 ? ((profit / p.revenue) * 100).toFixed(1).replace(".", ",") : "-";
                  return (
                    <tr key={p.name}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{p.name}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={p.kind === "service" ? "neutral" : "info"}>{p.kind === "service" ? "Hizmet" : "Urun"}</Badge>
                      </td>
                      <td className="num py-2 pr-3 text-right">{p.qty}</td>
                      <td className="num py-2 pr-3 text-right">{tl(p.revenue)}</td>
                      <td className="num py-2 pr-3 text-right">{tl(p.cost)}</td>
                      <td className={`num py-2 pr-3 text-right font-semibold ${profit >= 0 ? "text-emerald-700" : "text-red-600"}`}>{tl(profit)}</td>
                      <td className="num py-2 text-right">{margin === "-" ? "-" : `%${margin}`}</td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-base font-bold text-slate-900">Borc Yaslandirma (acik alacaklar)</h2>
              <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {aging.buckets.map((b) => (
                  <div key={b.label} className="rounded-lg bg-slate-50 p-3">
                    <p className="text-[11px] font-semibold uppercase text-slate-500">{b.label}</p>
                    <p className="num mt-1 text-sm font-bold text-slate-900">{tl(b.total)}</p>
                    <p className="text-[11px] text-slate-500">{b.count} cari</p>
                  </div>
                ))}
              </div>
              {aging.rows.length === 0 ? (
                <p className="py-4 text-sm text-slate-500">Borclu musteri yok.</p>
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Musteri</th>
                      <th className="py-2 pr-3 text-right">Bakiye</th>
                      <th className="py-2 pr-3 text-right">Gun</th>
                      <th className="py-2">Grup</th>
                    </>
                  }
                >
                  {aging.rows.slice(0, 12).map((r) => (
                    <tr key={r.name}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{r.name}</td>
                      <td className="num py-2 pr-3 text-right text-red-600">{tl(r.balance)}</td>
                      <td className="num py-2 pr-3 text-right text-slate-600">{r.days >= 999 ? "-" : r.days}</td>
                      <td className="py-2">
                        <Badge tone={r.bucket === "90+ gun" ? "danger" : r.bucket === "61-90 gun" ? "warning" : "info"}>{r.bucket}</Badge>
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
              <p className="mt-2 text-xs text-slate-500">Yas, carinin son islem tarihine gore hesaplanir (yaklasik).</p>
            </Card>

            <Card>
              <h2 className="mb-3 text-base font-bold text-slate-900">Dusuk Stoklu Urunler</h2>
              {lowStock.length === 0 ? (
                <p className="py-6 text-sm text-slate-500">Dusuk stok uyarisi yok.</p>
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Urun</th>
                      <th className="py-2 pr-3 text-right">Kalan</th>
                      <th className="py-2 pr-3 text-right">Min.</th>
                      <th className="py-2 text-right">Ort. Maliyet</th>
                    </>
                  }
                >
                  {lowStock.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{p.name}</td>
                      <td className="num py-2 pr-3 text-right text-red-600">
                        {p.stock_qty} {p.unit}
                      </td>
                      <td className="num py-2 pr-3 text-right">{p.min_stock_qty}</td>
                      <td className="num py-2 text-right">{tl(Math.round(p.avg_cost_kurus))}</td>
                    </tr>
                  ))}
                </Table>
              )}
              <p className="mt-4 text-xs text-slate-500">Son guncelleme: {dateLabel(new Date().toISOString())}</p>
            </Card>
          </div>
        </>
      ) : null}
    </>
  );
}
