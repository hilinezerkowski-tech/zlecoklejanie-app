import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  APP_URL,
  SITE_URL,
  emailLayout,
  escapeHtml,
  isValidEmail,
  sendEmail,
} from "@/lib/email";
import { autoOnboardLead, type AutoOnboardResult } from "@/lib/onboarding";
import { ETYKIETA_FLAGI, filtrujZgloszenie, type OcenaZgloszenia } from "@/lib/automation/filtr-zgloszen";
import { automatZgloszenia, type WynikZgloszenia } from "@/lib/automation/auto-przypisanie";
import { sendClientAssignedEmail } from "@/lib/notify-client-assigned";
import { czyAutoPrzypisanie } from "@/lib/automation/ustawienia";

// Automat (Etap 7) przypisuje studia i wysyła im maile w tym samym wywołaniu — dajemy zapas.
export const maxDuration = 60;
import { sendSms } from "@/lib/sms";

/**
 * Obsluga nowego leada z landing page — dwa maile:
 *  1. ALERT do admina (pelna tresc zgloszenia + link do skrzynki leadow),
 *  2. AUTORESPONDER do zglaszajacego (potwierdzenie, ze zgloszenie dotarlo).
 *
 * Wolany przez trigger PostgreSQL (pg_net) na INSERT do landing_leads.
 * Payload: { type: "INSERT", table: "landing_leads", record: {...} }
 * Akceptujemy tez { leadId: "..." } do recznego wyzwolenia.
 *
 * BEZPIECZENSTWO — endpoint jest publiczny (trigger nie wysyla naglowkow
 * autoryzacyjnych), wiec zamiast sekretu ograniczamy to, co da sie nim zrobic:
 *  - adres admina jest STALY, nie pochodzi z requestu,
 *  - tresc i adres zglaszajacego pochodza WYLACZNIE z bazy, po ID —
 *    caller podaje tylko identyfikator, nie da sie wstrzyknac tekstu ani adresu,
 *  - wysylamy tylko dla leada o statusie 'new' i mlodszego niz 10 minut,
 *    wiec nie da sie odpalac powiadomien w kolko dla starych rekordow.
 * Najgorszy scenariusz naduzycia: jednorazowy mail o realnym, swiezym leadzie.
 */

// UWAGA: kontakt@zlecoklejanie.pl NIE ma skrzynki odbiorczej — rekord MX domeny
// obsluguje tylko bounce z Resend przy wysylce. Alerty ida na adres, ktory
// realnie czytamy. Mozna nadpisac zmienna ADMIN_ALERT_EMAIL w Vercelu.
const ADMIN_EMAIL = process.env.ADMIN_ALERT_EMAIL || "zlecoklejaniepl@gmail.com";

const MAX_AGE_MS = 10 * 60 * 1000;

const kindLabels: Record<string, string> = {
  zlecenie: "klient szuka wykonawcy",
  studio: "studio chce dolaczyc",
  grafik: "grafik chce dolaczyc",
  "wykonawca-freelancer": "wrapper mobilny chce dolaczyc",
};

const fieldLabels: Record<string, string> = {
  usluga: "Usluga",
  auto: "Auto",
  miasto: "Miasto",
  kod_pocztowy: "Kod pocztowy",
  szczegoly: "Szczegoly",
  potrzebuje_grafika: "Potrzebuje grafika",
  nazwa: "Nazwa",
  instagram: "Instagram",
  portfolio: "Portfolio",
  specjalizacja: "Specjalizacja",
  email: "E-mail",
  telefon: "Telefon",
  zrodlo: "Zrodlo (strona)",
  usl_wrap: "Robi: wrap",
  usl_ppf: "Robi: PPF",
  usl_reklama: "Robi: reklama / floty",
  usl_szyby: "Robi: szyby",
  usl_mobilnie: "Dojezdza do klienta",
  zgoda_post_powitalny: "Zgoda na post powitalny",
};

/**
 * Tresc autorespondera zalezna od typu zgloszenia.
 * `name` jest juz zescapowany przez wolajacego.
 */
