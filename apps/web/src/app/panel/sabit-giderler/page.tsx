"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Empty, Field, inputClass, Modal, PageHeader, Stat, Table } from "@/components/ui";
import {
  confirmFixedPeriods,
  createFixedExpense,
  ensureFixedPeriods,
  friendlyError,
  listFixedExpenses,
  listFixedPeriods,
  updateFixedExpense,
  updateFixedPeriod,
  type FixedExpenseRow,
  type FixedPeriodRow,
} from "@/lib/data";
import { kurusToInput, parseTlToKurus, tl, todayStr } from "@/lib/format";

const MONTHS = ["Ocak", "Subat", "Mart", "Nisan", "Mayis", "Haziran", "Temmuz", "Agustos", "Eylul", "Ekim", "Kasim", "Aralik"];

export default function FixedExpensesPage() {
  const ctx = useApp();
  const isOwner = ctx.membership.role === "owner";
  const today = todayStr();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));

  const [expenses, setExpenses] = useState<FixedExpenseRow[]>([]);
  const [periods, setPeriods] = useState<FixedPeriodRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("Kira");
  const [newAmount, setNewAmount] = useState("");
  const [newDueDay, setNewDueDay] = useState("");
  const [newNotes, setNewNotes] = useState("");

  const [editId, setEditId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editNote, setEditNote] = useState("");

  const [expenseEdit, setExpenseEdit] = useState<FixedExpenseRow | null>(null);
  const [feName, setFeName] = useState("");
  const [feCategory, setFeCategory] = useState("");
  const [feAmount, setFeAmount] = useState("");
  const [feDueDay, setFeDueDay] = useState("");
  const [feActive, setFeActive] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isOwner) {
        await ensureFixedPeriods(ctx.tenant.id, year, month);
      }
      const [exps, pers] = await Promise.all([listFixedExpenses(ctx.tenant.id), listFixedPeriods(ctx.tenant.id, year, month)]);
      setExpenses(exps);
      setPeriods(pers);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id, isOwner, year, month]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    return expenses.map((fe) => ({
      expense: fe,
      period: periods.find((p) => p.fixed_expense_id === fe.id) ?? null,
    }));
  }, [expenses, periods]);

  const totals = useMemo(() => {
    let confirmed = 0;
    let estimated = 0;
    for (const r of rows) {
      if (!r.expense.is_active && !r.period) continue;
      const amount = r.period?.amount_kurus ?? r.expense.amount_kurus;
      if (r.period?.status === "confirmed") confirmed += amount;
      else estimated += amount;
    }
    return { confirmed, estimated, total: confirmed + estimated };
  }, [rows]);

  const draftCount = rows.filter((r) => r.expense.is_active && r.period?.status !== "confirmed").length;

  function prevMonth() {
    if (month === 1) {
      setMonth(12);
      setYear(year - 1);
    } else setMonth(month - 1);
  }
  function nextMonth() {
    if (month === 12) {
      setMonth(1);
      setYear(year + 1);
    } else setMonth(month + 1);
  }

  async function addExpense() {
    const amount = parseTlToKurus(newAmount);
    if (newName.trim().length < 2) return setError("Gider adi gerekli.");
    if (!Number.isFinite(amount) || amount <= 0) return setError("Gecerli bir tutar girin.");
    const due = newDueDay.trim() ? Number(newDueDay) : null;
    if (due != null && (due < 1 || due > 31)) return setError("Odeme gunu 1-31 arasinda olmali.");
    setBusy(true);
    setError(null);
    try {
      await createFixedExpense({
        tenantId: ctx.tenant.id,
        userId: ctx.userId,
        name: newName,
        category: newCategory,
        amountKurus: amount,
        dueDay: due,
        notes: newNotes,
      });
      setAddOpen(false);
      setNewName("");
      setNewAmount("");
      setNewDueDay("");
      setNewNotes("");
      setMsg("Sabit gider eklendi. Bu ay icin taslak olarak listelenecek.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function savePeriod() {
    if (!editId) return;
    const amount = parseTlToKurus(editAmount);
    if (!Number.isFinite(amount) || amount < 0) return setError("Gecerli bir tutar girin.");
    setBusy(true);
    setError(null);
    try {
      await updateFixedPeriod(editId, amount, editNote.trim() || null);
      setEditId(null);
      setMsg("Donem tutari guncellendi (taslak). Onaylayinca kesinlesir.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAll() {
    setBusy(true);
    setError(null);
    try {
      const n = await confirmFixedPeriods(ctx.tenant.id, year, month, null);
      setMsg(`${n} kalem onaylandi. ${MONTHS[month - 1]} ${year} sabit giderleri artik kesin tutar olarak kullanilacak.`);
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmOne(fixedExpenseId: string) {
    setBusy(true);
    setError(null);
    try {
      await confirmFixedPeriods(ctx.tenant.id, year, month, fixedExpenseId);
      setMsg("Kalem onaylandi.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  function openExpenseEdit(fe: FixedExpenseRow) {
    setExpenseEdit(fe);
    setFeName(fe.name);
    setFeCategory(fe.category);
    setFeAmount(kurusToInput(fe.amount_kurus));
    setFeDueDay(fe.due_day != null ? String(fe.due_day) : "");
    setFeActive(fe.is_active);
  }

  async function saveExpenseEdit() {
    if (!expenseEdit) return;
    const amount = parseTlToKurus(feAmount);
    if (feName.trim().length < 2) return setError("Gider adi gerekli.");
    if (!Number.isFinite(amount) || amount <= 0) return setError("Gecerli bir tutar girin.");
    setBusy(true);
    setError(null);
    try {
      await updateFixedExpense(expenseEdit.id, {
        name: feName.trim(),
        category: feCategory.trim() || "Diger",
        amount_kurus: amount,
        due_day: feDueDay.trim() ? Number(feDueDay) : null,
        is_active: feActive,
      });
      setExpenseEdit(null);
      setMsg("Sabit gider tanimi guncellendi. Yeni tutar, donem onaylanana kadar mevcut ayin taslagina yansimaz; donem tutarini ayrica duzenleyin.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Aylik Sabit Giderler"
        subtitle="Kira, personel, elektrik, internet, vergi gibi her ay tekrarlayan giderler. Ay basinda onceki tutarlar taslak olarak gelir; siz guncelleyip onaylarsiniz."
        actions={
          isOwner ? (
            <Button onClick={() => { setError(null); setAddOpen(true); }}>+ Sabit Gider Ekle</Button>
          ) : (
            <Badge tone="info">Salt okunur (Muhasebeci)</Badge>
          )
        }
      />

      {msg ? <Banner kind="success">{msg}</Banner> : null}
      {error ? <Banner kind="danger">{error}</Banner> : null}

      <Card className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={prevMonth}>
              ← Onceki Ay
            </Button>
            <span className="min-w-36 text-center text-base font-bold text-slate-900">
              {MONTHS[month - 1]} {year}
            </span>
            <Button variant="secondary" onClick={nextMonth}>
              Sonraki Ay →
            </Button>
          </div>
          {isOwner && draftCount > 0 ? (
            <Button onClick={() => void confirmAll()} disabled={busy}>
              Bu Ayi Onayla ({draftCount} taslak)
            </Button>
          ) : null}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Onaylanan ayin tutarlari kesinlesir. Sonraki aylarda tutar degismediyse ayni tutar taslak olarak kopyalanir; sadece degisen kalemleri duzenleyip onaylamaniz yeterlidir.
        </p>
      </Card>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Kesinlesen Sabit Gider" value={tl(totals.confirmed)} tone="good" hint="Onaylanmis kalemler" />
        <Stat label="Tahmini Sabit Gider" value={tl(totals.estimated)} tone={totals.estimated > 0 ? "warn" : "default"} hint="Taslak veya henuz donemi olmayan" />
        <Stat label="Toplam Aylik Sabit Gider" value={tl(totals.total)} hint={`${MONTHS[month - 1]} ${year}`} />
      </div>

      <Card>
        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Yukleniyor...</div>
        ) : rows.length === 0 ? (
          <Empty title="Henuz sabit gider tanimli degil" hint="Ornek: Kira 15.000 TL, Elektrik 2.500 TL, Usta maasi 20.000 TL." />
        ) : (
          <Table
            head={
              <>
                <th className="py-2 pr-3">Gider</th>
                <th className="py-2 pr-3">Kategori</th>
                <th className="py-2 pr-3 text-right">Bu Ay Tutar</th>
                <th className="py-2 pr-3 text-right">Tanimli Tutar</th>
                <th className="py-2 pr-3">Odeme Gunu</th>
                <th className="py-2 pr-3">Durum</th>
                {isOwner ? <th className="py-2">Islem</th> : null}
              </>
            }
          >
            {rows.map(({ expense, period }) => {
              const amount = period?.amount_kurus ?? expense.amount_kurus;
              const confirmed = period?.status === "confirmed";
              return (
                <tr key={expense.id} className={!expense.is_active ? "opacity-50" : ""}>
                  <td className="py-2 pr-3 font-semibold text-slate-800">
                    {expense.name}
                    {!expense.is_active ? <span className="ml-2 text-xs text-slate-500">(pasif)</span> : null}
                    {period?.note ? <p className="text-[11px] font-normal text-slate-500">{period.note}</p> : null}
                  </td>
                  <td className="py-2 pr-3 text-slate-600">{expense.category}</td>
                  <td className="num py-2 pr-3 text-right font-bold">{tl(amount)}</td>
                  <td className="num py-2 pr-3 text-right text-slate-500">{tl(expense.amount_kurus)}</td>
                  <td className="py-2 pr-3 text-slate-600">{expense.due_day ?? "-"}</td>
                  <td className="py-2 pr-3">
                    {!expense.is_active && !period ? (
                      <Badge>Donem yok</Badge>
                    ) : confirmed ? (
                      <Badge tone="success">Kesin</Badge>
                    ) : (
                      <Badge tone="warning">Taslak / Tahmini</Badge>
                    )}
                  </td>
                  {isOwner ? (
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1.5">
                        {period ? (
                          <Button
                            variant="secondary"
                            className="!px-2 !py-1 !text-xs"
                            onClick={() => {
                              setEditId(period.id);
                              setEditAmount(kurusToInput(period.amount_kurus));
                              setEditNote(period.note ?? "");
                            }}
                          >
                            Tutar Duzenle
                          </Button>
                        ) : null}
                        {period && !confirmed ? (
                          <Button variant="primary" className="!px-2 !py-1 !text-xs" onClick={() => void confirmOne(expense.id)} disabled={busy}>
                            Onayla
                          </Button>
                        ) : null}
                        <Button variant="ghost" className="!px-2 !py-1 !text-xs" onClick={() => openExpenseEdit(expense)}>
                          Tanim
                        </Button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {/* Yeni gider */}
      <Modal open={addOpen} title="Yeni Sabit Gider" onClose={() => setAddOpen(false)}>
        <div className="space-y-3">
          <Field label="Gider adi">
            <input className={inputClass} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ornek: Dukkan Kirasi" />
          </Field>
          <Field label="Kategori">
            <select className={inputClass} value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
              {["Kira", "Personel", "Elektrik/Su/Dogalgaz", "Internet/Telefon", "Vergi/SGK", "Abonelik", "Bakim/Onarim", "Diger"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Aylik tutar (TL)">
            <input className={inputClass} value={newAmount} onChange={(e) => setNewAmount(e.target.value)} placeholder="15000" inputMode="decimal" />
          </Field>
          <Field label="Odeme gunu (opsiyonel, 1-31)">
            <input className={inputClass} value={newDueDay} onChange={(e) => setNewDueDay(e.target.value)} placeholder="5" inputMode="numeric" />
          </Field>
          <Field label="Not (opsiyonel)">
            <input className={inputClass} value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
          </Field>
          <Button className="w-full" onClick={() => void addExpense()} disabled={busy}>
            {busy ? "Kaydediliyor..." : "Sabit gideri ekle"}
          </Button>
        </div>
      </Modal>

      {/* Donem tutar duzenle */}
      <Modal open={editId != null} title={`${MONTHS[month - 1]} ${year} Tutarini Duzenle`} onClose={() => setEditId(null)}>
        <div className="space-y-3">
          <Banner kind="info">Kaydettiginizde donem yeniden taslak (tahmini) olur. Onaylayinca kar/zarar raporunda kesin tutar sayilir.</Banner>
          <Field label="Bu ay tutar (TL)">
            <input className={inputClass} value={editAmount} onChange={(e) => setEditAmount(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Not (opsiyonel)">
            <input className={inputClass} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="Ornek: kira zamlandi" />
          </Field>
          <Button className="w-full" onClick={() => void savePeriod()} disabled={busy}>
            {busy ? "Kaydediliyor..." : "Kaydet"}
          </Button>
        </div>
      </Modal>

      {/* Tanim duzenle */}
      <Modal open={expenseEdit != null} title="Sabit Gider Tanimi" onClose={() => setExpenseEdit(null)}>
        <div className="space-y-3">
          <Field label="Gider adi">
            <input className={inputClass} value={feName} onChange={(e) => setFeName(e.target.value)} />
          </Field>
          <Field label="Kategori">
            <input className={inputClass} value={feCategory} onChange={(e) => setFeCategory(e.target.value)} />
          </Field>
          <Field label="Varsayilan aylik tutar (TL)">
            <input className={inputClass} value={feAmount} onChange={(e) => setFeAmount(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Odeme gunu">
            <input className={inputClass} value={feDueDay} onChange={(e) => setFeDueDay(e.target.value)} inputMode="numeric" />
          </Field>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={feActive} onChange={(e) => setFeActive(e.target.checked)} />
            Aktif (sonraki aylarda listelensin)
          </label>
          <Button className="w-full" onClick={() => void saveExpenseEdit()} disabled={busy}>
            {busy ? "Kaydediliyor..." : "Tanimi kaydet"}
          </Button>
        </div>
      </Modal>
    </>
  );
}
