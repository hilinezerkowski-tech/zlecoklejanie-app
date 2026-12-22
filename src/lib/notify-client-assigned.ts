import type { SupabaseClient } from "@supabase/supabase-js";
import { emailLayout, isValidEmail, sendEmailResult, type SendEmailResult } from "@/lib/email";
import { podzielPrzypisania, trescMailaKlienta } from "@/lib/mail-klient-przypisanie";

/** Skrzynka, którą czytamy — odpowiedź klienta ma trafić do człowieka (jak w /api/lead-alert). */
const REPLY_TO = process.env.ADMIN_ALERT_EMAIL || "zlecoklejaniepl@gmail.com";

/**
 * Mail do klienta: którzy wykonawcy dostali jego zlecenie.
 * Wołany po przypisaniu (przypiszStudia), a przy automacie z /api/lead-alert — dopiero po
 * potwierdzeniu przyjęcia zapytania, żeby maile przyszły w dobrej kolejności.
 *
 * Best effort: nigdy nie rzuca, bo przypisanie jest już zapisane. null = nie było do kogo / o czym pisać.
 */
export async function sendClientAssignedEmail(
  admin: SupabaseClient,
  orderId: string,
  noweStudioIds: string[]
): Promise<SendEmailResult | null> {
  try {
    const { data: order } = await admin
      .from("orders")
      .select("id, status, car_brand, car_model, city, client_id")
      .eq("id", orderId)
      .maybeSingle();
    // Po wyborze studia albo zamknięciu zlecenia taki mail tylko by mylił.
    if (!order || !["new", "assigned", "quoted"].includes(order.status)) return null;

    const [{ data: client }, { data: przypisania }] = await Promise.all([
      admin.from("profiles").select("email").eq("id", order.client_id).maybeSingle(),
      admin.from("order_assignments").select("studio_id, status").eq("order_id", orderId),
    ]);
    if (!isValidEmail(client?.email)) return null;

    const wiersze = (przypisania ?? []) as { studio_id: string; status: string }[];
    if (wiersze.length === 0) return null;
    const { data: studios } = await admin
      .from("studios")
      .select("id, business_name")
      .in("id", wiersze.map((w) => w.studio_id));
    const nazwy = new Map(
      ((studios ?? []) as { id: string; business_name: string | null }[]).map((s) => [s.id, s.business_name])
    );

    const { nowe, wczesniejsze } = podzielPrzypisania(
      wiersze.map((w) => ({ studioId: w.studio_id, status: w.status, nazwa: nazwy.get(w.studio_id) ?? null })),
      noweStudioIds
    );
    // Null-safe: zlecenie bez danych auta (np. sama grafika) nie może dać „null null — Warszawa”.
    const auto = [order.car_brand, order.car_model].filter(Boolean).join(" ");
    const tresc = trescMailaKlienta(auto ? `${auto} — ${order.city}` : `${order.city}`, nowe, wczesniejsze);
    if (!tresc) return null;

    return await sendEmailResult(
      client.email.trim(),
      tresc.subject,
      emailLayout({
        title: tresc.title,
        body: tresc.body,
        footer: "Ten e-mail wysłano automatycznie, bo na zlecoklejanie.pl jest zlecenie z Twoim adresem.",
      }),
      { replyTo: REPLY_TO, log: { event: "assigned_client", recipientRole: "client", orderId } }
    );
  } catch (e) {
    console.error("[notify-client-assigned] send threw:", e);
    return { status: "failed", error: String(e) };
  }
}
