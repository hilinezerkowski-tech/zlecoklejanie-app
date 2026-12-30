// Treść maila do klienta „Nowa oferta” i format ceny — czyste funkcje bez zależności
// (kontrola: node scripts/check-mail-oferta.mjs). Wysyłka: src/lib/notify-quoted.ts.

export type OfertaDoMaila = { studio: string | null; cenaMin: number; cenaMax: number | null; dni: number | null };

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Odstęp tysięcy ręcznie: toLocaleString("pl-PL") pomija go w liczbach czterocyfrowych.
const zl = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

/** „3 000–10 000 zł”, „3 000 zł” (min = max) albo „od 3 000 zł” (bez górnej). */
export function formatCeny(min: number, max: number | null): string {
  if (max === null) return `od ${zl(min)} zł`;
  return max === min ? `${zl(min)} zł` : `${zl(min)}–${zl(max)} zł`;
}

export const formatDni = (dni: number) => (dni === 0 ? "tego samego dnia" : dni === 1 ? "ok. 1 dzień" : `ok. ${dni} dni`);

export function trescMailaOferty(zlecenie: string, o: OfertaDoMaila) {
  const studio = o.studio?.trim() || "Studio";
  return {
    subject: `Nowa oferta na Twoje zlecenie: ${zlecenie}`,
    title: "Masz nową ofertę",
    body: `<p><strong>${esc(studio)}</strong> wycenia Twoje zlecenie <strong>${esc(zlecenie)}</strong>:</p>
      <p style="font-size:22px;font-weight:800;margin:12px 0 4px;">${formatCeny(o.cenaMin, o.cenaMax)}</p>
      ${o.dni !== null ? `<p style="margin:0 0 12px;">Czas realizacji: ${formatDni(o.dni)}</p>` : ""}
      <p>To wstępna wycena. Ostateczną cenę studio poda po obejrzeniu auta.</p>
      <p>Pod przyciskiem zobaczysz wszystkie oferty do tego zlecenia, napiszesz do studia i wybierzesz ofertę. Nie musisz się logować.</p>`,
    footer:
      "Link działa 7 dni i można go otwierać wiele razy. Kto go ma, może zobaczyć oferty i rozmowy oraz wybrać studio, więc nie przesyłaj go dalej.",
  };
}
