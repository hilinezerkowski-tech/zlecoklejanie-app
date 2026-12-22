// Kontrola treści maila do klienta o przypisanych wykonawcach (src/lib/mail-klient-przypisanie.ts).
// Uruchom: node scripts/check-mail-klienta.mjs   (Node ≥ 23.6 — czyta .ts bez kompilacji)

import { podzielPrzypisania, trescMailaKlienta } from "../src/lib/mail-klient-przypisanie.ts";

let bledy = 0;
function sprawdz(opis, ok) {
  if (!ok) bledy++;
  console.log(`${ok ? "OK  " : "BŁĄD"} ${opis}`);
}
const p = (studioId, status = "pending", nazwa = `Studio ${studioId}`) => ({ studioId, status, nazwa });

const a = podzielPrzypisania([p("a"), p("b", "quoted"), p("c", "declined"), p("d", "expired"), p("e", "rejected")], ["a"]);
sprawdz("nowe i wcześniejsze rozdzielone, nieaktywne pominięte", JSON.stringify(a) === '{"nowe":["Studio a"],"wczesniejsze":["Studio b"]}');
sprawdz("brak nazwy w profilu nie daje „null”", !podzielPrzypisania([p("a", "pending", null)], ["a"]).nowe[0].includes("null"));

const jeden = trescMailaKlienta("BMW X5 — Kraków", ["A"], []);
sprawdz("jeden wykonawca: liczba pojedyncza", jeden.subject === "Twoje zlecenie dostał wykonawca: BMW X5 — Kraków");
sprawdz("bez wcześniejszych nie ma sekcji „Wcześniej”", !jeden.body.includes("Wcześniej"));
const trzech = trescMailaKlienta("BMW X5 — Kraków", ["A", "B", "C"], []);
sprawdz("trzech: liczba mnoga i wszystkie nazwy", trzech.title === "Twoje zlecenie dostali wykonawcy" && ["A", "B", "C"].every((n) => trzech.body.includes(`<strong>${n}</strong>`)));
const kolejny = trescMailaKlienta("Kraków", ["B"], ["A"]);
sprawdz("dopisany później: „kolejny” + wcześniejsi", kolejny.title === "Twoje zlecenie dostał kolejny wykonawca" && kolejny.body.includes("Wcześniej dostali je:"));
sprawdz("nazwa z HTML jest zescapowana", trescMailaKlienta("X", ["<img src=x> & Co"], []).body.includes("&lt;img src=x&gt; &amp; Co"));
sprawdz("nikogo nowego = brak maila", trescMailaKlienta("X", [], ["A"]) === null);

console.log(bledy ? `\n${bledy} błędów` : "\nWszystko OK");
process.exit(bledy ? 1 : 0);