function autoReply(kind: string, name: string) {
  const hello = name ? `Cześć ${name},` : "Cześć,";

  if (kind === "studio") {
    return {
      subject: "Zgłoszenie studia przyjęte — ZlecOklejanie.pl",
      title: "Mamy Twoje zgłoszenie",
      body: `<p>${hello}</p>
        <p>Dziękujemy za chęć dołączenia do ZlecOklejanie.pl. Zgłoszenie trafiło do nas i sprawdzamy je ręcznie — <strong>odezwiemy się w ciągu 24 godzin</strong> z dostępem do panelu.</p>
        <p><strong>Co dostajesz:</strong></p>
        <ul style="padding-left:18px;margin:8px 0;">
          <li>Dostęp do zapytań jest <strong>całkowicie bezpłatny</strong> — nie płacisz za kontakt ani za leada.</li>
          <li>Każde zlecenie trafia do <strong>maksymalnie 3 studiów</strong>, nie do kilkunastu naraz.</li>
          <li>Zapytania przechodzą przez branżowy formularz — wiesz co, na czym i w jakim zakresie, zanim odpiszesz.</li>
          <li>Wyceniasz tylko to, co Ci pasuje. Reszta Cię nie obchodzi.</li>
        </ul>
        <p>Jeśli chcesz coś dopowiedzieć o swoim studiu — po prostu odpisz na tego maila.</p>`,
      ctaUrl: SITE_URL,
      ctaLabel: "Zobacz, jak to działa",
      footer:
        "Ten e-mail wysłano automatycznie po wypełnieniu formularza na zlecoklejanie.pl. Jeśli to nie Ty — zignoruj tę wiadomość.",
    };
  }

  if (kind === "grafik") {
    return {
      subject: "Zgłoszenie grafika przyjęte — ZlecOklejanie.pl",
      title: "Mamy Twoje zgłoszenie",
      body: `<p>${hello}</p>
        <p>Dziękujemy za zgłoszenie do sekcji dla grafików. Przejrzymy Twoje portfolio i <strong>odezwiemy się w ciągu 24 godzin</strong>.</p>
        <p>Każde oklejenie zaczyna się od projektu — a klienci na rynku szukają grafika osobno i po omacku. Dlatego zbieramy grafików ogarniających rozkładówki na auta i podpinamy ich pod realne zlecenia.</p>
        <p>Jeśli masz linki do prac, których nie było w formularzu — odpisz na tego maila.</p>`,
      ctaUrl: SITE_URL,
      ctaLabel: "Zobacz, jak to działa",
      footer:
        "Ten e-mail wysłano automatycznie po wypełnieniu formularza na zlecoklejanie.pl. Jeśli to nie Ty — zignoruj tę wiadomość.",
    };
  }

  if (kind === "wykonawca-freelancer") {
    return {
      subject: "Zgloszenie przyjete - ZlecOklejanie.pl",
      title: "Mamy Twoje zgloszenie",
      body: `<p>${hello}</p>
        <p>Dziekujemy za zgloszenie! Sprawdzimy Twoj profil na IG i odezwiemy sie w ciagu 24 godzin.</p>
        <p>Dzialasz mobilnie - to u nas rzadkosc i klienci czesto o to pytaja. Jak wszystko sie zgadza, aktywujemy konto szybko.</p>
        <p>Jesli chcesz dorzucic przykladowe realizacje - odpisz na tego maila, trafi prosto do nas.</p>`,
      ctaUrl: SITE_URL,
      ctaLabel: "Zobacz, jak to dziala",
      footer:
        "Ten e-mail wyslano automatycznie po wypelnieniu formularza na zlecoklejanie.pl. Jesli to nie Ty - zignoruj te wiadomosc.",
    };
  }

  // Domyslnie: klient szukajacy wykonawcy
  return {
    subject: "Przyjęliśmy Twoje zapytanie — ZlecOklejanie.pl",
    title: "Zapytanie przyjęte",
    body: `<p>${hello}</p>
      <p>Dostaliśmy Twoje zapytanie i już dobieramy do niego wykonawców.</p>
      <p><strong>Co się teraz stanie:</strong></p>
      <ul style="padding-left:18px;margin:8px 0;">
        <li>Wybieramy <strong>maksymalnie 3 studia</strong> pasujące do zakresu i lokalizacji.</li>
        <li>Odezwiemy się w ciągu 24 godzin — telefonicznie lub mailem.</li>
        <li><strong>Nie płacisz nic</strong> za kontakt ani za wycenę. Decyzja zawsze po Twojej stronie.</li>
      </ul>
      <p>Jeśli chcesz dorzucić zdjęcia auta albo projekt — odpisz na tego maila, trafi to prosto do nas.</p>`,
    ctaUrl: SITE_URL,
    ctaLabel: "Wróć na stronę",
    footer:
      "Ten e-mail wysłano automatycznie po wypełnieniu formularza na zlecoklejanie.pl. Jeśli to nie Ty — zignoruj tę wiadomość.",
  };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const b = (body || {}) as { record?: { id?: string }; leadId?: string };
  const leadId = b.record?.id || b.leadId;
  if (!leadId) {
    return NextResponse.json({ error: "no lead id" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: lead } = await admin
    .from("landing_leads")
    .select("id, kind, payload, status, created_at")
    .eq("id", leadId)
    .single();

  if (!lead) return NextResponse.json({ error: "not found" }, { status: 404 });

  // Anty-naduzycie: tylko swieze, nieobsluzone leady.
  if (lead.status !== "new") {
    return NextResponse.json({ ok: true, skipped: "not new" });
  }
  if (Date.now() - new Date(lead.created_at).getTime() > MAX_AGE_MS) {
    return NextResponse.json({ ok: true, skipped: "too old" });
  }

  const p = (lead.payload || {}) as Record<string, string>;
  const leadEmail = isValidEmail(p.email) ? p.email.trim() : null;

  // ---- 0. Auto-onboarding wykonawcy (studio / grafik) -------------------
  // Konto + welcome mail od razu. Studio z kompletem danych od razu `active`, gdy wlaczona
  // jest automatyczna aktywacja; reszta czeka na reczna
  // (/admin/studia?status=pending). Blad tutaj NIE moze zablokowac alertu.
  let auto: AutoOnboardResult = { done: false };
  try {
    auto = await autoOnboardLead(admin, lead);
  } catch (e) {
    console.error("[lead-alert] auto-onboard threw:", e);
    auto = { done: false, reason: String(e) };
  }
  if (auto.done) {
    // Lead zalatwiony — konto jest w panelu (aktywne albo "Oczekuje").
    await admin
      .from("landing_leads")
      .update({ status: "handled", handled_at: new Date().toISOString() })
      .eq("id", lead.id);
  }

  // ---- 0b. Filtr duplikatów i spamu (zgłoszenia klientów) ---------------
  // Tylko oznacza — lead zostaje 'new', dostaje kartę w agencie. Nie blokuje alertu.
  const ocena: OcenaZgloszenia =
    lead.kind === "zlecenie" ? await filtrujZgloszenie(admin, lead) : { flaga: null };

  // ---- 0c. Automat: zgłoszenie → zlecenie → przypisanie (Etap 7, Faza 1) --
  // Tylko gdy przełącznik w /admin/ustawienia jest WŁ. i filtr niczego nie znalazł.
  // Wyjątek nie blokuje alertu — wynik (albo powód) trafia do maila poniżej.
  let automat: WynikZgloszenia | null = null;
  if (lead.kind === "zlecenie" && !ocena.flaga && (await czyAutoPrzypisanie(admin))) {
    try {
      automat = await automatZgloszenia(admin, lead.id, p.wykonawca?.trim() || null);
    } catch (e) {
      console.error("[lead-alert] automat threw:", e);
      automat = { etap: "brak_zlecenia", powod: `błąd automatu: ${String(e)}` };
    }
  }
  const automatOrderId = automat?.etap === "zlecenie" ? automat.orderId : null;
  const automatOk = automat?.etap === "zlecenie" && automat.wynik.przypisano;

  // ---- 1. Alert do admina ----------------------------------------------
  const rows = Object.entries(p)
    .filter(([, v]) => v && String(v).trim())
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#666;white-space:nowrap;vertical-align:top;">${escapeHtml(
          fieldLabels[k] || k
        )}</td><td style="padding:4px 0;"><strong>${escapeHtml(
          String(v)
        )}</strong></td></tr>`
    )
    .join("");

  const kindLabel = kindLabels[lead.kind] || lead.kind;
  const aktywowano = auto.aktywacja?.stan === "aktywowano";
  const prefiks = aktywowano
    ? "[Aktywowano automatycznie] "
    : ocena.flaga
    ? `[${ETYKIETA_FLAGI[ocena.flaga]}] `
    : automatOk
      ? "[Przypisano automatycznie] "
      : automat
        ? "[Automat: do decyzji] "
        : "";
  const adminSubject = `${prefiks}Nowy lead (${lead.kind}): ${p.nazwa || p.auto || p.miasto || p.email || ""}`.trim();

  let automatNote = "";
  if (automat?.etap === "zlecenie" && automat.wynik.przypisano) {
    const lista = automat.wynik.studia
      .map((s) => `${escapeHtml(s.nazwa)}${s.km != null ? ` (${s.km} km)` : ""}`)
      .join(", ");
    automatNote = `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#f3f9e3;border-radius:8px;"><strong>Zalatwione automatycznie:</strong> zlecenie utworzone i przypisane do: ${lista}. Nic nie musisz robic.</p>`;
  } else if (automat?.etap === "zlecenie") {
    automatNote = `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#fff4e0;border-radius:8px;"><strong>Automat utworzyl zlecenie, ale nie przypisal studiow:</strong> ${escapeHtml(
      automat.wynik.przypisano ? "" : automat.wynik.powod
    )}. Karta czeka w agencie.</p>`;
  } else if (automat) {
    automatNote = `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#fff4e0;border-radius:8px;"><strong>Automat nie utworzyl zlecenia:</strong> ${escapeHtml(
      automat.powod
    )}. Zamien zgloszenie recznie w skrzynce leadow.</p>`;
  }

  const flagaNote = ocena.flaga
    ? `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#fff4e0;border-radius:8px;"><strong>${escapeHtml(
        ETYKIETA_FLAGI[ocena.flaga]
      )}:</strong> ${escapeHtml(ocena.powody.join("; "))}. Automat tego zgloszenia nie przetworzy — karta czeka w agencie.</p>`
    : "";

  const mailNote = `mail powitalny ${auto.welcomeSent ? "wyslany" : "NIE wyslany — skontaktuj sie recznie"}`;
  const powodyNote =
    auto.aktywacja?.stan === "do_decyzji"
      ? `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#fff4e0;border-radius:8px;"><strong>Nie aktywowano automatycznie:</strong> ${escapeHtml(auto.aktywacja.powody.join("; "))}.</p>`
      : "";

  const autoNote = flagaNote + automatNote + powodyNote + (aktywowano
    ? `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#f3f9e3;border-radius:8px;"><strong>Studio aktywowane automatycznie</strong> (komplet danych), ${mailNote}. Od teraz moze dostawac zlecenia. Nikt nie ogladal prac — jesli cos sie nie zgadza, kliknij Zawies w panelu.</p>`
    : auto.done
    ? `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#f3f9e3;border-radius:8px;">Konto zalozone automatycznie (status: oczekuje), ${mailNote}. Wykonawca nie dostanie zlecen, dopoki nie klikniesz Aktywuj.</p>`
    : auto.reason
    ? `<p style="font-size:14px;margin:0 0 16px;padding:10px 12px;background:#fff4e0;border-radius:8px;">Auto-onboarding pominiety: ${escapeHtml(auto.reason)}. Uzyj przycisku w skrzynce leadow.</p>`
    : "");

  const adminHtml = emailLayout({
    title: "Nowe zgloszenie z formularza",
    body: `<p style="font-size:14px;color:#666;margin:0 0 16px;">Typ: ${escapeHtml(
      kindLabel
    )}</p>
      ${autoNote}<table style="font-size:14px;line-height:1.5;border-collapse:collapse;">${rows}</table>`,
    ctaUrl: automatOrderId
      ? `${APP_URL}/admin/zlecenia/${automatOrderId}`
      : aktywowano
        ? `${APP_URL}/admin/studia/${auto.studioId}`
      : auto.done
        ? `${APP_URL}/admin/${auto.kind === "grafik" ? "graficy" : "studia"}?status=pending`
        : lead.kind === "wykonawca-freelancer"
          ? `${APP_URL}/admin/leady-freelancer`
          : `${APP_URL}/admin/leady?status=new`,
    ctaLabel: automatOrderId ? "Otworz zlecenie" : aktywowano ? "Obejrzyj profil" : auto.done ? "Sprawdz portfolio i aktywuj" : "Otworz skrzynke leadow",
    footer:
      "Lead klienta zamienisz na zlecenie jednym kliknieciem w panelu. Zglaszajacy dostal juz automatyczne potwierdzenie.",
  });

  // replyTo: odpisujesz prosto do zglaszajacego z poziomu swojej skrzynki.
  const adminSent = await sendEmail(
    ADMIN_EMAIL,
    adminSubject,
    adminHtml,
    {
      ...(leadEmail ? { replyTo: leadEmail } : {}),
      log: { event: "lead_admin_alert", recipientRole: "admin", leadId: lead.id },
    }
  );

  // SMS do admina o nowym zleceniu klienta (opcjonalny: bez SMSAPI_TOKEN/ADMIN_PHONE pomijany).
  // Wykonawcy (studio/grafik/freelancer) mają własny alert mailowy — SMS tylko dla klientów.
  // Zlecenie załatwione przez automat nie wymaga reakcji — SMS tylko wtedy, gdy trzeba coś zrobić.
  if (lead.kind === "zlecenie" && !automatOk) {
    await sendSms(process.env.ADMIN_PHONE, `ZlecOklejanie: nowe zlecenie ${[p.auto, p.miasto].filter(Boolean).join(", ")}. Agent: ${APP_URL}/admin/agent`, {
      event: "lead_admin_sms",
      recipientRole: "admin",
      leadId: lead.id,
    });
  }

  // ---- 2. Autoresponder do zglaszajacego --------------------------------
  // Adres pochodzi z bazy (rekord wstawiony przez formularz), nie z requestu.
  let replySent = false;
  if (leadEmail && !auto.done) {
    const name = escapeHtml((p.nazwa || "").trim().split(/\s+/)[0] || "");
    const tpl = autoReply(lead.kind, name);
    replySent = await sendEmail(
      leadEmail,
      tpl.subject,
      emailLayout({
        title: tpl.title,
        body: tpl.body,
        ctaUrl: tpl.ctaUrl,
        ctaLabel: tpl.ctaLabel,
        footer: tpl.footer,
      }),
      {
        replyTo: ADMIN_EMAIL,
        log: { event: "lead_autoreply", recipientRole: "lead", leadId: lead.id },
      }
    );
  }

  // ---- 3. Automat przypisał studia → klient dowiaduje się, kto dostał zlecenie ----
  if (automat?.etap === "zlecenie" && automat.wynik.przypisano) {
    await sendClientAssignedEmail(admin, automat.orderId, automat.wynik.studia.map((s) => s.id));
  }

  return NextResponse.json({
    ok: true,
    adminSent,
    replySent,
    autoOnboarded: auto.done,
    autoAktywacja: auto.aktywacja?.stan ?? null,
    flaga: ocena.flaga,
    automat: automat ? { etap: automat.etap, przypisano: Boolean(automatOk), orderId: automatOrderId } : null,
  });
}
