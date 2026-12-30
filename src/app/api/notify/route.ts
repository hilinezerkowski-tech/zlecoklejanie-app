import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendAssignedEmail } from "@/lib/notify-assigned";
import { sendQuotedEmail } from "@/lib/notify-quoted";
import { sendChosenEmails } from "@/lib/notify-chosen";

/**
 * Powiadomienia e-mail (Resend) po kluczowych akcjach marketplace'u.
 *
 * POST /api/notify  { type: "assigned" | "quoted" | "chosen", orderId: string }
 *
 * - Adresaci i tresc sa wyprowadzane WYLACZNIE z bazy po orderId — caller nie
 *   moze wskazac dowolnego adresu (ochrona przed spamem przez endpoint).
 * - Wymaga zalogowanego uzytkownika (dowolna rola) — endpoint nie jest publiczny.
 * - Brak RESEND_API_KEY => cichy skip (feature-flag przez env), zeby build
 *   i akcje dzialaly takze bez skonfigurowanego klucza.
 */

export async function POST(req: NextRequest) {
  // Autoryzacja: tylko zalogowani uzytkownicy aplikacji
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let payload: { type?: string; orderId?: string; studioId?: string };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const { type, orderId, studioId } = payload;
  if (!type || !orderId || !["assigned", "quoted", "chosen"].includes(type)) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Dane zlecenia + klient
  const { data: order } = await admin
    .from("orders")
    .select("id, car_brand, car_model, city, client_id")
    .eq("id", orderId)
    .single();
  if (!order) {
    return NextResponse.json({ error: "order not found" }, { status: 404 });
  }

  // =========================================================
  // AUTORYZACJA PER TYP POWIADOMIENIA
  // Bez tego kazdy zalogowany uzytkownik mogl triggerowac maile
  // (w tym z danymi kontaktowymi) dla cudzych zlecen.
  //   assigned -> tylko admin (przypisania robi panel admina)
  //   quoted   -> tylko studio przypisane do TEGO zlecenia
  //   chosen   -> tylko wlasciciel (klient) TEGO zlecenia
  // =========================================================
  if (type === "assigned") {
    const { data: callerProfile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();
    if (callerProfile?.role !== "admin") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  } else if (type === "quoted") {
    const { data: callerAssignment } = await admin
      .from("order_assignments")
      .select("id")
      .eq("order_id", orderId)
      .eq("studio_id", user.id)
      .maybeSingle();
    if (!callerAssignment) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  } else if (type === "chosen") {
    if (order.client_id !== user.id) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  }

  try {
    if (type === "assigned") {
      // Mail do studia: wskazanego przez studioId (ponowna wysylka z panelu)
      // albo NAJNOWIEJ przypisanego (wolane tuz po insercie przypisania).
      // Tresc i log w email_log: wspolny helper sendAssignedEmail.
      let targetStudioId: string | null = studioId ?? null;
      if (!targetStudioId) {
        const { data: assignment } = await admin
          .from("order_assignments")
          .select("studio_id")
          .eq("order_id", orderId)
          .order("assigned_at", { ascending: false })
          .limit(1)
          .single();
        targetStudioId = assignment?.studio_id ?? null;
      }
      if (targetStudioId) {
        await sendAssignedEmail(admin, order.id, targetStudioId);
      }
    }

    if (type === "quoted") {
      // Mail do klienta o nowej ofercie (wspólny helper z linkiem do ofert /k/<token>)
      await sendQuotedEmail(admin, order.id, user.id);
    }

    if (type === "chosen") {
      await sendChosenEmails(admin, order);
    }
  } catch (e) {
    console.error("[notify] send failed:", e);
    // Powiadomienia sa best-effort — nie blokujemy akcji uzytkownika
  }

  return NextResponse.json({ ok: true });
}
