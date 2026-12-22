"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { friendlyError, getMyContext, type AppContext } from "@/lib/data";
import { ROLE_LABELS } from "@/lib/format";
import { Banner, Loading } from "@/components/ui";

const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("Panel context yok");
  return ctx;
}

const NAV: Array<{ href: string; label: string; roles: string[]; group: string }> = [
  { href: "/panel", label: "Ozet", roles: ["owner", "manager", "accountant"], group: "Raporlar" },
  { href: "/panel/kar-zarar", label: "Kar / Zarar", roles: ["owner", "manager", "accountant"], group: "Raporlar" },
  { href: "/panel/raporlar", label: "Satis ve Nakit Raporlari", roles: ["owner", "manager", "accountant"], group: "Raporlar" },
  { href: "/panel/sabit-giderler", label: "Aylik Sabit Giderler", roles: ["owner", "accountant"], group: "Finans" },
  { href: "/panel/kullanicilar", label: "Alt Kullanicilar", roles: ["owner"], group: "Ekip" },
  { href: "/panel/ekip-takip", label: "Ekip Takibi ve Isler", roles: ["owner", "manager", "accountant"], group: "Ekip" },
  { href: "/panel/ayarlar", label: "AI Kota ve Ayarlar", roles: ["owner", "accountant"], group: "Sistem" },
];

export function PanelShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ctx, setCtx] = useState<AppContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [noAccess, setNoAccess] = useState(false);

  const load = useCallback(async () => {
    try {
      const app = await getMyContext(await currentUserId());
      if (!app) {
        setNoAccess(true);
        return;
      }
      setCtx(app);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) {
        router.replace("/login");
        return;
      }
      void load();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (!session) router.replace("/login");
    });
    return () => sub.subscription.unsubscribe();
  }, [load, router]);

  async function logout() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  if (!isSupabaseConfigured) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Banner kind="warning">
          Web paneli yapilandirilmamis. <code>.env.local</code> dosyasina <code>NEXT_PUBLIC_SUPABASE_URL</code> ve{" "}
          <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> degerlerini ekleyin.
        </Banner>
      </div>
    );
  }

  if (loading) return <Loading text="Panel yukleniyor..." />;

  if (noAccess) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Banner kind="warning">Hesabiniz bir isletmeye bagli degil. Once mobil uygulamadan isletme olusturun (Asistan).</Banner>
        <button type="button" onClick={() => void logout()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
          Cikis yap
        </button>
      </div>
    );
  }

  if (error || !ctx) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Banner kind="danger">{error ?? "Bilgiler yuklenemedi."}</Banner>
        <button type="button" onClick={() => void load()} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
          Tekrar dene
        </button>
      </div>
    );
  }

  const role = ctx.membership.role;
  if (role === "staff") {
    return (
      <div className="mx-auto max-w-xl p-8">
        <Banner kind="info">
          Merhaba {ctx.profile?.full_name ?? ""}. Calisan rolundesiniz; web paneli yalnizca isletme sahibi, yonetici ve muhasebeci icindir.
          Gunluk isleriniz icin Asistan mobil uygulamasini kullanin.
        </Banner>
        <button type="button" onClick={() => void logout()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
          Cikis yap
        </button>
      </div>
    );
  }

  const visibleNav = NAV.filter((n) => n.roles.includes(role));
  const groups = Array.from(new Set(visibleNav.map((n) => n.group)));
  const currentAllowed = visibleNav.some((n) => pathname === n.href || (n.href !== "/panel" && pathname.startsWith(n.href)));

  return (
    <Ctx.Provider value={ctx}>
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
          <div className="border-b border-slate-200 px-5 py-4">
            <p className="text-lg font-extrabold tracking-tight text-teal-800">Asistan</p>
            <p className="mt-0.5 truncate text-xs text-slate-500">{ctx.tenant.name}</p>
          </div>
          <nav className="flex-1 space-y-4 overflow-y-auto p-3">
            {groups.map((g) => (
              <div key={g}>
                <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{g}</p>
                <div className="space-y-0.5">
                  {visibleNav
                    .filter((n) => n.group === g)
                    .map((n) => {
                      const active = pathname === n.href || (n.href !== "/panel" && pathname.startsWith(n.href));
                      return (
                        <Link
                          key={n.href}
                          href={n.href}
                          className={`block rounded-lg px-3 py-2 text-sm font-semibold ${
                            active ? "bg-teal-50 text-teal-900" : "text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {n.label}
                        </Link>
                      );
                    })}
                </div>
              </div>
            ))}
          </nav>
          <div className="border-t border-slate-200 p-4">
            <p className="text-sm font-semibold text-slate-800">{ctx.profile?.full_name ?? "Kullanici"}</p>
            <p className="text-xs text-slate-500">{ROLE_LABELS[role] ?? role}</p>
            <button type="button" onClick={() => void logout()} className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">
              Cikis yap
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden">
            <div>
              <p className="text-base font-extrabold text-teal-800">Asistan</p>
              <p className="truncate text-xs text-slate-500">{ctx.tenant.name}</p>
            </div>
            <button type="button" onClick={() => void logout()} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600">
              Cikis
            </button>
          </header>
          <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-2 md:hidden">
            {visibleNav.map((n) => {
              const active = pathname === n.href || (n.href !== "/panel" && pathname.startsWith(n.href));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${active ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-600"}`}
                >
                  {n.label}
                </Link>
              );
            })}
          </div>

          <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-8">
            {currentAllowed ? (
              children
            ) : (
              <Banner kind="warning">Bu sayfaya erisim yetkiniz yok. Soldaki menuden size uygun bir sayfa secin.</Banner>
            )}
          </main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Oturum bulunamadi");
  return data.user.id;
}
