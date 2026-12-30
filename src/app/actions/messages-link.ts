"use server";

// Wiadomość wysłana z linku w mailu (/k/<token> klient, /o/<token> studio), bez logowania.
// Zapis robi service role, która omija RLS, więc reguły z migracji 012 sprawdzamy tu w kodzie:
// rozmowa istnieje po wycenie, a po wyborze pisać można tylko z wybranym studiem.

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { sprawdzToken, sprawdzTokenKlienta } from "@/lib/action-links";
import { notifyOtherSide } from "@/lib/notify-message";

/** Hamulec na zalewanie wiadomościami z przejętego linku. */
const LIMIT_NA_GODZINE = 30;

export async function sendMessageFromLink(
  token: string,
  studioIdZeStrony: string,
  rawBody: string
): Promise<{ ok: boolean; error?: string }> {
  const body = (rawBody || "").trim();
  if (!body) return { ok: false, error: "Wiadomość jest pusta." };
  if (body.length > 4000) return { ok: false, error: "Wiadomość jest za długa (max 4000 znaków)." };

  const admin = createAdminClient();
  let orderId: string;
  let studioId: string;
  let role: "client" | "studio";

  const klient = sprawdzTokenKlienta(token);
  if (klient.ok) {
    role = "client";
    orderId = klient.orderId;
    studioId = studioIdZeStrony; // tylko klucz rozmowy; niżej musi istnieć wycena tego studia
  } else {
    const studio = sprawdzToken(token);
    if (!studio.ok) {
      const wygasl = klient.powod === "wygasl" || studio.powod === "wygasl";
      return { ok: false, error: wygasl ? "Ten link wygasł. Zaloguj się swoim e-mailem." : "Link jest nieprawidłowy." };
    }
    const { data: a } = await admin
      .from("order_assignments")
      .select("order_id, studio_id")
      .eq("id", studio.assignmentId)
      .maybeSingle();
    if (!a) return { ok: false, error: "Nie znaleziono zlecenia." };
    role = "studio";
    orderId = a.order_id;
    studioId = a.studio_id;
  }

  const [{ data: order }, { data: quotes }] = await Promise.all([
    admin.from("orders").select("client_id, status, chosen_quote_id").eq("id", orderId).maybeSingle(),
    admin.from("quotes").select("id").eq("order_id", orderId).eq("studio_id", studioId),
  ]);
  if (!order || !quotes?.length) return { ok: false, error: "Nie znaleziono rozmowy." };
  const zamknieta =
    ["completed", "cancelled"].includes(order.status) ||
    (order.status === "chosen" && !quotes.some((q) => q.id === order.chosen_quote_id));
  if (zamknieta) return { ok: false, error: "Rozmowa jest już zamknięta." };

  const senderId = role === "client" ? order.client_id : studioId;
  const { count } = await admin
    .from("order_messages")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId)
    .eq("sender_id", senderId)
    .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if ((count ?? 0) >= LIMIT_NA_GODZINE) return { ok: false, error: "Za dużo wiadomości. Spróbuj za godzinę." };

  const { error } = await admin
    .from("order_messages")
    .insert({ order_id: orderId, studio_id: studioId, sender_id: senderId, sender_role: role, body });
  if (error) {
    console.warn("[messages-link] insert failed:", error.message);
    return { ok: false, error: "Nie udało się wysłać. Spróbuj ponownie." };
  }

  // Powiadomienie drugiej strony: błąd nie cofa wiadomości
  try {
    await notifyOtherSide(orderId, studioId, role, body);
  } catch (e) {
    console.warn("[messages-link] notify failed:", e);
  }
  revalidatePath(`/admin/zlecenia/${orderId}`);
  return { ok: true };
}
