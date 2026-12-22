// Automatyczna aktywacja studia zaraz po rejestracji (decyzja Wojtka 22.12.2026).
//
// Wołane z autoOnboardLead() po założeniu konta `pending`. Przełącznik „Automatyczna aktywacja
// studiów” (app_settings.auto_aktywacja), domyślnie WYŁ. Komplet danych i brak podejrzeń = `active`;
// w każdym innym przypadku, także przy błędzie, studio zostaje `pending` do ręcznej decyzji.
// Każda decyzja = wpis w admin_actions (entity 'automation', action 'auto_aktywacja').

import type { SupabaseClient } from "@supabase/supabase-js";
import { domenaWlasna, kluczNazwy, ocenAktywacje } from "@/lib/automation/aktywacja-reguly";
import { poprawnyTelefon, tenSamTelefon } from "@/lib/automation/filtr-reguly";
import { czyAutoAktywacja } from "@/lib/automation/ustawienia";
import { kmKodOdMiejscowosci, punktZKodu } from "@/lib/geo";
import { maUslugeCore } from "@/lib/uslugi";

export type WynikAktywacji =
  | { stan: "wylaczona" }
  | { stan: "aktywowano" }
  | { stan: "do_decyzji"; powody: string[] };

export type StudioDoAktywacji = {
  id: string;
  nazwa: string;
  /** Adres zapisany w studios — kod pocztowy i miejscowość. */
  adres: string | null;
  instagram: string | null;
  website: string | null;
  services: string[];
  telefon: string | null;
};

type InneStudio = {
  business_name: string | null;
  instagram: string | null;
  website: string | null;
  profile: { phone: string | null } | null;
};

/** Czy ktoś już jest w bazie z tymi danymi — także usunięty albo odrzucony (wraca pod nowym mailem). */
async function znajdzPowtorzenia(admin: SupabaseClient, s: StudioDoAktywacji): Promise<string[]> {
  const { data, error } = await admin
    .from("studios")
    .select("business_name, instagram, website, profile:profiles!studios_id_fkey(phone)")
    .neq("id", s.id);
  if (error) throw new Error(`sprawdzanie powtórzeń: ${error.message}`);
  const inne = (data ?? []) as unknown as InneStudio[];
  const nazwa = kluczNazwy(s.nazwa);
  const ig = (s.instagram || "").toLowerCase();
  const domena = domenaWlasna(s.website);
  const wynik: string[] = [];
  if (inne.some((i) => tenSamTelefon(i.profile?.phone, s.telefon))) wynik.push("telefon");
  if (nazwa && inne.some((i) => kluczNazwy(i.business_name) === nazwa)) wynik.push("nazwa");
  if (ig && inne.some((i) => (i.instagram || "").replace("@", "").trim().toLowerCase() === ig)) wynik.push("Instagram");
  if (domena && inne.some((i) => domenaWlasna(i.website) === domena)) wynik.push("strona WWW");
  return wynik;
}

async function zapiszLog(admin: SupabaseClient, s: StudioDoAktywacji, powody: string[]) {
  const { error } = await admin.from("admin_actions").insert({
    admin_id: null,
    entity: "automation",
    action: "auto_aktywacja",
    entity_id: s.id,
    payload: { studioId: s.id, nazwa: s.nazwa },
    result: powody.length > 0 ? "error" : "ok",
    error: powody.length > 0 ? powody.join("; ") : null,
  });
  if (error) console.warn("[auto-aktywacja] admin_actions insert failed:", error.message);
}

export async function sprobujAktywowac(admin: SupabaseClient, s: StudioDoAktywacji): Promise<WynikAktywacji> {
  let powody: string[];
  try {
    if (!(await czyAutoAktywacja(admin))) return { stan: "wylaczona" };

    const decyzja = ocenAktywacje({
      nazwa: s.nazwa,
      instagram: s.instagram,
      website: s.website,
      maUsluge: maUslugeCore(s.services),
      telefonOk: poprawnyTelefon(s.telefon),
      kodRozpoznany: punktZKodu(s.adres) !== null,
      kmKodMiasto: kmKodOdMiejscowosci(s.adres),
      powtorzenia: await znajdzPowtorzenia(admin, s),
    });

    if (decyzja.aktywuj) {
      // Punkty startowe i wymóg usług pilnują triggery bazy (033, 024c).
      const { data, error } = await admin
        .from("studios")
        .update({ status: "active" })
        .eq("id", s.id)
        .eq("status", "pending")
        .select("id");
      if (!error && data?.length) {
        await zapiszLog(admin, s, []);
        return { stan: "aktywowano" };
      }
      powody = [`błąd zapisu: ${error?.message ?? "studio nie ma już statusu „oczekuje”"}`];
    } else {
      powody = decyzja.powody;
    }
  } catch (e) {
    console.error("[auto-aktywacja] threw:", e);
    powody = [`błąd automatu: ${e instanceof Error ? e.message : String(e)}`];
  }
  await zapiszLog(admin, s, powody);
  return { stan: "do_decyzji", powody };
}
