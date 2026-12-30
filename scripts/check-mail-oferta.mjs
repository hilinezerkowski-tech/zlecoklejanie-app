// Kontrola treści maila „Nowa oferta” (src/lib/mail-oferta.ts).
// Uruchom: node scripts/check-mail-oferta.mjs   (Node ≥ 23.6 — czyta .ts bez kompilacji)

import { formatCeny, formatDni, trescMailaOferty } from "../src/lib/mail-oferta.ts";

let bledy = 0;
function sprawdz(opis, ok) {
  if (!ok) bledy++;
  console.log(`${ok ? "OK  " : "BŁĄD"} ${opis}`);
}
sprawdz("widełki", formatCeny(3000, 10000) === "3\u00a0000–10\u00a0000 zł");
sprawdz("min = max: jedna kwota", formatCeny(800, 800) === "800 zł");
sprawdz("bez górnej ceny", formatCeny(3000, null) === "od 3\u00a0000 zł");
sprawdz("dni: 0, 1, 5", [0, 1, 5].map(formatDni).join("|") === "tego samego dnia|ok. 1 dzień|ok. 5 dni");
const m = trescMailaOferty("BMW X5 — Kraków", { studio: "<b>A</b>", cenaMin: 100, cenaMax: null, dni: null });
sprawdz("nazwa studia zescapowana", m.body.includes("&lt;b&gt;A&lt;/b&gt;"));
sprawdz("brak czasu = brak wiersza", !m.body.includes("Czas realizacji"));
sprawdz("brak nazwy nie daje „null”", !trescMailaOferty("X", { studio: null, cenaMin: 1, cenaMax: 2, dni: 3 }).body.includes("null"));
console.log(bledy ? `\n${bledy} błędów` : "\nWszystko OK");
process.exit(bledy ? 1 : 0);
