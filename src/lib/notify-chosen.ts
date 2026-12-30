import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_URL, emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { linkAkcji } from "@/lib/action-links";
import { clientMagicLink } from "@/lib/notify-quoted";

/**
 * Maile po wyborze oferty (studio + klient). Jedno miejsce dla dwóch ścieżek: wybór w panelu
 * klienta (POST /api/notify, type "chosen") i z linku /k/<token>.
 */

// Wysylka + zapis do historii powiadomien (email_log) — wspolna warstwa.
// Adres aplikacji — z env (ten sam, ktorego uzywa magic link).
function layout(title: string, body: string, ctaUrl: string, ctaLabel: string) {
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1a1a1a;">
    <p style="font-size:20px;font-weight:800;margin:0 0 16px;">zlec<span style="color:#a3c644;">oklejanie</span>.pl</p>
    <h2 style="font-size:18px;margin:0 0 12px;">${title}</h2>
    <div style="font-size:14px;line-height:1.6;">${body}</div>
    <p style="margin:24px 0;">
      <a href="${ctaUrl}" style="background:#c6f232;color:#1a1a1a;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700;">${ctaLabel}</a>
    </p>
    <p style="font-size:12px;color:#888;">Logowanie bez hasla — na stronie logowania podaj swoj e-mail, wyslemy link.</p>
  </div>`;
}

type Zlecenie = { id: string; car_brand: string | null; car_model: string | null; city: string; client_id: string };

export async function sendChosenEmails(admin: SupabaseClient, order: Zlecenie): Promise<void> {
  // Null-safe: zlecenia bez danych auta (np. sama grafika) nie moga
  // generowac tematow typu "null null — Warszawa"
  const carPart = [order.car_brand, order.car_model].filter(Boolean).join(" ");
  const orderLabel = carPart ? `${carPart} — ${order.city}` : `${order.city}`;

  // Maile do wybranego studia (z kontaktem do klienta) i do klienta (z kontaktem do studia)
  const { data: quote } = await admin
    .from("quotes")
    .select("studio_id")
    .eq("order_id", order.id)
    .eq("status", "chosen")
    .limit(1)
    .single();
  const { data: client } = await admin
    .from("profiles")
    .select("email")
    .eq("id", order.client_id)
    .single();
  if (quote) {
    const { data: studio } = await admin
      .from("studios")
      .select("business_name")
      .eq("id", quote.studio_id)
      .single();
    const { data: studioProfile } = await admin
      .from("profiles")
      .select("email, phone")
      .eq("id", quote.studio_id)
      .single();
    if (studioProfile?.email) {
      // Link tokenowy do zlecenia z kontaktem do klienta; brak sekretu albo przypisania → panel (logowanie)
      const { data: przypisanie } = await admin
        .from("order_assignments")
        .select("id")
        .eq("order_id", order.id)
        .eq("studio_id", quote.studio_id)
        .maybeSingle();
      const link = przypisanie ? linkAkcji(przypisanie.id) : null;
      await sendEmail(
        studioProfile.email,
        `Klient wybrał Twoją ofertę: ${orderLabel}`,
        emailLayout({
          title: "Klient wybrał Twoje studio",
          body: `<p>Zlecenie: <strong>${escapeHtml(orderLabel)}</strong>.</p>
           <p>Kontakt do klienta: <strong>${escapeHtml(client?.email ?? "w panelu")}</strong>.</p>
           <p>Odezwij się do klienta i ustal termin oraz szczegóły realizacji.</p>`,
          ctaUrl: link ?? `${APP_URL}/studio/zlecenia/${order.id}`,
          ctaLabel: "Zobacz szczegóły",
          footer: link
            ? "Link działa 7 dni i nie wymaga logowania. Pokazuje dane klienta, więc nie przesyłaj go dalej."
            : "Logowanie bez hasła: na stronie logowania podaj swój e-mail, wyślemy link.",
        }),
        { log: { event: "chosen_studio", recipientRole: "studio", orderId: order.id } }
      );
    }
    if (client?.email && studioProfile) {
      await sendEmail(
        client.email,
        `Potwierdzenie wyboru studia: ${orderLabel}`,
        layout(
          "Wybrales studio — co dalej?",
          `<p>Twoje zlecenie <strong>${orderLabel}</strong> trafilo do: <strong>${studio?.business_name ?? "wybrane studio"}</strong>.</p>
           <p>Kontakt do studia: <strong>${studioProfile.email}</strong>${studioProfile.phone ? ` / ${studioProfile.phone}` : ""}.</p>
           <p>Studio rowniez dostalo Twoj kontakt i moze odezwac sie pierwsze.</p>`,
          await clientMagicLink(admin, client.email, `/klient/zlecenia/${order.id}`),
          "Zobacz zlecenie"
        ),
        { log: { event: "chosen_client", recipientRole: "client", orderId: order.id } }
      );
    }
  }
}
