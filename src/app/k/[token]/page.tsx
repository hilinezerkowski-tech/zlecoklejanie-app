import type { Metadata } from "next";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { sprawdzTokenKlienta } from "@/lib/action-links";
import { formatCeny, formatDni } from "@/lib/mail-oferta";
import { labelUslugi } from "@/lib/uslugi";
import { MessageThread, type ThreadMessage } from "@/components/ui/message-thread";
import { WybierzButton } from "./wybierz-button";

// Oferty jednego zlecenia z linku w mailu „Nowa oferta”. Link może trafić w cudze ręce, więc
// strona NIE pokazuje opisu (bywa w nim telefon), zdjęć, e-maila klienta ani kontaktu do studia.
// Pokazuje rozmowy ze studiami, żeby klient mógł odpisać bez logowania.
export const metadata: Metadata = {
  title: "Oferty na Twoje zlecenie — ZlecOklejanie.pl",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

function Ramka({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-brand-grafit text-brand-kosc px-4 py-10">
      <div className="max-w-2xl mx-auto">
        <p className="text-xl font-extrabold mb-6">
          zlec<span className="text-brand-lime">oklejanie</span>.pl
        </p>
        {children}
      </div>
    </main>
  );
}

function Komunikat({ tytul, tekst }: { tytul: string; tekst: string }) {
  return (
    <Ramka>
      <h1 className="text-xl font-bold mb-2">{tytul}</h1>
      <p className="text-sm text-brand-chrom mb-6">{tekst}</p>
      <Link href="/login" className="text-brand-lime text-sm underline">
        Zaloguj się swoim e-mailem
      </Link>
    </Ramka>
  );
}

export default async function OfertyKlientaPage({ params }: { params: { token: string } }) {
  noStore(); // bez tego Next zapamiętuje odpowiedzi bazy i strona pokazuje stary status zlecenia
  const t = sprawdzTokenKlienta(params.token);
  if (!t.ok) {
    return t.powod === "wygasl" ? (
      <Komunikat
        tytul="Ten link wygasł"
        tekst="Linki działają 7 dni. Oferty nadal są na Twoim koncie: zaloguj się e-mailem podanym w zgłoszeniu, bez hasła."
      />
    ) : (
      <Komunikat tytul="Link jest nieprawidłowy" tekst="Skopiuj cały adres z wiadomości albo zaloguj się na swoje konto." />
    );
  }

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, service_type, car_brand, car_model, city, status, chosen_quote_id")
    .eq("id", t.orderId)
    .maybeSingle();
  if (!order) return <Komunikat tytul="Nie znaleziono zlecenia" tekst="Zlecenie mogło zostać usunięte." />;
  if (order.status === "cancelled") {
    return <Komunikat tytul="Zlecenie anulowane" tekst="Tego zlecenia nie można już rozstrzygnąć." />;
  }

  const { data: quotes } = await admin
    .from("quotes")
    .select("id, studio_id, price_min, price_max, estimated_days, comment")
    .eq("order_id", order.id)
    .order("price_min", { ascending: true });
  const ids = Array.from(new Set((quotes ?? []).map((q) => q.studio_id)));
  const { data: studios } = ids.length
    ? await admin.from("studios").select("id, business_name, slug, verified_at, deleted_at").in("id", ids)
    : { data: [] };
  const studio = new Map((studios ?? []).map((s) => [s.id, s]));

  const { data: wiadomosci } = await admin
    .from("order_messages")
    .select("id, studio_id, sender_role, body, created_at")
    .eq("order_id", order.id)
    .order("created_at", { ascending: true });
  const rozmowa = (studioId: string) =>
    (wiadomosci ?? [])
      .filter((m) => m.studio_id === studioId)
      .map(({ id, sender_role, body, created_at }) => ({ id, sender_role, body, created_at })) as ThreadMessage[];

  if (order.status === "chosen" || order.status === "completed") {
    const wybrana = (quotes ?? []).find((q) => q.id === order.chosen_quote_id);
    const nazwa = (wybrana && studio.get(wybrana.studio_id)?.business_name) || "wybrane studio";
    return (
      <Ramka>
        <h1 className="text-xl font-bold mb-2">Wybrane studio: {nazwa}</h1>
        <p className="text-sm text-brand-chrom mb-6">
          Napisz do studia tutaj, dostanie powiadomienie e-mailem. Kontakt do studia wysłaliśmy też na Twój e-mail.
        </p>
        {wybrana && (
          <div className="bg-brand-grafit-light border border-brand-border rounded-2xl p-5">
            <MessageThread
              token={params.token}
              orderId={order.id}
              studioId={wybrana.studio_id}
              viewer="client"
              messages={rozmowa(wybrana.studio_id)}
              otherPartyName={nazwa}
              canWrite={order.status === "chosen"}
              closedNote="Zlecenie zakończone, rozmowa zamknięta."
            />
          </div>
        )}
      </Ramka>
    );
  }

  // Oferty studiów usuniętych przez admina znikają z porównania (jak w panelu klienta)
  const lista = (quotes ?? []).filter((q) => studio.has(q.studio_id) && !studio.get(q.studio_id)!.deleted_at);
  const auto = [order.car_brand, order.car_model].filter(Boolean).join(" ");

  return (
    <Ramka>
      <h1 className="text-2xl font-bold mb-1">Oferty na Twoje zlecenie</h1>
      <p className="text-brand-chrom mb-6 text-sm">
        {[labelUslugi(order.service_type), auto, order.city].filter(Boolean).join(" · ")}
      </p>

      {lista.length === 0 && <p className="text-sm text-brand-chrom">Nie ma teraz aktywnych ofert.</p>}
      <div className="space-y-4">
        {lista.map((q) => {
          const s = studio.get(q.studio_id)!;
          return (
            <div key={q.id} className="bg-brand-grafit-light border border-brand-border rounded-2xl p-5">
              <p className="font-semibold">
                {s.business_name}
                {s.verified_at && <span className="ml-2 text-xs text-teal-400">✓ Zweryfikowane</span>}
              </p>
              <p className="mt-2 text-2xl font-bold text-brand-lime">{formatCeny(q.price_min, q.price_max)}</p>
              {q.estimated_days != null && (
                <p className="text-sm text-brand-chrom">Czas realizacji: {formatDni(q.estimated_days)}</p>
              )}
              {q.comment && <p className="mt-3 text-sm whitespace-pre-wrap break-words">{q.comment}</p>}
              {s.slug && (
                <a
                  href={`https://zlecoklejanie.pl/wykonawca/${s.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-block text-sm text-brand-chrom underline"
                >
                  Zobacz profil studia
                </a>
              )}
              <div className="mt-4">
                <WybierzButton token={params.token} quoteId={q.id} studio={s.business_name} />
              </div>
              <MessageThread
                token={params.token}
                orderId={order.id}
                studioId={q.studio_id}
                viewer="client"
                messages={rozmowa(q.studio_id)}
                otherPartyName={s.business_name}
                canWrite
              />
            </div>
          );
        })}
      </div>

      <p className="mt-6 text-xs text-brand-chrom">
        To wstępne wyceny, ostateczną cenę studio poda po obejrzeniu auta. Umowę zawierasz z wykonawcą — on odpowiada za
        wykonanie, cenę i reklamacje.
      </p>
    </Ramka>
  );
}
