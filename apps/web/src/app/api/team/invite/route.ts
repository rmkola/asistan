import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const ALLOWED_ROLES = ["manager", "staff", "accountant"];

export async function POST(req: Request) {
  try {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
      return NextResponse.json({ error: "Sunucu yapilandirmasi eksik (SUPABASE_SERVICE_ROLE_KEY)." }, { status: 500 });
    }

    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Oturum gerekli" }, { status: 401 });
    }
    const token = authHeader.slice("Bearer ".length);

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData.user) {
      return NextResponse.json({ error: "Gecersiz oturum" }, { status: 401 });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Cagiran kisi sahip mi?
    const { data: callerRows, error: callerErr } = await admin
      .from("memberships")
      .select("tenant_id, role, is_active")
      .eq("user_id", userData.user.id)
      .eq("is_active", true)
      .limit(1);
    if (callerErr) return NextResponse.json({ error: callerErr.message }, { status: 500 });
    const caller = callerRows?.[0] as { tenant_id: string; role: string } | undefined;
    if (!caller || caller.role !== "owner") {
      return NextResponse.json({ error: "Yalnizca isletme sahibi kullanici ekleyebilir." }, { status: 403 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      email?: string;
      phone?: string;
      fullName?: string;
      role?: string;
      maxTransactionKurus?: number | null;
      canCancelOwn?: boolean;
    };

    const email = body.email?.trim().toLowerCase() || null;
    let phone = body.phone?.replace(/[^\d+]/g, "") || null;
    if (phone) {
      if (phone.startsWith("0") && phone.length === 11) phone = `+9${phone}`;
      else if (phone.length === 10 && !phone.startsWith("+")) phone = `+90${phone}`;
      else if (!phone.startsWith("+")) phone = `+${phone}`;
    }
    const role = body.role ?? "staff";
    if (!email && !phone) return NextResponse.json({ error: "E-posta veya telefon gerekli." }, { status: 400 });
    if (!ALLOWED_ROLES.includes(role)) return NextResponse.json({ error: "Gecersiz rol." }, { status: 400 });

    const fullName = body.fullName?.trim() || null;

    // Mevcut kullaniciyi bul (ayni e-posta/telefon)
    let targetUserId: string | null = null;
    let page = 1;
    for (;;) {
      const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (listErr) return NextResponse.json({ error: listErr.message }, { status: 500 });
      const found = list.users.find(
        (u) => (email && u.email?.toLowerCase() === email) || (phone && u.phone === phone),
      );
      if (found) {
        targetUserId = found.id;
        break;
      }
      if (list.users.length < 200) break;
      page += 1;
      if (page > 50) break;
    }

    if (!targetUserId) {
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        ...(email ? { email, email_confirm: true } : {}),
        ...(phone ? { phone, phone_confirm: true } : {}),
        user_metadata: { full_name: fullName ?? "" },
        app_metadata: {},
      });
      if (createErr || !created.user) {
        return NextResponse.json({ error: createErr?.message ?? "Kullanici olusturulamadi." }, { status: 500 });
      }
      targetUserId = created.user.id;
      if (fullName) {
        await admin.from("profiles").upsert({ id: targetUserId, full_name: fullName, phone }, { onConflict: "id" });
      }
    }

    const maxKurus =
      typeof body.maxTransactionKurus === "number" && Number.isFinite(body.maxTransactionKurus) && body.maxTransactionKurus > 0
        ? Math.round(body.maxTransactionKurus)
        : null;

    const { error: upsertErr } = await admin.from("memberships").upsert(
      {
        tenant_id: caller.tenant_id,
        user_id: targetUserId,
        role,
        can_cancel_own: Boolean(body.canCancelOwn),
        max_transaction_kurus: role === "staff" ? maxKurus : null,
        is_active: true,
      },
      { onConflict: "tenant_id,user_id" },
    );
    if (upsertErr) return NextResponse.json({ error: upsertErr.message }, { status: 500 });

    await admin.from("assistant_schedules").upsert(
      { tenant_id: caller.tenant_id, user_id: targetUserId },
      { onConflict: "tenant_id,user_id", ignoreDuplicates: true },
    );

    return NextResponse.json({ ok: true, userId: targetUserId });
  } catch (err) {
    console.error("invite error", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Beklenmeyen hata" }, { status: 500 });
  }
}
