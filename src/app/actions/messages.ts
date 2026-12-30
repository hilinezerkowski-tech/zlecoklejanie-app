"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { notifyOtherSide } from "@/lib/notify-message";

export type SendMessageResult = { ok: boolean; error?: string };

/**
 * Wysyła wiadomość w rozmowie (zlecenie + studio).
 *
 * Bezpieczeństwo: INSERT idzie klientem Supabase z sesją użytkownika, więc
 * o tym, czy wolno pisać, decyduje RLS (migracja 012) — nie ten kod.
 * `studioId` od klienta jest tylko kluczem rozmowy; studio zawsze pisze
 * we własnej rozmowie (studioId = jego id).
 */
export async function sendOrderMessage(
  orderId: string,
  studioIdFromClient: string,
  rawBody: string
): Promise<SendMessageResult> {
  const body = (rawBody || "").trim();
  if (!body) return { ok: false, error: "Wiadomość jest pusta." };
  if (body.length > 4000) return { ok: false, error: "Wiadomość jest za długa (max 4000 znaków)." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Brak sesji — zaloguj się ponownie." };

  const { data: me } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const role = me?.role === "studio" ? "studio" : me?.role === "client" ? "client" : null;
  if (!role) return { ok: false, error: "Brak uprawnień do pisania w tej rozmowie." };

  const studioId = role === "studio" ? user.id : studioIdFromClient;

  const { error } = await supabase.from("order_messages").insert({
    order_id: orderId,
    studio_id: studioId,
    sender_id: user.id,
    sender_role: role,
    body,
  });

  if (error) {
    console.warn("[messages] insert failed:", error.message);
    return { ok: false, error: "Nie udało się wysłać. Rozmowa może być już zamknięta." };
  }

  // Powiadomienie drugiej strony — best-effort, błąd nie cofa wiadomości
  try {
    await notifyOtherSide(orderId, studioId, role, body);
  } catch (e) {
    console.warn("[messages] notify failed:", e);
  }

  revalidatePath(`/klient/zlecenia/${orderId}`);
  revalidatePath(`/studio/zlecenia/${orderId}`);
  revalidatePath(`/admin/zlecenia/${orderId}`);
  return { ok: true };
}
