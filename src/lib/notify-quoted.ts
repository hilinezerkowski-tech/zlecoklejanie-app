import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_URL, emailLayout, sendEmail } from "@/lib/email";
import { linkOfertKlienta } from "@/lib/action-links";
import { trescMailaOferty } from "@/lib/mail-oferta";

/**
 * Mail „Nowa oferta na Twoje zlecenie” do klienta + link do ofert (/k/<token>).
 * Jedno miejsce dla dwóch ścieżek: wycena z panelu studia (POST /api/notify, type "quoted")
 * i wycena z linku tokenowego /o/<token> (src/app/o/[token]/actions.ts).
 */

// Magic-link do panelu klienta: klient bez hasla wchodzi jednym kliknieciem.
// generateLink zwraca hashed_token wymieniany na sesje w /auth/confirm; wygasa
// ~1h — po tym czasie link prowadzi do /login (klient poprosi o nowy). Fallback
// na goly URL, gdy generateLink zawiedzie.
export async function clientMagicLink(admin: SupabaseClient, email: string, nextPath: string): Promise<string> {
  try {
    const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
    const hashed = data?.properties?.hashed_token;
    if (!error && hashed) {
      return (
        `${APP_URL}/auth/confirm?token_hash=${encodeURIComponent(hashed)}` +
        `&type=magiclink&next=${encodeURIComponent(nextPath)}`
      );
    }
  } catch {
    /* fallback ponizej */
  }
  return `${APP_URL}${nextPath}`;
}

/** studioId = kto właśnie wysłał wycenę (nazwa, cena i czas trafiają do maila). */
export async function sendQuotedEmail(admin: SupabaseClient, orderId: string, studioId: string): Promise<void> {
  const { data: order } = await admin
    .from("orders")
    .select("id, car_brand, car_model, city, client_id")
    .eq("id", orderId)
    .single();
  if (!order) return;
  // Null-safe: zlecenia bez danych auta nie mogą dawać tematów typu "null null — Warszawa"
  const carPart = [order.car_brand, order.car_model].filter(Boolean).join(" ");
  const orderLabel = carPart ? `${carPart} — ${order.city}` : `${order.city}`;

  const [{ data: client }, { data: quote }, { data: studio }] = await Promise.all([
    admin.from("profiles").select("email").eq("id", order.client_id).single(),
    admin
      .from("quotes")
      .select("price_min, price_max, estimated_days")
      .eq("order_id", orderId)
      .eq("studio_id", studioId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin.from("studios").select("business_name").eq("id", studioId).maybeSingle(),
  ]);
  if (!client?.email || !quote) return;

  // Link tokenowy (7 dni, wielokrotny, tylko to zlecenie). Brak sekretu → stary link logujący.
  const link =
    linkOfertKlienta(order.id) ?? (await clientMagicLink(admin, client.email, `/klient/zlecenia/${order.id}`));
  const mail = trescMailaOferty(orderLabel, {
    studio: studio?.business_name ?? null,
    cenaMin: quote.price_min,
    cenaMax: quote.price_max,
    dni: quote.estimated_days,
  });
  await sendEmail(
    client.email,
    mail.subject,
    emailLayout({
      title: mail.title,
      body: mail.body,
      ctaUrl: link,
      ctaLabel: "Zobacz ofertę",
      footer: mail.footer,
    }),
    { log: { event: "quoted", recipientRole: "client", orderId: order.id } }
  );
}
