"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithEmailOtp, verifyEmailOtp, friendlyError } from "@/lib/data";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Banner, Button, Field, inputClass } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) router.replace("/panel");
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) router.replace("/panel");
    });
    return () => sub.subscription.unsubscribe();
  }, [router]);

  async function send() {
    setError(null);
    if (!email.includes("@")) {
      setError("Gecerli bir e-posta adresi girin.");
      return;
    }
    setBusy(true);
    try {
      await signInWithEmailOtp(email);
      setSent(true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError(null);
    if (code.trim().length < 6) {
      setError("E-postaniza gelen 6 haneli kodu girin (veya baglantiya tiklayip bu sayfaya donun).");
      return;
    }
    setBusy(true);
    try {
      await verifyEmailOtp(email, code);
      router.replace("/panel");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-3xl font-extrabold tracking-tight text-teal-700">Asistan</p>
        <p className="mt-1 text-sm text-slate-500">Isletme paneli - sahip, yonetici ve muhasebeci girisi</p>

        <div className="mt-6 space-y-4">
          {!isSupabaseConfigured ? (
            <Banner kind="warning">
              Supabase yapilandirmasi eksik. <code>.env.local</code> dosyasini doldurun.
            </Banner>
          ) : null}
          {error ? <Banner kind="danger">{error}</Banner> : null}

          <Field label="E-posta (isletme sahibi hesabi)">
            <input className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="ornek@eposta.com" autoComplete="email" />
          </Field>
          {!sent ? (
            <Button onClick={() => void send()} disabled={busy || !isSupabaseConfigured} className="w-full">
              {busy ? "Gonderiliyor..." : "Giris kodu gonder"}
            </Button>
          ) : (
            <>
              <Banner kind="success">
                {email} adresine giris baglantisi gonderildi. E-postadaki baglantiya tiklayin; bu sekmeye otomatik giris yapilir. Ayrica
                kod da geldiyse asagiya girebilirsiniz.
              </Banner>
              <Field label="Dogrulama kodu (geldiyse)">
                <input className={inputClass} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={8} placeholder="123456" />
              </Field>
              <Button onClick={() => void verify()} disabled={busy} className="w-full">
                {busy ? "Dogrulaniyor..." : "Kod ile giris yap"}
              </Button>
              <button type="button" className="w-full text-xs font-semibold text-teal-700" onClick={() => { setSent(false); setCode(""); setError(null); }}>
                E-postayi degistir
              </button>
            </>
          )}
          <p className="text-xs leading-5 text-slate-500">
            Not: Mobil uygulamada telefon veya e-posta ile giris yapabilirsiniz. Web panel icin davet edildiginiz e-posta adresini kullanin.
            Sorun yasarsaniz isletme sahibinden sizi ekip listesinden duzenlemesini isteyin.
          </p>
        </div>
      </div>
    </div>
  );
}
