"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { eachMonth, monthEndStr, monthStartStr } from "@asistan/core";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Field, inputClass, PageHeader, Stat, Table } from "@/components/ui";
import {
  friendlyError,
  getProfitLoss,
  listFixedExpenses,
  listFixedPeriods,
  listTransactions,
  type FixedExpenseRow,
  type FixedPeriodRow,
  type ProfitLossRow,
  type TransactionRow,
} from "@/lib/data";
import { exportExcel, exportPdf, type ExportTable } from "@/lib/export";
import { dateLabel, tl, todayStr } from "@/lib/format";

type Preset = "this_month" | "last_month" | "quarter" | "this_year" | "last_12" | "custom";

const MONTH_NAMES = ["Oca", "Sub", "Mar", "Nis", "May", "Haz", "Tem", "Agu", "Eyl", "Eki", "Kas", "Ara"];

function presetRange(preset: Preset): { from: string; to: string } {
  const today = todayStr();
  const [y, m] = today.split("-").map(Number);
  const year = y!;
  const month = m!;
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (preset) {
    case "this_month":
      return { from: monthStartStr(year, month), to: monthEndStr(year, month) };
    case "last_month": {
      const ly = month === 1 ? year - 1 : year;
      const lm = month === 1 ? 12 : month - 1;
      return { from: monthStartStr(ly, lm), to: monthEndStr(ly, lm) };
    }
    case "quarter": {
      const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return { from: `${year}-${pad(qStartMonth)}-01`, to: monthEndStr(year, qStartMonth + 2) };
    }
    case "this_year":
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case "last_12": {
      let sm = month - 11;
      let sy = year;
      if (sm <= 0) {
        sm += 12;
        sy -= 1;
      }
      return { from: monthStartStr(sy, sm), to: monthEndStr(year, month) };
    }
    default:
      return { from: monthStartStr(year, month), to: today };
  }
}

