"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Empty, Field, inputClass, Modal, PageHeader, Table } from "@/components/ui";
import {
  friendlyError,
  inviteMember,
  listMembers,
  removeMember,
  updateMember,
  type MemberRow,
  type Role,
} from "@/lib/data";
import { dateLabel, kurusToInput, parseTlToKurus, ROLE_LABELS, tl } from "@/lib/format";

export default function UsersPage() {
  const ctx = useApp();
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [invEmail, setInvEmail] = useState("");
  const [invPhone, setInvPhone] = useState("");
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<Role>("staff");
  const [invLimit, setInvLimit] = useState("");
  const [invCancelOwn, setInvCancelOwn] = useState(false);

  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [edRole, setEdRole] = useState<Role>("staff");
  const [edLimit, setEdLimit] = useState("");
  const [edCancelOwn, setEdCancelOwn] = useState(false);
  const [edActive, setEdActive] = useState(true);

  const load = useCallback(async () => {
    try {
      setMembers(await listMembers(ctx.tenant.id));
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

  async function invite() {
    setError(null);
    setMsg(null);
    if (!invEmail.trim() && !invPhone.trim()) return setError("E-posta veya telefon gerekli.");
    setBusy(true);
    try {
      const limitKurus = invRole === "staff" && invLimit.trim() ? parseTlToKurus(invLimit) : null;
      if (limitKurus != null && (!Number.isFinite(limitKurus) || limitKurus <= 0)) throw new Error("Islem limiti gecerli bir tutar olmali.");
      await inviteMember({
        email: invEmail.trim() || undefined,
        phone: invPhone.trim() || undefined,
        fullName: invName.trim() || undefined,
        role: invRole,
        maxTransactionKurus: limitKurus,
        canCancelOwn: invCancelOwn,
      });
      setInviteOpen(false);
      setInvEmail("");
      setInvPhone("");
      setInvName("");
      setInvRole("staff");
      setInvLimit("");
      setInvCancelOwn(false);
      setMsg("Kullanici eklendi. Giris icin mobil uygulamada e-posta/telefon ile dogrulama kodu isteyin; web girisi icin e-posta kullanmalidir.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  function openEdit(m: MemberRow) {
    setEditing(m);
    setEdRole(m.role);
    setEdLimit(m.max_transaction_kurus != null ? kurusToInput(m.max_transaction_kurus) : "");
    setEdCancelOwn(m.can_cancel_own);
    setEdActive(m.is_active);
  }

  async function saveEdit() {
    if (!editing) return;
    setError(null);
    setBusy(true);
    try {
      const limitKurus = edRole === "staff" && edLimit.trim() ? parseTlToKurus(edLimit) : null;
      if (limitKurus != null && (!Number.isFinite(limitKurus) || limitKurus <= 0)) throw new Error("Islem limiti gecerli bir tutar olmali.");
      if (editing.user_id === ctx.userId && (edRole !== "owner" || !edActive)) {
        throw new Error("Kendi sahiplik rolunuzu degistiremez veya kendinizi pasife alamazsiniz.");
      }
      await updateMember(editing.id, {
        role: edRole,
        max_transaction_kurus: limitKurus,
        can_cancel_own: edRole === "staff" ? edCancelOwn : false,
        is_active: edActive,
      });
      setEditing(null);
      setMsg("Kullanici bilgileri guncellendi.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(m: MemberRow) {
    setError(null);
    setBusy(true);
    try {
      if (m.user_id === ctx.userId) throw new Error("Kendinizi pasife alamazsiniz.");
      await updateMember(m.id, { is_active: !m.is_active });
      setMsg(m.is_active ? "Kullanici pasife alindi; uygulamaya erisemez." : "Kullanici yeniden aktiflestirildi.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: MemberRow) {
    if (m.user_id === ctx.userId) {
      setError("Kendinizi ekipten cikaramazsiniz.");
      return;
    }
    if (!confirm(`${m.profile?.full_name ?? "Bu kullanici"} ekipten tamamen cikarilsin mi? Gecmis islemleri kayitli kalir.`)) return;
    setError(null);
    setBusy(true);
    try {
      await removeMember(m.id);
      setMsg("Kullanici ekipten cikarildi.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="py-10 text-center text-sm text-slate-500">Yukleniyor...</div>;

  return (
    <>
      <PageHeader
        title="Alt Kullanicilar"
        subtitle="Calisanlarinizi (cirak, kalfa, kasiyer) ekleyin; gorevlerini, yaptiklari isleri ve aldiklari paralari takip edin. Sabit giderler ve kar/zarar raporlarina erisemezler."
        actions={<Button onClick={() => { setError(null); setInviteOpen(true); }}>+ Kullanici Ekle</Button>}
      />

      {msg ? <Banner kind="success">{msg}</Banner> : null}
      {error ? <Banner kind="danger">{error}</Banner> : null}

      <Card className="mb-6">
        <h2 className="mb-2 text-base font-bold text-slate-900">Rol Yetkileri</h2>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-bold text-slate-800">Calisan (staff)</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              Yeni musteri ekler, is acar/tamamlar, satis-tahsilat-gider girer, stok gorur. Kar/maliyet, sabit gider ve raporlari goremez.
              Istege bagli islem limiti ve kendi kaydini iptal yetkisi verilebilir. Mobil uygulamada yalnizca kendi islem/islerini gorur.
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-bold text-slate-800">Yonetici (manager)</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              Raporlari gorur, urun/hizmet ve stok yonetir, tum isleri gorur. Sabit giderleri yalnizca isletme sahibi gunceller.
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-bold text-slate-800">Muhasebeci (accountant)</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              Tum raporlari, sabit giderleri (salt okunur), islem gecmisini ve denetim kayitlarini gorur. Hicbir veriyi degistiremez.
            </p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-bold text-slate-800">Isletme Sahibi (owner)</p>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              Her seye erisir; sabit giderleri ve alt kullanicilari yalnizca o yonetir.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        {members.length === 0 ? (
          <Empty title="Ekip uyesi bulunamadi" />
        ) : (
          <Table
            head={
              <>
                <th className="py-2 pr-3">Kullanici</th>
                <th className="py-2 pr-3">Rol</th>
                <th className="py-2 pr-3">Izinler</th>
                <th className="py-2 pr-3">Durum</th>
                <th className="py-2 pr-3">Eklendigi tarih</th>
                <th className="py-2">Islem</th>
              </>
            }
          >
            {members.map((m) => (
              <tr key={m.id}>
                <td className="py-3 pr-3">
                  <p className="font-semibold text-slate-800">
                    {m.profile?.full_name || (m.user_id === ctx.userId ? "Ben (sahip)" : "Isimsiz kullanici")}
                  </p>
                  <p className="text-xs text-slate-500">{m.profile?.phone ?? m.user_id.slice(0, 8)}</p>
                </td>
                <td className="py-3 pr-3">
                  <Badge tone={m.role === "owner" ? "info" : m.role === "staff" ? "neutral" : m.role === "accountant" ? "warning" : "success"}>
                    {ROLE_LABELS[m.role] ?? m.role}
                  </Badge>
                </td>
                <td className="py-3 pr-3 text-xs text-slate-600">
                  {m.role === "staff" ? (
                    <>
                      {m.max_transaction_kurus != null ? <p>Islem limiti: {tl(m.max_transaction_kurus)}</p> : <p>Islem limiti: sinirsiz</p>}
                      <p>Kendi kaydini iptal: {m.can_cancel_own ? "acik" : "kapali"}</p>
                    </>
                  ) : (
                    "-"
                  )}
                </td>
                <td className="py-3 pr-3">{m.is_active ? <Badge tone="success">Aktif</Badge> : <Badge tone="danger">Pasif</Badge>}</td>
                <td className="py-3 pr-3 text-xs text-slate-500">{dateLabel(m.created_at)}</td>
                <td className="py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="secondary" className="!px-2 !py-1 !text-xs" onClick={() => openEdit(m)}>
                      Duzenle
                    </Button>
                    {m.user_id !== ctx.userId ? (
                      <>
                        <Button variant="ghost" className="!px-2 !py-1 !text-xs" onClick={() => void toggleActive(m)} disabled={busy}>
                          {m.is_active ? "Pasife Al" : "Aktiflestir"}
                        </Button>
                        <Button variant="ghost" className="!px-2 !py-1 !text-xs !text-red-600" onClick={() => void remove(m)} disabled={busy}>
                          Cikar
                        </Button>
                      </>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={inviteOpen} title="Yeni Kullanici Ekle" onClose={() => setInviteOpen(false)}>
        <div className="space-y-3">
          {error ? <Banner kind="danger">{error}</Banner> : null}
          <Field label="Ad Soyad">
            <input className={inputClass} value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Ornek: Ali Usta" />
          </Field>
          <Field label="Telefon (mobil giris icin)" hint="Ornek: 0532 123 45 67">
            <input className={inputClass} value={invPhone} onChange={(e) => setInvPhone(e.target.value)} inputMode="tel" />
          </Field>
          <Field label="E-posta (web girisi ve yedek giris icin, opsiyonel)">
            <input className={inputClass} value={invEmail} onChange={(e) => setInvEmail(e.target.value)} type="email" />
          </Field>
          <Field label="Rol">
            <select className={inputClass} value={invRole} onChange={(e) => setInvRole(e.target.value as Role)}>
              <option value="staff">Calisan (alt kullanici)</option>
              <option value="manager">Yonetici</option>
              <option value="accountant">Muhasebeci (salt okunur)</option>
            </select>
          </Field>
          {invRole === "staff" ? (
            <>
              <Field label="Islem basina ust limit (TL, bos = sinirsiz)" hint="Bu tutari asan satis/tahsilat/gider giremez. Ornek: 5000">
                <input className={inputClass} value={invLimit} onChange={(e) => setInvLimit(e.target.value)} inputMode="decimal" />
              </Field>
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input type="checkbox" checked={invCancelOwn} onChange={(e) => setInvCancelOwn(e.target.checked)} />
                Kendi girdigi islemleri iptal edebilsin
              </label>
            </>
          ) : null}
          <Button className="w-full" onClick={() => void invite()} disabled={busy}>
            {busy ? "Ekleniyor..." : "Kullaniciyi ekle"}
          </Button>
          <p className="text-xs leading-5 text-slate-500">
            Kullanici sifre almaz: mobil uygulamada kayitli telefon/e-posta ile tek kullanimlik kod isteyerek giris yapar. Uygulama izinleri ve KVKK bilgilendirmesi girisinde gosterilir.
          </p>
        </div>
      </Modal>

      <Modal open={editing != null} title="Kullaniciyi Duzenle" onClose={() => setEditing(null)}>
        {editing ? (
          <div className="space-y-3">
            {error ? <Banner kind="danger">{error}</Banner> : null}
            <p className="text-sm font-semibold text-slate-800">{editing.profile?.full_name || "Kullanici"}</p>
            <Field label="Rol">
              <select className={inputClass} value={edRole} onChange={(e) => setEdRole(e.target.value as Role)} disabled={editing.user_id === ctx.userId}>
                <option value="staff">Calisan</option>
                <option value="manager">Yonetici</option>
                <option value="accountant">Muhasebeci</option>
                <option value="owner">Isletme Sahibi</option>
              </select>
            </Field>
            {edRole === "staff" ? (
              <>
                <Field label="Islem basina ust limit (TL, bos = sinirsiz)">
                  <input className={inputClass} value={edLimit} onChange={(e) => setEdLimit(e.target.value)} inputMode="decimal" />
                </Field>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <input type="checkbox" checked={edCancelOwn} onChange={(e) => setEdCancelOwn(e.target.checked)} />
                  Kendi girdigi islemleri iptal edebilsin
                </label>
              </>
            ) : null}
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <input type="checkbox" checked={edActive} onChange={(e) => setEdActive(e.target.checked)} disabled={editing.user_id === ctx.userId} />
              Aktif (pasife alinirsa uygulamaya giris yapamaz)
            </label>
            <Button className="w-full" onClick={() => void saveEdit()} disabled={busy}>
              {busy ? "Kaydediliyor..." : "Kaydet"}
            </Button>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
