"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/PanelShell";
import { Badge, Banner, Button, Card, Field, inputClass, PageHeader, Table } from "@/components/ui";
import { friendlyError, getQuotaInfo, updateMember, type QuotaInfo } from "@/lib/data";
import { functionsBaseUrl, supabase, supabaseAnonKey } from "@/lib/supabase";
import { dateLabel } from "@/lib/format";

type Provider = "openai" | "gemini" | "anthropic" | "deepseek" | "local";

interface Byok {
  provider: string;
  key_hint: string | null;
  is_active: boolean;
  config?: Record<string, unknown> | null;
}

interface BudgetRow {
  id: string;
  period: "daily" | "monthly";
  token_limit: number;
  is_active: boolean;
}

async function gatewayCall<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("Oturum gerekli");
  const res = await fetch(`${functionsBaseUrl}/ai-gateway`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${session.access_token}`, apikey: supabaseAnonKey },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Islem basarisiz (HTTP ${res.status})`);
  return data as unknown as T;
}

export default function SettingsPage() {
  const ctx = useApp();
  const isOwner = ctx.membership.role === "owner";
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [byok, setByok] = useState<Byok[]>([]);
  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [provider, setProvider] = useState<Provider>("openai");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [cheapModel, setCheapModel] = useState("");

  const [dailyLimit, setDailyLimit] = useState("");
  const [monthlyLimit, setMonthlyLimit] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [q, by] = await Promise.all([
        getQuotaInfo().catch(() => null),
        gatewayCall<{ credentials?: Byok[] }>("list_byok").then((r) => r.credentials ?? []).catch(() => []),
      ]);
      setQuota(q);
      setByok(by);
      const { data } = await supabase.from("ai_budgets").select("id, period, token_limit, is_active").eq("tenant_id", ctx.tenant.id);
      const rows = (data ?? []) as BudgetRow[];
      setBudgets(rows);
      const d = rows.find((r) => r.period === "daily");
      const m = rows.find((r) => r.period === "monthly");
      setDailyLimit(d ? String(d.token_limit) : "");
      setMonthlyLimit(m ? String(m.token_limit) : "");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [ctx.tenant.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveByok() {
    setError(null);
    setMsg(null);
    if (!apiKey.trim()) return setError("API anahtari gerekli.");
    if (provider === "local" && !baseUrl.trim()) return setError("Yerel saglayici icin sunucu adresi gerekli.");
    setBusy(true);
    try {
      await gatewayCall("set_byok", {
        provider,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        cheapModel: cheapModel.trim() || undefined,
      });
      setApiKey("");
      setBaseUrl("");
      setModel("");
      setCheapModel("");
      setMsg(
        `${provider} anahtari sifrelenerek kaydedildi. Bundan sonra AI istekleri uygulama kontoru yerine kendi anahtarinizla (BYOK) yapilir. Birden fazla saglayici eklerseniz hepsi sirayla denenir.`,
      );
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeByok(p: string) {
    if (!confirm(`${p} API anahtari silinsin mi? Silinince uygulama kontorune donulur.`)) return;
    setBusy(true);
    setError(null);
    try {
      await gatewayCall("delete_byok", { provider: p });
      setMsg(`${p} anahtari silindi.`);
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveBudgets() {
    setError(null);
    setMsg(null);
    setBusy(true);
    try {
      const upserts: Array<Record<string, unknown>> = [];
      if (dailyLimit.trim()) {
        const n = Number(dailyLimit);
        if (!Number.isFinite(n) || n <= 0) throw new Error("Gunluk token limiti gecerli bir sayi olmali.");
        upserts.push({ tenant_id: ctx.tenant.id, period: "daily", token_limit: Math.round(n), is_active: true, updated_by: ctx.userId });
      }
      if (monthlyLimit.trim()) {
        const n = Number(monthlyLimit);
        if (!Number.isFinite(n) || n <= 0) throw new Error("Aylik token limiti gecerli bir sayi olmali.");
        upserts.push({ tenant_id: ctx.tenant.id, period: "monthly", token_limit: Math.round(n), is_active: true, updated_by: ctx.userId });
      }
      if (upserts.length) {
        const { error } = await supabase.from("ai_budgets").upsert(upserts, { onConflict: "tenant_id,period" });
        if (error) throw new Error(error.message);
      }
      setMsg("Token butceleri guncellendi. %80'de uyari, %100'de uygulama kontoru durur.");
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function makeManagerSelf() {
    if (!confirm("Muhasebeci hesabini aktif kullanicilara cevirmek istiyorsunuz?")) return;
    setError(null);
    try {
      await updateMember(ctx.membership.id, { role: "manager" });
      setMsg("Rolunuz degistirildi. Sayfayi yenileyin.");
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  return (
    <>
      <PageHeader title="AI Kota ve Ayarlar" subtitle="Yapay zeka kullaniminiz, token butceleri, kendi API anahtarlariniz (BYOK) ve isletme bilgileri" />

      {msg ? <Banner kind="success">{msg}</Banner> : null}
      {error ? <Banner kind="danger">{error}</Banner> : null}

      {loading ? <div className="py-10 text-center text-sm text-slate-500">Yukleniyor...</div> : null}

      {!loading ? (
        <>
          <Card className="mb-6">
            <h2 className="mb-3 text-base font-bold text-slate-900">Isletme</h2>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                <span className="text-slate-500">Isletme adi: </span>
                <b>{ctx.tenant.name}</b>
              </p>
              <p>
                <span className="text-slate-500">Telefon: </span>
                <b>{ctx.tenant.phone ?? "-"}</b>
              </p>
              <p>
                <span className="text-slate-500">Adres: </span>
                <b>{ctx.tenant.address ?? "-"}</b>
              </p>
              <p>
                <span className="text-slate-500">Varsayilan odeme vadesi: </span>
                <b>{ctx.tenant.default_payment_term_days} gun</b>
              </p>
              <p>
                <span className="text-slate-500">Sizin rolunuz: </span>
                <b>{ctx.membership.role}</b>
              </p>
            </div>
            <p className="mt-3 text-xs text-slate-500">Isletme bilgilerini mobil uygulamadaki Ayarlar bolumunden (isletme sahibi) guncelleyebilirsiniz.</p>
            {ctx.membership.role === "accountant" ? (
              <div className="mt-3">
                <Button variant="ghost" onClick={() => void makeManagerSelf()}>
                  Muhasebeci hesabini yoneticiye cevir (gecici)
                </Button>
              </div>
            ) : null}
          </Card>

          <Card className="mb-6">
            <h2 className="mb-3 text-base font-bold text-slate-900">Kullanim ve Kota</h2>
            {quota ? (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Bugun kullanilan</p>
                    <p className="num mt-1 text-xl font-bold">{quota.usedToday.toLocaleString("tr-TR")} token</p>
                    <p className="text-xs text-slate-500">Gunluk limit: {quota.limits.daily ? `${quota.limits.daily.toLocaleString("tr-TR")} (%${quota.dailyPct ?? 0})` : "tanimsiz"}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Bu ay kullanilan</p>
                    <p className="num mt-1 text-xl font-bold">{quota.usedMonth.toLocaleString("tr-TR")} token</p>
                    <p className="text-xs text-slate-500">Aylik limit: {quota.limits.monthly ? `${quota.limits.monthly.toLocaleString("tr-TR")} (%${quota.monthlyPct ?? 0})` : "tanimsiz"}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Durum</p>
                    <div className="mt-2">
                      <Badge tone={quota.level === "ok" ? "success" : quota.level === "warning" ? "warning" : "danger"}>
                        {quota.level === "ok" ? "Normal" : quota.level === "warning" ? "%80 esigi asildi" : "Limit doldu - komutlar durur"}
                      </Badge>
                    </div>
                    {quota.providerQuota?.remaining_quota ? (
                      <p className="mt-2 text-xs text-slate-500">
                        Saglayici: {quota.providerQuota.provider} ({quota.providerQuota.model}) · kalan token:{" "}
                        {String((quota.providerQuota.remaining_quota as { remainingTokens?: number }).remainingTokens ?? "-")} · {dateLabel(quota.providerQuota.created_at)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  Uygulama kontoru kullanimda gunluk/aylik token butcesi dolunca asistan komutlari durur ve mobilde uyari gonderilir. Kendi API anahtarinizi (BYOK) tanimlarsaniz bu butce uygulanmaz; gider saglayici hesabinizdan yansir.
                </p>
                {isOwner ? (
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <Field label="Gunluk token limiti">
                      <input className={inputClass} value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} inputMode="numeric" placeholder="Ornek: 50000" />
                    </Field>
                    <Field label="Aylik token limiti">
                      <input className={inputClass} value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} inputMode="numeric" placeholder="Ornek: 1000000" />
                    </Field>
                    <Button onClick={() => void saveBudgets()} disabled={busy}>
                      Butceleri Kaydet
                    </Button>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">Butceleri yalnizca isletme sahibi degistirebilir. {budgets.length ? `Tanimli butce: ${budgets.map((b) => `${b.period === "daily" ? "gunluk" : "aylik"} ${b.token_limit.toLocaleString("tr-TR")}`).join(", ")}` : ""}</p>
                )}
              </>
            ) : (
              <Banner kind="warning">
                Kota bilgisi alinamadi. AI gateway Edge Function deploy edilmemis veya oturum/yetki sorunu olabilir. Mobil uygulamadaki Ayarlar bolumunden de kota takip edilebilir.
              </Banner>
            )}
          </Card>

          <Card>
            <h2 className="mb-2 text-base font-bold text-slate-900">Kendi API Anahtarlariniz (BYOK)</h2>
            <p className="mb-4 text-sm text-slate-600">
              OpenAI, Gemini, Anthropic, DeepSeek veya OpenAI uyumlu yerel model (Ollama, vLLM vb.) anahtarinizi ekleyebilirsiniz.
              Anahtarlar AES-GCM ile sifrelenir; panel ve mobil uygulama anahtarin tamamini hicbir zaman goremez (yalnizca son 4 hane).
            </p>

            {byok.length > 0 ? (
              <Table
                head={
                  <>
                    <th className="py-2 pr-3">Saglayici</th>
                    <th className="py-2 pr-3">Anahtar</th>
                    <th className="py-2 pr-3">Model Ayarlari</th>
                    <th className="py-2">Islem</th>
                  </>
                }
              >
                {byok.map((b) => (
                  <tr key={b.provider}>
                    <td className="py-2 pr-3 font-semibold text-slate-800">{b.provider}</td>
                    <td className="py-2 pr-3 font-mono text-xs text-slate-600">{b.key_hint ?? "****"}</td>
                    <td className="py-2 pr-3 text-xs text-slate-600">
                      {b.config?.model ? `Model: ${String(b.config.model)}` : "Varsayilan model"}
                      {b.config?.cheap_model ? ` · Ucuz model: ${String(b.config.cheap_model)}` : ""}
                      {b.config?.base_url ? ` · Adres: ${String(b.config.base_url)}` : ""}
                    </td>
                    <td className="py-2">
                      {isOwner ? (
                        <Button variant="ghost" className="!px-2 !py-1 !text-xs !text-red-600" onClick={() => void removeByok(b.provider)} disabled={busy}>
                          Sil
                        </Button>
                      ) : (
                        <Badge tone="info">Salt okunur</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            ) : (
              <p className="mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Henuz BYOK anahtari yok; istekler uygulama kontoru (sunucudaki varsayilan saglayicilar) ile yapiliyor.</p>
            )}

            {isOwner ? (
              <div className="mt-4 space-y-3 rounded-xl border border-slate-200 p-4">
                <p className="text-sm font-bold text-slate-800">Anahtar Ekle / Guncelle</p>
                <Field label="Saglayici">
                  <select className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
                    <option value="openai">OpenAI</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="anthropic">Anthropic (Claude)</option>
                    <option value="deepseek">DeepSeek</option>
                    <option value="local">Yerel / OpenAI uyumlu uc nokta</option>
                  </select>
                </Field>
                <Field label="API anahtari">
                  <input className={inputClass} type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." autoComplete="off" />
                </Field>
                {provider === "local" ? (
                  <Field label="Sunucu adresi (baseUrl)" hint="Ornek: http://192.168.1.10:11434/v1">
                    <input className={inputClass} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
                  </Field>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Guclu model (opsiyonel)" hint="Komut anlama ve yanitlar icin">
                    <input className={inputClass} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Ornek: gpt-4o" />
                  </Field>
                  <Field label="Ucuz/hizli model (opsiyonel)" hint="Ozet, brifing ve oneriler icin">
                    <input className={inputClass} value={cheapModel} onChange={(e) => setCheapModel(e.target.value)} placeholder="Ornek: gpt-4o-mini" />
                  </Field>
                </div>
                <Button onClick={() => void saveByok()} disabled={busy}>
                  {busy ? "Kaydediliyor..." : "Sifrelenmis olarak kaydet"}
                </Button>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">BYOK anahtarlarini yalnizca isletme sahibi ekleyip silebilir.</p>
            )}
          </Card>
        </>
      ) : null}
    </>
  );
}
