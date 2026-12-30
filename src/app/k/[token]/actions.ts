"use server";

// Wybór oferty z linku klienta (bez logowania). Token sprawdzany przy każdej akcji.
// O wyborze nadal decyduje funkcja bazy choose_quote(), która wymaga auth.uid() = klient:
// zakładamy chwilową sesję po stronie serwera, wołamy funkcję i sesję zamykamy.
// Sesja nigdy nie trafia do przeglądarki — link nie daje wejścia na konto.

import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { sprawdzTokenKlienta } from "@/lib/action-links";
import { sendChosenEmails } from "@/lib/notify-chosen";

export type WynikWyboru = { ok: true } | { ok: false; error: string };

const BLAD = "Nie udało się wybrać oferty. Odśwież stronę i spróbuj ponownie.";

export async function wybierzZTokenu(token: string, quoteId: string): Promise<WynikWyboru> {
  const t = sprawdzTokenKlienta(token);
  if (!t.ok) {
    return { ok: false, error: t.powod === "wygasl" ? "Ten link wygasł. Zaloguj się swoim e-mailem." : "Link jest nieprawidłowy." };
  }

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, status, car_brand, car_model, city, client_id")
    .eq("id", t.orderId)
    .maybeSingle();
  if (!order) return { ok: false, error: "Nie znaleziono zlecenia." };
  if (["chosen", "completed", "cancelled"].includes(order.status)) {
    return { ok: false, error: "To zlecenie jest już rozstrzygnięte. Odśwież stronę." };
  }

  // Wycena musi należeć do zlecenia z tokenu, a studio nie może być usunięte.
  const { data: quote } = await admin
    .from("quotes")
    .select("id, studio_id")
    .eq("id", quoteId)
    .eq("order_id", order.id)
    .maybeSingle();
  if (!quote) return { ok: false, error: BLAD };
  const { data: studio } = await admin.from("studios").select("deleted_at").eq("id", quote.studio_id).maybeSingle();
  if (!studio || studio.deleted_at) return { ok: false, error: "Ta oferta nie jest już dostępna." };

  const { data: profil } = await admin.from("profiles").select("email").eq("id", order.client_id).single();
  if (!profil?.email) return { ok: false, error: BLAD };

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: profil.email });
  const hash = link?.properties?.hashed_token;
  if (linkErr || !hash) {
    console.error("[k/wybor] generateLink:", linkErr?.message);
    return { ok: false, error: BLAD };
  }
  const jakoKlient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: otpErr } = await jakoKlient.auth.verifyOtp({ type: "magiclink", token_hash: hash });
  if (otpErr) {
    console.error("[k/wybor] verifyOtp:", otpErr.message);
    return { ok: false, error: BLAD };
  }
  const { error: rpcErr } = await jakoKlient.rpc("choose_quote", { p_quote_id: quote.id });
  // scope "local": zamyka tylko tę chwilową sesję, nie wylogowuje klienta z innych urządzeń
  await jakoKlient.auth.signOut({ scope: "local" }).catch(() => {});
  if (rpcErr) {
    console.error("[k/wybor] choose_quote:", rpcErr.message);
    return { ok: false, error: BLAD };
  }

  await sendChosenEmails(admin, order).catch((e) => console.error("[k/wybor] maile:", e));
  revalidatePath(`/admin/zlecenia/${order.id}`);
  revalidatePath(`/k/${token}`);
  return { ok: true };
}
