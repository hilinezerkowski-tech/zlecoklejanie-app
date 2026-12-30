import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_URL, emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { linkAkcji, linkOfertKlienta } from "@/lib/action-links";
import { clientMagicLink } from "@/lib/notify-quoted";

/**
 * Maile po wyborze oferty (studio + klient). Jedno miejsce dla dwóch ścieżek: wybór w panelu
 * klienta (POST /api/notify, type "chosen") i z linku /k/<token>.
 */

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
           <p>Napisz do klienta przyciskiem poniżej i ustal termin oraz szczegóły realizacji.</p>`,
          ctaUrl: link ?? `${APP_URL}/studio/zlecenia/${order.id}`,
          ctaLabel: "Napisz do klienta",
          footer: link
            ? "Link działa 7 dni i nie wymaga logowania. Pokazuje dane klienta, więc nie przesyłaj go dalej."
            : "Logowanie bez hasła: na stronie logowania podaj swój e-mail, wyślemy link.",
        }),
        { log: { event: "chosen_studio", recipientRole: "studio", orderId: order.id } }
      );
    }
    if (client?.email && studioProfile) {
      // Link do rozmowy bez logowania; brak sekretu → stary link logujący
      const link =
        linkOfertKlienta(order.id) ?? (await clientMagicLink(admin, client.email, `/klient/zlecenia/${order.id}`));
      await sendEmail(
        client.email,
        `Potwierdzenie wyboru studia: ${orderLabel}`,
        emailLayout({
          title: "Studio wybrane. Co dalej?",
          body: `<p>Twoje zlecenie <strong>${escapeHtml(orderLabel)}</strong> trafiło do: <strong>${escapeHtml(studio?.business_name ?? "wybrane studio")}</strong>.</p>
           <p>Kontakt do studia: <strong>${escapeHtml(studioProfile.email)}</strong>${studioProfile.phone ? ` / ${escapeHtml(studioProfile.phone)}` : ""}.</p>
           <p>Najprościej napisz do studia przyciskiem poniżej, bez logowania. Studio też ma Twój e-mail i może odezwać się pierwsze.</p>`,
          ctaUrl: link,
          ctaLabel: "Napisz do studia",
          footer: "Link działa 7 dni i pokazuje rozmowę, więc nie przesyłaj go dalej.",
        }),
        { log: { event: "chosen_client", recipientRole: "client", orderId: order.id } }
      );
    }
  }
}
