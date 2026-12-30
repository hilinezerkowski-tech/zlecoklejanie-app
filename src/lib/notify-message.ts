import { linkAkcji, linkOfertKlienta } from "@/lib/action-links";
import { APP_URL, emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";

/** Minimalny odstęp między mailami "nowa wiadomość" do tej samej osoby w tej samej rozmowie. */
const EMAIL_THROTTLE_MS = 60 * 60 * 1000;

/** Mail „Nowa wiadomość” do drugiej strony rozmowy (wysyłka z panelu i z linku /k, /o). */
export async function notifyOtherSide(
  orderId: string,
  studioId: string,
  senderRole: "client" | "studio",
  body: string
) {
  const admin = createAdminClient();

  const { data: order } = await admin
    .from("orders")
    .select("id, car_brand, car_model, city, client_id")
    .eq("id", orderId)
    .single();
  if (!order) return;

  const recipientId = senderRole === "client" ? studioId : order.client_id;
  const { data: recipient } = await admin
    .from("profiles")
    .select("email")
    .eq("id", recipientId)
    .single();
  if (!recipient?.email) return;

  // Throttling: max 1 mail o wiadomościach na godzinę do tej osoby w tym zleceniu
  const since = new Date(Date.now() - EMAIL_THROTTLE_MS).toISOString();
  const { data: recent } = await admin
    .from("email_log")
    .select("id")
    .eq("event", "message")
    .eq("order_id", orderId)
    .eq("recipient", recipient.email)
    .eq("status", "sent")
    .gte("created_at", since)
    .limit(1);
  if (recent && recent.length > 0) return;

  const { data: studio } = await admin
    .from("studios")
    .select("business_name")
    .eq("id", studioId)
    .single();

  const carPart = [order.car_brand, order.car_model].filter(Boolean).join(" ");
  const orderLabel = carPart ? `${carPart} — ${order.city}` : order.city;
  const from = senderRole === "client" ? "Klient" : studio?.business_name || "Studio";
  const preview = body.length > 300 ? `${body.slice(0, 300)}…` : body;
  // Link bez logowania (7 dni, świeży w każdym mailu); brak sekretu albo przypisania → panel
  let link: string | null = null;
  if (senderRole === "client") {
    const { data: przypisanie } = await admin
      .from("order_assignments")
      .select("id")
      .eq("order_id", orderId)
      .eq("studio_id", studioId)
      .maybeSingle();
    link = przypisanie ? linkAkcji(przypisanie.id) : null;
  } else {
    link = linkOfertKlienta(orderId);
  }
  const panel = senderRole === "client" ? `${APP_URL}/studio/zlecenia/${orderId}` : `${APP_URL}/klient/zlecenia/${orderId}`;

  await sendEmail(
    recipient.email,
    `Nowa wiadomość: ${orderLabel}`,
    emailLayout({
      title: `${escapeHtml(from)} napisał(a) do Ciebie`,
      body: `<p>Zlecenie: <strong>${escapeHtml(orderLabel)}</strong></p>
        <blockquote style="margin:12px 0;padding:12px 16px;background:#f4f6f2;border-left:3px solid #a3c644;white-space:pre-wrap;">${escapeHtml(preview)}</blockquote>`,
      ctaUrl: link ?? panel,
      ctaLabel: "Odpowiedz",
      footer: `${
        link
          ? "Odpowiedz przyciskiem powyżej, nie na tego maila. Link działa 7 dni bez logowania i pokazuje rozmowę, więc nie przesyłaj go dalej."
          : "Logowanie bez hasła: na stronie logowania podaj swój e-mail, wyślemy link."
      } Kolejne wiadomości w ciągu godziny nie generują osobnych maili.`,
    }),
    {
      log: {
        event: "message",
        recipientRole: senderRole === "client" ? "studio" : "client",
        orderId,
      },
    }
  );
}
