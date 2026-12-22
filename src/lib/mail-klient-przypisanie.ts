// Treść maila do klienta „Twoje zlecenie dostali wykonawcy: …” — czyste funkcje bez zależności
// (kontrola: node scripts/check-mail-klienta.mjs). Wysyłka: src/lib/notify-client-assigned.ts.

/** Przypisania, które klient może jeszcze traktować jako czynne (reszta to odmowa, wygaśnięcie, odrzucenie). */
const NIEAKTYWNE = ["rejected", "declined", "expired"];

export type PrzypisanieDoMaila = { studioId: string; status: string; nazwa: string | null };

/** Dzieli czynne przypisania na nowe (z tego wywołania) i wcześniejsze. */
export function podzielPrzypisania(lista: PrzypisanieDoMaila[], noweIds: string[]) {
  const czynne = lista.filter((p) => !NIEAKTYWNE.includes(p.status));
  const nazwa = (p: PrzypisanieDoMaila) => p.nazwa?.trim() || "Wykonawca bez nazwy w profilu";
  return {
    nowe: czynne.filter((p) => noweIds.includes(p.studioId)).map(nazwa),
    wczesniejsze: czynne.filter((p) => !noweIds.includes(p.studioId)).map(nazwa),
  };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const lista = (nazwy: string[]) =>
  `<ul style="padding-left:18px;margin:8px 0;">${nazwy.map((n) => `<li><strong>${esc(n)}</strong></li>`).join("")}</ul>`;

/** Temat, tytuł i treść HTML. null = nie ma o kim informować. */
export function trescMailaKlienta(zlecenie: string, nowe: string[], wczesniejsze: string[]) {
  if (nowe.length === 0) return null;
  const jeden = nowe.length === 1;
  const kolejny = wczesniejsze.length > 0;
  const kto = kolejny
    ? jeden ? "kolejny wykonawca" : "kolejni wykonawcy"
    : jeden ? "wykonawca" : "wykonawcy";
  const naglowek = `Twoje zlecenie ${jeden ? "dostał" : "dostali"} ${kto}`;

  return {
    subject: `${naglowek}: ${zlecenie}`,
    title: naglowek,
    body: `<p>Zlecenie <strong>${esc(zlecenie)}</strong> przekazaliśmy do:</p>
      ${lista(nowe)}
      ${kolejny ? `<p>Wcześniej dostali je:</p>${lista(wczesniejsze)}` : ""}
      <p>Każdy wykonawca może wycenić zlecenie albo je odrzucić. Gdy przyjdzie oferta, dostaniesz od nas osobny e-mail.</p>
      <p>Na razie nie musisz nic robić. Masz pytanie albo chcesz coś dodać? Odpisz na tę wiadomość.</p>`,
  };
}