export default function ProfitLossPage() {
  const ctx = useApp();
  const [preset, setPreset] = useState<Preset>("this_month");
  const [range, setRange] = useState(presetRange("this_month"));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pl, setPl] = useState<ProfitLossRow | null>(null);
  const [series, setSeries] = useState<Array<{ label: string; netSales: number; grossProfit: number; netProfit: number; estimated: boolean }>>([]);
  const [monthlyRows, setMonthlyRows] = useState<Array<{ label: string; row: ProfitLossRow }>>([]);
  const [variableTx, setVariableTx] = useState<TransactionRow[]>([]);
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpenseRow[]>([]);
  const [periods, setPeriods] = useState<FixedPeriodRow[]>([]);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const main = await getProfitLoss(ctx.tenant.id, range.from, range.to);
      setPl(main);

      // Aylik seri: son 12 ay (range'den bagimsiz)
      const today = todayStr();
      const [ty, tm] = today.split("-").map(Number);
      const months: Array<{ year: number; month: number }> = [];
      for (let i = 11; i >= 0; i -= 1) {
        let m = tm! - i;
        let y = ty!;
        while (m <= 0) {
          m += 12;
          y -= 1;
        }
        months.push({ year: y, month: m });
      }
      const monthResults = await Promise.all(
        months.map(async (mm) => ({
          label: `${MONTH_NAMES[mm.month - 1]} ${String(mm.year).slice(2)}`,
          row: await getProfitLoss(ctx.tenant.id, monthStartStr(mm.year, mm.month), monthEndStr(mm.year, mm.month)),
        })),
      );
      setMonthlyRows(monthResults);
      setSeries(
        monthResults.map((r) => ({
          label: r.label,
          netSales: r.row.net_sales_kurus / 100,
          grossProfit: r.row.gross_profit_kurus / 100,
          netProfit: r.row.net_profit_kurus / 100,
          estimated: r.row.fixed_expenses_estimated_kurus > 0,
        })),
      );

      const [txs, fx, fp] = await Promise.all([
        listTransactions({ tenantId: ctx.tenant.id, from: range.from, to: range.to, types: ["expense"], limit: 500 }),
        listFixedExpenses(ctx.tenant.id),
        listFixedPeriods(ctx.tenant.id, ty!, tm!),
      ]);
      setVariableTx(txs);
      setFixedExpenses(fx.filter((f) => f.is_active));
      setPeriods(fp);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id, range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load]);

  function applyPreset(p: Preset) {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  }

  const rangeMonths = useMemo(() => eachMonth(range.from, range.to), [range]);

  const variableByDesc = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of variableTx) {
      if (t.is_cancelled || t.is_fixed_expense_payment) continue;
      const sign = t.is_reversal ? -1 : 1;
      const key = (t.description ?? "Gider").trim();
      map.set(key, (map.get(key) ?? 0) + sign * t.amount_kurus);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [variableTx]);

  const fixedDetail = useMemo(() => {
    const perMonth: Array<{ label: string; items: Array<{ name: string; amount: number; estimated: boolean }> }> = [];
    for (const { year, month } of rangeMonths) {
      const items = fixedExpenses.map((fe) => {
        const p = periods.find((x) => x.fixed_expense_id === fe.id && x.period_year === year && x.period_month === month);
        return { name: fe.name, amount: p?.amount_kurus ?? fe.amount_kurus, estimated: p?.status !== "confirmed" };
      });
      perMonth.push({ label: `${MONTH_NAMES[month - 1]} ${year}`, items });
    }
    return perMonth;
  }, [fixedExpenses, periods, rangeMonths]);

  function buildTables(): ExportTable[] {
    if (!pl) return [];
    const summaryTable: ExportTable = {
      title: "Kar / Zarar Ozeti",
      filename: "Kar-Zarar",
      summary: [
        ["Donem", `${range.from} - ${range.to}`],
        ["Isletme", ctx.tenant.name],
        ["Net Satis", tl(pl.net_sales_kurus)],
        ["Satilan Malin Maliyeti (ortalama)", tl(pl.cogs_kurus)],
        ["Brut Kar", tl(pl.gross_profit_kurus)],
        ["Sabit Giderler (kesin)", tl(pl.fixed_expenses_confirmed_kurus)],
        ["Sabit Giderler (tahmini)", tl(pl.fixed_expenses_estimated_kurus)],
        ["Degisken Giderler", tl(pl.variable_expenses_kurus)],
        ["Net Kar / Zarar", tl(pl.net_profit_kurus)],
        ["Brut Marj", pl.gross_margin_pct != null ? `%${pl.gross_margin_pct}` : "-"],
        ["Net Marj", pl.net_margin_pct != null ? `%${pl.net_margin_pct}` : "-"],
      ],
      headers: ["Kalem", "Tutar (TL)"],
      rows: [
        ["Net Satis", (pl.net_sales_kurus / 100).toFixed(2)],
        ["SMM", (pl.cogs_kurus / 100).toFixed(2)],
        ["Brut Kar", (pl.gross_profit_kurus / 100).toFixed(2)],
        ["Sabit Giderler (kesin)", (pl.fixed_expenses_confirmed_kurus / 100).toFixed(2)],
        ["Sabit Giderler (tahmini)", (pl.fixed_expenses_estimated_kurus / 100).toFixed(2)],
        ["Degisken Giderler", (pl.variable_expenses_kurus / 100).toFixed(2)],
        ["Net Kar / Zarar", (pl.net_profit_kurus / 100).toFixed(2)],
      ],
    };
    const monthlyTable: ExportTable = {
      title: "Aylik Kar / Zarar Trendi",
      filename: "Aylik-Trend",
      headers: ["Ay", "Net Satis (TL)", "SMM (TL)", "Brut Kar (TL)", "Sabit Gider (TL)", "Degisken Gider (TL)", "Net Kar (TL)", "Tahmini Sabit Gider Var mi"],
      rows: monthlyRows.map((r) => [
        r.label,
        (r.row.net_sales_kurus / 100).toFixed(2),
        (r.row.cogs_kurus / 100).toFixed(2),
        (r.row.gross_profit_kurus / 100).toFixed(2),
        (r.row.fixed_expenses_kurus / 100).toFixed(2),
        (r.row.variable_expenses_kurus / 100).toFixed(2),
        (r.row.net_profit_kurus / 100).toFixed(2),
        r.row.fixed_expenses_estimated_kurus > 0 ? "Evet" : "Hayir",
      ]),
    };
    const variableTable: ExportTable = {
      title: "Degisken Gider Kalemleri",
      filename: "Degisken-Gider",
      headers: ["Aciklama", "Tutar (TL)"],
      rows: variableByDesc.map(([d, k]) => [d, (k / 100).toFixed(2)]),
    };
    return [summaryTable, monthlyTable, variableTable];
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
        title="Kar / Zarar Raporu"
        subtitle="Net satis - ortalama maliyet = brut kar; sabit ve degisken giderler dusulerek net kar hesaplanir."
        actions={
          <>
            <Button variant="secondary" onClick={() => void doExport("excel")} disabled={!pl || exporting}>
              Excel Indir
            </Button>
            <Button variant="secondary" onClick={() => void doExport("pdf")} disabled={!pl || exporting}>
              PDF Indir
            </Button>
          </>
        }
      />

      {error ? <Banner kind="danger">{error}</Banner> : null}

      <Card className="mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["this_month", "Bu Ay"],
                ["last_month", "Gecen Ay"],
                ["quarter", "Bu Ceyrek"],
                ["this_year", "Bu Yil"],
                ["last_12", "Son 12 Ay"],
              ] as Array<[Preset, string]>
            ).map(([p, label]) => (
              <Button key={p} variant={preset === p ? "primary" : "secondary"} onClick={() => applyPreset(p)}>
                {label}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Baslangic">
              <input
                type="date"
                className={inputClass}
                value={range.from}
                onChange={(e) => {
                  setPreset("custom");
                  setRange((r) => ({ ...r, from: e.target.value }));
                }}
              />
            </Field>
            <Field label="Bitis">
              <input
                type="date"
                className={inputClass}
                value={range.to}
                onChange={(e) => {
                  setPreset("custom");
                  setRange((r) => ({ ...r, to: e.target.value }));
                }}
              />
            </Field>
          </div>
        </div>
      </Card>

      {loading && !pl ? <div className="py-10 text-center text-sm text-slate-500">Rapor hesaplaniyor...</div> : null}

      {pl ? (
        <>
          {pl.fixed_expenses_estimated_kurus > 0 ? (
            <Banner kind="warning">
              Bu donemde <b>{tl(pl.fixed_expenses_estimated_kurus)}</b> sabit gider <b>tahmini</b> (onaylanmamis taslak veya satir yok) olarak hesaba katildi.
              Kesinlesmesi icin <Link className="underline" href="/panel/sabit-giderler">Aylik Sabit Giderler</Link> sayfasindan ilgili ayi onaylayin.
            </Banner>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Net Satis" value={tl(pl.net_sales_kurus)} hint="Satis - iade/iptal" />
            <Stat label="Satilan Malin Maliyeti" value={tl(pl.cogs_kurus)} hint="Satis anindaki ortalama maliyet + iscilik maliyeti" />
            <Stat label="Brut Kar" value={tl(pl.gross_profit_kurus)} tone={pl.gross_profit_kurus >= 0 ? "good" : "bad"} hint={`Brut marj ${pl.gross_margin_pct != null ? `%${pl.gross_margin_pct}` : "-"}`} />
            <Stat
              label="Net Kar / Zarar"
              value={tl(pl.net_profit_kurus)}
              tone={pl.net_profit_kurus >= 0 ? "good" : "bad"}
              hint={`Net marj ${pl.net_margin_pct != null ? `%${pl.net_margin_pct}` : "-"}`}
            />
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <h2 className="mb-3 text-base font-bold text-slate-900">Gider Ozeti</h2>
              <div className="space-y-2 text-sm">
                <Row label="Brut kar" value={tl(pl.gross_profit_kurus)} strong />
                <Row label="- Sabit giderler (kesin)" value={tl(pl.fixed_expenses_confirmed_kurus)} />
                <Row label="- Sabit giderler (tahmini)" value={tl(pl.fixed_expenses_estimated_kurus)} warn={pl.fixed_expenses_estimated_kurus > 0} />
                <Row label="= Toplam sabit giderler" value={tl(pl.fixed_expenses_kurus)} strong />
                <Row label="- Degisken giderler" value={tl(pl.variable_expenses_kurus)} />
                <div className="border-t border-slate-200 pt-2">
                  <Row label="= Net kar / zarar" value={tl(pl.net_profit_kurus)} strong />
                </div>
              </div>
            </Card>

            <Card className="lg:col-span-2">
              <h2 className="mb-3 text-base font-bold text-slate-900">Son 12 Ay Trendi (TL)</h2>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => v.toLocaleString("tr-TR")} width={70} />
                    <Tooltip formatter={(v) => `${Number(v ?? 0).toLocaleString("tr-TR", { minimumFractionDigits: 2 })} TL`} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="netSales" name="Net Satis" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="grossProfit" name="Brut Kar" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="netProfit" name="Net Kar" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 text-xs text-slate-500">Net kar cubugu, o ay sabit gider donemi onaylanmamissa tahmini tutar icerir.</p>
            </Card>
          </div>

          <Card className="mt-6">
            <h2 className="mb-3 text-base font-bold text-slate-900">Aylik Kirilim</h2>
            <Table
              head={
                <>
                  <th className="py-2 pr-3">Ay</th>
                  <th className="py-2 pr-3 text-right">Net Satis</th>
                  <th className="py-2 pr-3 text-right">SMM</th>
                  <th className="py-2 pr-3 text-right">Brut Kar</th>
                  <th className="py-2 pr-3 text-right">Sabit Gider</th>
                  <th className="py-2 pr-3 text-right">Degisken Gider</th>
                  <th className="py-2 pr-3 text-right">Net Kar</th>
                  <th className="py-2">Sabit Gider Durumu</th>
                </>
              }
            >
              {monthlyRows.map((r) => (
                <tr key={r.label}>
                  <td className="py-2 pr-3 font-semibold text-slate-800">{r.label}</td>
                  <td className="num py-2 pr-3 text-right">{tl(r.row.net_sales_kurus)}</td>
                  <td className="num py-2 pr-3 text-right">{tl(r.row.cogs_kurus)}</td>
                  <td className="num py-2 pr-3 text-right">{tl(r.row.gross_profit_kurus)}</td>
                  <td className="num py-2 pr-3 text-right">{tl(r.row.fixed_expenses_kurus)}</td>
                  <td className="num py-2 pr-3 text-right">{tl(r.row.variable_expenses_kurus)}</td>
                  <td className={`num py-2 pr-3 text-right font-bold ${r.row.net_profit_kurus >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                    {tl(r.row.net_profit_kurus)}
                  </td>
                  <td className="py-2">
                    {r.row.fixed_expenses_estimated_kurus > 0 ? (
                      <Badge tone="warning">Tahmini: {tl(r.row.fixed_expenses_estimated_kurus)}</Badge>
                    ) : (
                      <Badge tone="success">Kesin</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </Card>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-base font-bold text-slate-900">Degisken Gider Kalemleri ({range.from} - {range.to})</h2>
              {variableByDesc.length === 0 ? (
                <p className="py-4 text-sm text-slate-500">Donemde degisken gider kaydi yok. (Sabit gider odemeleri bu listede sayilmaz; iki kez dusulmemesi icin.)</p>
              ) : (
                <Table
                  head={
                    <>
                      <th className="py-2 pr-3">Aciklama</th>
                      <th className="py-2 text-right">Tutar</th>
                    </>
                  }
                >
                  {variableByDesc.map(([desc, k]) => (
                    <tr key={desc}>
                      <td className="py-2 pr-3 text-slate-800">{desc}</td>
                      <td className="num py-2 text-right text-red-600">{tl(k)}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-base font-bold text-slate-900">Aylik Sabit Giderler (donem icindeki aylar)</h2>
              {fixedExpenses.length === 0 ? (
                <p className="py-4 text-sm text-slate-500">Tanimli sabit gider yok. Aylik Sabit Giderler sayfasindan ekleyin.</p>
              ) : (
                <div className="space-y-4">
                  {fixedDetail.map((m) => (
                    <div key={m.label}>
                      <p className="mb-1 text-xs font-bold uppercase text-slate-500">{m.label}</p>
                      {m.items.map((it) => (
                        <div key={it.name} className="flex items-center justify-between border-b border-slate-100 py-1.5 text-sm">
                          <span className="text-slate-700">{it.name}</span>
                          <span className="flex items-center gap-2">
                            {it.estimated ? <Badge tone="warning">Tahmini</Badge> : <Badge tone="success">Kesin</Badge>}
                            <span className="num font-semibold">{tl(it.amount)}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Son guncelleme: {dateLabel(new Date().toISOString())} · Veri kaynagi: sunucudaki profit_loss raporu (mobil uygulama ile ayni domain testleriyle dogrulanmistir).
          </p>
        </>
      ) : null}
    </>
  );
}

function Row({ label, value, strong, warn }: { label: string; value: string; strong?: boolean; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-slate-600">{label}</span>
      <span className={`num ${strong ? "font-bold text-slate-900" : "font-semibold"} ${warn ? "text-amber-700" : ""}`}>{value}</span>
    </div>
  );
}
