// Kontrola reguł automatycznej aktywacji studia (src/lib/automation/aktywacja-reguly.ts).
// Uruchom: node scripts/check-aktywacja.mjs   (Node ≥ 23.6 — czyta .ts bez kompilacji)

import { domenaWlasna, kluczNazwy, maPortfolio, ocenAktywacje } from "../src/lib/automation/aktywacja-reguly.ts";
import { poprawnyTelefon } from "../src/lib/automation/filtr-reguly.ts";

let bledy = 0;
function sprawdz(opis, wynik, oczekiwane) {
  const ok = JSON.stringify(wynik) === JSON.stringify(oczekiwane);
  if (!ok) bledy++;
  console.log(`${ok ? "OK  " : "BŁĄD"} ${opis}${ok ? "" : ` → ${JSON.stringify(wynik)}, oczekiwane ${JSON.stringify(oczekiwane)}`}`);
}

const pelne = {
  nazwa: "Wrap Kalisz",
  instagram: "wrap.kalisz",
  website: null,
  maUsluge: true,
  telefonOk: true,
  kodRozpoznany: true,
  kmKodMiasto: 2,
  powtorzenia: [],
};
const powody = (zmiana) => {
  const d = ocenAktywacje({ ...pelne, ...zmiana });
  return d.aktywuj ? "aktywuj" : d.powody;
};

sprawdz("komplet danych", powody({}), "aktywuj");
sprawdz("strona zamiast Instagrama", powody({ instagram: null, website: "https://wrap.pl" }), "aktywuj");
sprawdz("nierozpoznana miejscowość przy dobrym kodzie", powody({ kmKodMiasto: null }), "aktywuj");
sprawdz("bez usług", powody({ maUsluge: false }), ["brak usług"]);
sprawdz("bez linku", powody({ instagram: null }), ["brak linku do prac"]);
sprawdz("bez telefonu", powody({ telefonOk: false }), ["brak poprawnego telefonu"]);
sprawdz("bez kodu", powody({ kodRozpoznany: false, kmKodMiasto: null }), ["brak poprawnego kodu pocztowego"]);
sprawdz("50 km od kodu jeszcze OK", powody({ kmKodMiasto: 50 }), "aktywuj");
sprawdz("kod z innego regionu", powody({ kmKodMiasto: 210 }), ["kod pocztowy nie pasuje do miejscowości (210 km)"]);
sprawdz("link w nazwie", powody({ nazwa: "SEO https://x.example" }), ["link w nazwie"]);
sprawdz("powtórzony telefon", powody({ powtorzenia: ["telefon"] }), ["takie same dane ma już inny wykonawca (telefon)"]);
sprawdz("kilka powodów naraz", powody({ maUsluge: false, telefonOk: false }), ["brak usług", "brak poprawnego telefonu"]);

sprawdz("„brak” to nie portfolio", maPortfolio("brak", null), false);
sprawdz("„nie mam” to nie portfolio", maPortfolio("nie mam", null), false);
sprawdz("link do posta IG to nie portfolio", maPortfolio("p", null), false);
sprawdz("adres bez domeny to nie portfolio", maPortfolio(null, "https://brak/"), false);
sprawdz("Facebook jako portfolio", maPortfolio(null, "https://facebook.com/wrapkalisz"), true);

sprawdz("telefon pusty", poprawnyTelefon(""), false);
sprawdz("telefon 111111111", poprawnyTelefon("111 111 111"), false);
sprawdz("telefon +48", poprawnyTelefon("+48 519 642 991"), true);

sprawdz("nazwa: wielkość liter, znaki i polskie litery", kluczNazwy("Oklejamy-Łódź"), kluczNazwy("OKLEJAMY LODZ"));
sprawdz("domena bez www", domenaWlasna("https://www.sticked.eu/oferta"), "sticked.eu");
sprawdz("wspólny serwis nie jest powtórzeniem", domenaWlasna("https://www.facebook.com/abc"), null);

console.log(bledy === 0 ? "\nWszystko OK" : `\nBłędów: ${bledy}`);
process.exit(bledy === 0 ? 0 : 1);
