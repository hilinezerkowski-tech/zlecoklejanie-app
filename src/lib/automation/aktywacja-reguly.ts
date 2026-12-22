// Czyste reguły automatycznej aktywacji studia — bez importów, sprawdzane przez
// scripts/check-aktywacja.mjs. Dane (baza, geokodowanie, telefon) zbiera aktywacja-studia.ts;
// tu zapada tylko decyzja: aktywować albo dlaczego zostawić do ręcznej decyzji.

export type DaneAktywacji = {
  nazwa: string;
  instagram: string | null;
  website: string | null;
  /** maUslugeCore(services) */
  maUsluge: boolean;
  /** Numer podany i wygląda na prawdziwy. */
  telefonOk: boolean;
  /** Kod pocztowy jest w bazie kodów — bez niego automat źle policzyłby odległość do zlecenia. */
  kodRozpoznany: boolean;
  /** Odległość kodu od podanej miejscowości; null = miejscowości nie rozpoznano. */
  kmKodMiasto: number | null;
  /** Co zgadza się z innym wykonawcą w bazie, np. ["telefon", "nazwa"]. */
  powtorzenia: string[];
};

export type DecyzjaAktywacji = { aktywuj: true } | { aktywuj: false; powody: string[] };

/** Kod i miejscowość dalej od siebie niż tyle km = prawdopodobna pomyłka. */
export const MAX_KM_KOD_MIASTO = 50;

const NIE_NICK = new Set(["brak", "nie", "niemam", "none", "test", "instagram", "explore", "reel", "reels", "stories"]);

/** Nick IG albo adres strony. „brak”, „nie mam” czy link do pojedynczego posta to nie portfolio. */
export function maPortfolio(instagram: string | null, website: string | null): boolean {
  const ig = (instagram || "").trim().toLowerCase();
  if (/^[a-z0-9._]{3,30}$/.test(ig) && !NIE_NICK.has(ig)) return true;
  try {
    const u = new URL((website || "").trim());
    return /^https?:$/.test(u.protocol) && /^[^.]+(\.[^.]+)*\.[a-z]{2,}$/i.test(u.hostname);
  } catch {
    return false;
  }
}

const LINK_W_NAZWIE = /https?:\/\/|www\.|<|\[url/i;

/** Nazwa do porównań: małe litery, bez polskich znaków, spacji i znaków. */
export function kluczNazwy(s: string | null | undefined): string {
  return (s || "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "");
}

/** Domena bez www. Profile w serwisach społecznościowych = null (wspólna domena to nie powtórzenie). */
export function domenaWlasna(website: string | null | undefined): string | null {
  try {
    const h = new URL((website || "").trim()).hostname.toLowerCase().replace(/^www\./, "");
    return /(^|\.)(facebook\.com|fb\.com|fb\.me|tiktok\.com|youtube\.com|google\.com|linktr\.ee|olx\.pl|oferteo\.pl|fixly\.pl)$/.test(h)
      ? null
      : h;
  } catch {
    return null;
  }
}

export function ocenAktywacje(d: DaneAktywacji): DecyzjaAktywacji {
  const powody: string[] = [];
  if (!d.maUsluge) powody.push("brak usług");
  if (!maPortfolio(d.instagram, d.website)) powody.push("brak linku do prac");
  if (!d.telefonOk) powody.push("brak poprawnego telefonu");
  if (!d.kodRozpoznany) powody.push("brak poprawnego kodu pocztowego");
  else if (d.kmKodMiasto != null && d.kmKodMiasto > MAX_KM_KOD_MIASTO) {
    powody.push(`kod pocztowy nie pasuje do miejscowości (${d.kmKodMiasto} km)`);
  }
  if (LINK_W_NAZWIE.test(d.nazwa)) powody.push("link w nazwie");
  if (d.powtorzenia.length > 0) powody.push(`takie same dane ma już inny wykonawca (${d.powtorzenia.join(", ")})`);
  return powody.length === 0 ? { aktywuj: true } : { aktywuj: false, powody };
}
