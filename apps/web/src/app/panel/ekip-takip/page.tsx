"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Empty, Field, inputClass, PageHeader, Stat, Table } from "@/components/ui";
import {
  friendlyError,
  listAuditLogs,
  listCustomerBalances,
  listJobOverview,
  listMembers,
  listTransactions,
  listUserDailyActivity,
  type ActivityRow,
  type AuditRow,
  type CustomerBalanceRow,
  type JobOverviewRow,
  type MemberRow,
  type TransactionRow,
} from "@/lib/data";
import { dateLabel, daysAgoStr, JOB_STATUS_LABELS, METHOD_LABELS, ROLE_LABELS, shortDate, tl, todayStr, TYPE_LABELS } from "@/lib/format";
import { exportExcel } from "@/lib/export";

type Tab = "activity" | "jobs" | "transactions" | "audit";

export default function TeamTrackingPage() {
  const ctx = useApp();
  const [tab, setTab] = useState<Tab>("activity");
  const [from, setFrom] = useState(daysAgoStr(30));
  const [to, setTo] = useState(todayStr());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [jobs, setJobs] = useState<JobOverviewRow[]>([]);
  const [txs, setTxs] = useState<TransactionRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [caris, setCaris] = useState<CustomerBalanceRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mem, act, jobRows, txRows, carisRows] = await Promise.all([
        listMembers(ctx.tenant.id),
        listUserDailyActivity(ctx.tenant.id, from, to),
        listJobOverview(),
        listTransactions({ tenantId: ctx.tenant.id, from, to, limit: 500 }),
        listCustomerBalances(ctx.tenant.id),
      ]);
      setMembers(mem);
      setActivity(act);
      setJobs(jobRows);
      setTxs(txRows);
      setCaris(carisRows);
      if (ctx.membership.role === "owner" || ctx.membership.role === "accountant") {
        setAudit(await listAuditLogs(ctx.tenant.id, 150).catch(() => []));
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id, ctx.membership.role, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const userById = useMemo(() => {
    const map = new Map<string, MemberRow>();
    for (const m of members) map.set(m.user_id, m);
    return map;
  }, [members]);

  const userName = useCallback(
    (uid: string | null | undefined): string => {
      if (!uid) return "Sistem / bilinmiyor";
      const m = userById.get(uid);
      if (!m) return uid.slice(0, 8);
      return m.profile?.full_name || (m.user_id === ctx.userId ? "Ben" : "Isimsiz kullanici");
    },
    [userById, ctx.userId],
  );

  const cariName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of caris) map.set(c.cari_id, c.name);
    return map;
  }, [caris]);

  const activitiesWithUser = useMemo(
    () => activity.filter((a) => userById.has(a.user_id)),
    [activity, userById],
  );

  const perUserTotals = useMemo(() => {
    const map = new Map<string, { userId: string; sales: number; saleTotal: number; collections: number; collectionTotal: number; cancels: number; expenses: number; days: Set<string> }>();
    for (const a of activitiesWithUser) {
      const rec = map.get(a.user_id) ?? { userId: a.user_id, sales: 0, saleTotal: 0, collections: 0, collectionTotal: 0, cancels: 0, expenses: 0, days: new Set<string>() };
      rec.sales += a.sale_count;
      rec.saleTotal += a.sale_total_kurus;
      rec.collections += a.collection_count;
      rec.collectionTotal += a.collection_total_kurus;
      rec.expenses += a.expense_count;
      rec.cancels += a.cancel_count;
      rec.days.add(a.day);
      map.set(a.user_id, rec);
    }
    return Array.from(map.values()).sort((a, b) => b.saleTotal - a.saleTotal);
  }, [activitiesWithUser]);

  const suspicious = useMemo(() => {
    const flags: Array<{ userId: string; text: string }> = [];
    for (const u of perUserTotals) {
      const totalOps = u.sales + u.collections + u.expenses;
      if (u.cancels >= 3 && totalOps > 0 && u.cancels / totalOps >= 0.2) {
        flags.push({ userId: u.userId, text: `${u.cancels} iptal/duzeltme kaydi var (toplam islemin %${Math.round((u.cancels / totalOps) * 100)}'i). Kontrol edin.` });
      }
    }
    return flags;
  }, [perUserTotals]);

  async function exportActivity() {
    try {
      await exportExcel([
        {
          title: "Ekip Ozeti",
          filename: "Ekip-Ozet",
          summary: [
            ["Donem", `${from} - ${to}`],
            ["Isletme", ctx.tenant.name],
          ],
          headers: ["Kullanici", "Rol", "Aktif Gun", "Satis Adedi", "Satis Tutari (TL)", "Tahsilat Adedi", "Tahsilat Tutari (TL)", "Gider Adedi", "Iptal Adedi"],
          rows: perUserTotals.map((u) => [
            userName(u.userId),
            ROLE_LABELS[userById.get(u.userId)?.role ?? ""] ?? "-",
            String(u.days.size),
            String(u.sales),
            (u.saleTotal / 100).toFixed(2),
            String(u.collections),
            (u.collectionTotal / 100).toFixed(2),
            String(u.expenses),
            String(u.cancels),
          ]),
        },
        {
          title: "Gunluk Aktivite",
          filename: "Gunluk-Aktivite",
          headers: ["Tarih", "Kullanici", "Satis Adedi", "Satis (TL)", "Tahsilat Adedi", "Tahsilat (TL)", "Gider Adedi", "Iptal"],
          rows: activitiesWithUser.map((a) => [
            a.day,
            userName(a.user_id),
            String(a.sale_count),
            (a.sale_total_kurus / 100).toFixed(2),
            String(a.collection_count),
            (a.collection_total_kurus / 100).toFixed(2),
            String(a.expense_count),
            String(a.cancel_count),
          ]),
        },
      ]);
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Ekip Takibi ve Isler"
        subtitle="Alt kullanicilarin yaptigi isler, aldiklari paralar, islem hareketleri ve denetim kayitlari"
        actions={<Button variant="secondary" onClick={() => void exportActivity()}>Excel Indir</Button>}
      />

      {error ? <Banner kind="danger">{error}</Banner> : null}

      <Card className="mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Baslangic">
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Bitis">
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Button variant="secondary" onClick={() => { setFrom(daysAgoStr(7)); setTo(todayStr()); }}>Son 7 Gun</Button>
          <Button variant="secondary" onClick={() => { setFrom(daysAgoStr(30)); setTo(todayStr()); }}>Son 30 Gun</Button>
          <Button variant="secondary" onClick={() => setTo(todayStr())}>Bugune Kadar</Button>
        </div>
      </Card>

      {suspicious.length > 0 ? (
        <Banner kind="warning">
          <p className="mb-1 font-bold">Dikkat gerektiren durumlar</p>
          {suspicious.map((s) => (
            <p key={s.userId}>
              {userName(s.userId)}: {s.text}
            </p>
          ))}
        </Banner>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-1.5">
        {(
          [
            ["activity", "Kullanici Ozeti ve Aktivite"],
            ["jobs", "Isler / Gorevler"],
            ["transactions", "Islemler (Kim Girdi)"],
            ["audit", "Denetim Kayitlari"],
          ] as Array<[Tab, string]>
        ).map(([t, label]) => (
          <Button key={t} variant={tab === t ? "primary" : "secondary"} onClick={() => setTab(t)}>
            {label}
          </Button>
        ))}
      </div>

      {loading ? <div className="py-10 text-center text-sm text-slate-500">Yukleniyor...</div> : null}

      {!loading && tab === "activity" ? (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {perUserTotals.slice(0, 4).map((u) => (
              <Stat
                key={u.userId}
                label={userName(u.userId)}
                value={tl(u.saleTotal)}
                hint={`${u.sales} satis · ${u.collections} tahsilat (${tl(u.collectionTotal)}) · ${u.cancels} iptal`}
              />
            ))}
            {perUserTotals.length === 0 ? <Empty title="Secili donemde islem yapan kullanici yok" /> : null}
          </div>

          <Card className="mb-6">
            <h2 className="mb-3 text-base font-bold text-slate-900">Kullanici Bazinda Ozet</h2>
            {perUserTotals.length === 0 ? (
              <Empty title="Aktivite yok" hint="Alt kullanicilar mobil uygulamada islem yaptikca burada gorunur." />
            ) : (
              <Table
                head={
                  <>
                    <th className="py-2 pr-3">Kullanici</th>
                    <th className="py-2 pr-3">Rol</th>
                    <th className="py-2 pr-3 text-right">Aktif Gun</th>
                    <th className="py-2 pr-3 text-right">Satis Adedi</th>
                    <th className="py-2 pr-3 text-right">Satis Tutari</th>
                    <th className="py-2 pr-3 text-right">Tahsilat</th>
                    <th className="py-2 pr-3 text-right">Gider Adedi</th>
                    <th className="py-2 text-right">Iptal</th>
                  </>
                }
              >
                {perUserTotals.map((u) => (
                  <tr key={u.userId}>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{userName(u.userId)}</td>
                    <td className="py-2 pr-3 text-xs text-slate-600">{ROLE_LABELS[userById.get(u.userId)?.role ?? ""] ?? "-"}</td>
                    <td className="num py-2 pr-3 text-right">{u.days.size}</td>
                    <td className="num py-2 pr-3 text-right">{u.sales}</td>
                    <td className="num py-2 pr-3 text-right font-semibold text-emerald-700">{tl(u.saleTotal)}</td>
                    <td className="num py-2 pr-3 text-right">
                      {u.collections} adet · {tl(u.collectionTotal)}
                    </td>
                    <td className="num py-2 pr-3 text-right">{u.expenses}</td>
                    <td className="num py-2 text-right">{u.cancels > 0 ? <Badge tone="danger">{u.cancels}</Badge> : "0"}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 text-base font-bold text-slate-900">Gunluk Aktivite</h2>
            {activitiesWithUser.length === 0 ? (
              <Empty title="Kayit yok" />
            ) : (
              <Table
                head={
                  <>
                    <th className="py-2 pr-3">Tarih</th>
                    <th className="py-2 pr-3">Kullanici</th>
                    <th className="py-2 pr-3 text-right">Satis</th>
                    <th className="py-2 pr-3 text-right">Tahsilat</th>
                    <th className="py-2 pr-3 text-right">Gider</th>
                    <th className="py-2 text-right">Iptal</th>
                  </>
                }
              >
                {activitiesWithUser.slice(0, 60).map((a) => (
                  <tr key={`${a.user_id}-${a.day}`}>
                    <td className="py-2 pr-3 text-slate-700">{shortDate(a.day)}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{userName(a.user_id)}</td>
                    <td className="num py-2 pr-3 text-right">
                      {a.sale_count} · {tl(a.sale_total_kurus)}
                    </td>
                    <td className="num py-2 pr-3 text-right">
                      {a.collection_count} · {tl(a.collection_total_kurus)}
                    </td>
                    <td className="num py-2 pr-3 text-right">{a.expense_count}</td>
                    <td className="num py-2 text-right">{a.cancel_count}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      ) : null}

      {!loading && tab === "jobs" ? (
        <Card>
          <h2 className="mb-3 text-base font-bold text-slate-900">Isler / Gorevler</h2>
          {jobs.length === 0 ? (
            <Empty title="Henuz is kaydi yok" hint="Alt kullanicilar mobil uygulamada musteri icin is acip tamamladikca burada listelenir." />
          ) : (
            <Table
              head={
                <>
                  <th className="py-2 pr-3">Is</th>
                  <th className="py-2 pr-3">Musteri</th>
                  <th className="py-2 pr-3">Atanan / Acan</th>
                  <th className="py-2 pr-3 text-right">Toplam</th>
                  <th className="py-2 pr-3 text-right">Alinan</th>
                  <th className="py-2 pr-3">Durum</th>
                  <th className="py-2 pr-3">Acilis</th>
                  <th className="py-2">Kapanis</th>
                </>
              }
            >
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="py-2 pr-3 font-semibold text-slate-800">{j.title}</td>
                  <td className="py-2 pr-3 text-slate-600">{j.customer_name ?? "-"}</td>
                  <td className="py-2 pr-3 text-xs text-slate-600">
                    {userName(j.assigned_to)}
                    {j.created_by && j.created_by !== j.assigned_to ? ` (acan: ${userName(j.created_by)})` : ""}
                  </td>
                  <td className="num py-2 pr-3 text-right">{tl(j.total_kurus)}</td>
                  <td className="num py-2 pr-3 text-right text-emerald-700">{tl(j.paid_kurus)}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={j.status === "done" ? "success" : j.status === "cancelled" ? "danger" : j.status === "in_progress" ? "warning" : "info"}>
                      {JOB_STATUS_LABELS[j.status] ?? j.status}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3 text-xs text-slate-500">{dateLabel(j.opened_at)}</td>
                  <td className="py-2 text-xs text-slate-500">{j.closed_at ? dateLabel(j.closed_at) : "-"}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}

      {!loading && tab === "transactions" ? (
        <Card>
          <h2 className="mb-3 text-base font-bold text-slate-900">Islemler (kim girdi)</h2>
          {txs.length === 0 ? (
            <Empty title="Donemde islem yok" />
          ) : (
            <Table
              head={
                <>
                  <th className="py-2 pr-3">Tarih</th>
                  <th className="py-2 pr-3">Tur</th>
                  <th className="py-2 pr-3">Cari</th>
                  <th className="py-2 pr-3">Aciklama</th>
                  <th className="py-2 pr-3">Yontem</th>
                  <th className="py-2 pr-3 text-right">Tutar</th>
                  <th className="py-2 pr-3">Giren Kullanici</th>
                  <th className="py-2">Durum</th>
                </>
              }
            >
              {txs.slice(0, 150).map((t) => (
                <tr key={t.id} className={t.is_cancelled ? "opacity-50" : ""}>
                  <td className="py-2 pr-3 text-xs text-slate-500">{dateLabel(t.occurred_at)}</td>
                  <td className="py-2 pr-3">{TYPE_LABELS[t.type] ?? t.type}</td>
                  <td className="py-2 pr-3 text-slate-600">{t.customer_supplier_id ? (cariName.get(t.customer_supplier_id) ?? "-") : "-"}</td>
                  <td className="py-2 pr-3 text-slate-600">{t.description ?? "-"}</td>
                  <td className="py-2 pr-3 text-xs text-slate-600">{METHOD_LABELS[t.method] ?? t.method}</td>
                  <td className={`num py-2 pr-3 text-right font-semibold ${t.type === "sale" || t.type === "collection" ? "text-emerald-700" : "text-red-600"}`}>
                    {t.is_reversal ? "-" : ""}
                    {tl(t.amount_kurus)}
                  </td>
                  <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{userName(t.created_by)}</td>
                  <td className="py-2">{t.is_reversal ? <Badge tone="warning">Ters kayit</Badge> : t.is_cancelled ? <Badge tone="danger">Iptal</Badge> : <Badge tone="success">Gecerli</Badge>}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}

      {!loading && tab === "audit" ? (
        <Card>
          <h2 className="mb-3 text-base font-bold text-slate-900">Denetim Kayitlari (son 150)</h2>
          {audit.length === 0 ? (
            <Empty title="Denetim kaydi yok" hint="Yalnizca isletme sahibi ve muhasebeci denetim kayitlarini gorebilir." />
          ) : (
            <Table
              head={
                <>
                  <th className="py-2 pr-3">Tarih</th>
                  <th className="py-2 pr-3">Kullanici</th>
                  <th className="py-2 pr-3">Islem</th>
                  <th className="py-2 pr-3">Varlik</th>
                  <th className="py-2">Ozet</th>
                </>
              }
            >
              {audit.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 pr-3 text-xs text-slate-500">{dateLabel(a.created_at)}</td>
                  <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{userName(a.user_id)}</td>
                  <td className="py-2 pr-3 text-xs">{a.action}</td>
                  <td className="py-2 pr-3 text-xs text-slate-500">{a.entity_type ?? "-"}</td>
                  <td className="py-2 text-xs text-slate-600">{a.summary ?? "-"}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : null}
    </>
  );
}
