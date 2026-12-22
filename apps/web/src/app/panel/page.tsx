"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Card, Empty, PageHeader, Stat, Table } from "@/components/ui";
import { friendlyError, getPaymentBalance, getProfitLoss, listDueReceivables, listJobOverview, listProducts, listTransactions, type BalanceRow, type DueReceivable, type JobOverviewRow, type ProfitLossRow, type TransactionRow } from "@/lib/data";
import { dateLabel, monthEndStr, monthStartStr, pct, tl, todayStr, TYPE_LABELS } from "@/lib/format";

export default function DashboardPage() {
  const ctx = useApp();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [today, setToday] = useState<BalanceRow | null>(null);
  const [month, setMonth] = useState<BalanceRow | null>(null);
  const [pl, setPl] = useState<ProfitLossRow | null>(null);
  const [due, setDue] = useState<DueReceivable[]>([]);
  const [lowStock, setLowStock] = useState<Array<{ name: string; stock_qty: number; unit: string; min_stock_qty: number }>>([]);
  const [recent, setRecent] = useState<TransactionRow[]>([]);
  const [jobs, setJobs] = useState<JobOverviewRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const t = todayStr();
      const mFrom = monthStartStr();
      const mTo = monthEndStr();
      const [todayBal, monthBal, plRow, dueRows, products, txs, jobRows] = await Promise.all([
        getPaymentBalance(ctx.tenant.id, t, t),
        getPaymentBalance(ctx.tenant.id, mFrom, mTo),
        getProfitLoss(ctx.tenant.id, mFrom, mTo),
        listDueReceivables(ctx.tenant.id, 7),
        listProducts(ctx.tenant.id),
        listTransactions({ tenantId: ctx.tenant.id, limit: 8 }),
        listJobOverview(),
      ]);
      setToday(todayBal);
      setMonth(monthBal);
      setPl(plRow);
      setDue(dueRows);
      setLowStock(
        products
          .filter((p) => p.kind === "product" && p.track_stock && p.min_stock_qty > 0 && p.stock_qty <= p.min_stock_qty)
          .slice(0, 8),
      );
      setRecent(txs);
      setJobs(jobRows.filter((j) => j.status === "open" || j.status === "in_progress").slice(0, 6));
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHeader
        title={`Merhaba ${ctx.profile?.full_name ?? ""}`}
        subtitle={`${ctx.tenant.name} - bugunun ve bu ayin ozeti`}
      />
      {error ? <Banner kind="danger">{error}</Banner> : null}
      {loading ? <div className="py-10 text-center text-sm text-slate-500">Yukleniyor...</div> : null}

      {!loading && today && month && pl ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Bugun net nakit"
              value={tl(today.net_kurus)}
              tone={today.net_kurus >= 0 ? "good" : "bad"}
              hint={`Giris ${tl(today.inflow_kurus)} · Cikis ${tl(today.outflow_kurus)}`}
            />
            <Stat
              label="Bu ay net nakit"
              value={tl(month.net_kurus)}
              tone={month.net_kurus >= 0 ? "good" : "bad"}
              hint={`Giris ${tl(month.inflow_kurus)} · Cikis ${tl(month.outflow_kurus)}`}
            />
            <Stat
              label="Bu ay net kar"
              value={tl(pl.net_profit_kurus)}
              tone={pl.net_profit_kurus >= 0 ? "good" : "bad"}
              hint={`Brut kar ${tl(pl.gross_profit_kurus)} · Marj ${pct(pl.net_margin_pct)}`}
            />
            <Stat
              label="Acik alacak / borc"
              value={`${tl(month.open_receivables_kurus)} / ${tl(month.open_payables_kurus)}`}
              hint="Tahsil edilecek / odenecek"
            />
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Vadesi gelen / yaklasan alacaklar</h2>
                <Link href="/panel/raporlar" className="text-xs font-semibold text-teal-700">
                  Tum raporlar
                </Link>
              </div>
              {due.length === 0 ? (
                <Empty title="Vadesi gelen alacak yok" hint="Musteri odeme vadeleri ve veresiye satislar burada listelenir." />
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Musteri</th>
                      <th className="py-2 pr-3">Tutar</th>
                      <th className="py-2 pr-3">Vade</th>
                      <th className="py-2">Gecikme</th>
                    </>
                  }
                >
                  {due.slice(0, 6).map((d) => (
                    <tr key={d.cari_id}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{d.name}</td>
                      <td className="num py-2 pr-3">{tl(d.balance_kurus)}</td>
                      <td className="py-2 pr-3 text-slate-600">{d.due_at?.slice(0, 10)}</td>
                      <td className="py-2">
                        {d.days_overdue > 0 ? <Badge tone="danger">{d.days_overdue} gun gecikmis</Badge> : <Badge tone="info">yaklasiyor</Badge>}
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Dusuk stoklu urunler</h2>
                <Link href="/panel/raporlar" className="text-xs font-semibold text-teal-700">
                  Detay
                </Link>
              </div>
              {lowStock.length === 0 ? (
                <Empty title="Dusuk stok uyarisi yok" hint="Min. stok degeri tanimli urunler burada takip edilir." />
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Urun</th>
                      <th className="py-2 pr-3">Kalan</th>
                      <th className="py-2">Min.</th>
                    </>
                  }
                >
                  {lowStock.map((p) => (
                    <tr key={p.name}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{p.name}</td>
                      <td className="num py-2 pr-3 text-red-600">
                        {p.stock_qty} {p.unit}
                      </td>
                      <td className="num py-2 text-slate-600">{p.min_stock_qty}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Acik isler</h2>
                <Link href="/panel/ekip-takip" className="text-xs font-semibold text-teal-700">
                  Ekip takibi
                </Link>
              </div>
              {jobs.length === 0 ? (
                <Empty title="Acik is yok" hint="Mobil uygulamadan acilan isler burada gorunur." />
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Is</th>
                      <th className="py-2 pr-3">Musteri</th>
                      <th className="py-2 pr-3">Toplam</th>
                      <th className="py-2">Durum</th>
                    </>
                  }
                >
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">{j.title}</td>
                      <td className="py-2 pr-3 text-slate-600">{j.customer_name ?? "-"}</td>
                      <td className="num py-2 pr-3">{tl(j.total_kurus)}</td>
                      <td className="py-2">
                        <Badge tone={j.status === "open" ? "info" : "warning"}>{j.status === "open" ? "Acik" : "Devam ediyor"}</Badge>
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>

            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Son islemler</h2>
                <Link href="/panel/ekip-takip" className="text-xs font-semibold text-teal-700">
                  Tum islemler
                </Link>
              </div>
              {recent.length === 0 ? (
                <Empty title="Henuz islem yok" />
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Tarih</th>
                      <th className="py-2 pr-3">Tur</th>
                      <th className="py-2 pr-3">Aciklama</th>
                      <th className="py-2">Tutar</th>
                    </>
                  }
                >
                  {recent.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 pr-3 text-slate-600">{dateLabel(t.occurred_at)}</td>
                      <td className="py-2 pr-3">{TYPE_LABELS[t.type] ?? t.type}</td>
                      <td className="py-2 pr-3 text-slate-600">{t.description ?? "-"}</td>
                      <td className={`num py-2 ${t.type === "sale" || t.type === "collection" ? "text-emerald-700" : "text-red-600"}`}>
                        {t.is_reversal ? "-" : ""}
                        {tl(t.amount_kurus)}
                      </td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </>
  );
}
