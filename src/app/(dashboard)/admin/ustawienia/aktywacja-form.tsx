"use client";

import { useState, useTransition } from "react";
import { ustawAutoAktywacje } from "./actions";

/** Przełącznik automatycznej aktywacji studiów po rejestracji. Startuje WYŁ. */
export function AktywacjaForm({
  autoAktywacja,
  autoPrzypisanie,
}: {
  autoAktywacja: boolean;
  /** Stan sąsiedniego przełącznika — od niego zależy, czy nowe studio od razu dostaje zlecenia. */
  autoPrzypisanie: boolean;
}) {
  const [wlaczone, setWlaczone] = useState(autoAktywacja);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function przelacz(v: boolean) {
    setMsg(null);
    start(async () => {
      const r = await ustawAutoAktywacje(v);
      if (r.ok) setWlaczone(v);
      setMsg({
        ok: r.ok,
        text: r.ok ? (v ? "Automatyczna aktywacja włączona." : "Automatyczna aktywacja wyłączona.") : r.error,
      });
    });
  }

  return (
    <div className="bg-brand-grafit-light border border-brand-border rounded-2xl p-6 mb-6">
      <h2 className="font-semibold mb-1">Nowe studia</h2>
      <p className="text-sm text-brand-chrom mb-4">
        Dotyczy nowych zgłoszeń z formularza. Studia, które już czekają, aktywujesz ręcznie.
      </p>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={wlaczone}
          disabled={pending}
          onChange={(e) => przelacz(e.target.checked)}
          className="mt-1"
        />
        <span className="text-sm">
          <strong>Automatyczna aktywacja studiów</strong>
          <br />
          <span className="text-brand-chrom">
            Wyłączone: każde nowe studio czeka na „Aktywuj”. Włączone: studio z kodem pocztowym, telefonem, usługą
            i linkiem do prac jest aktywne od razu, a Ty dostajesz o tym maila. Niepełne zgłoszenia i powtórzone dane
            (telefon, nazwa, Instagram, strona) czekają na Twoją decyzję.
          </span>
        </span>
      </label>

      {autoPrzypisanie && (
        <p className="mt-4 text-sm text-amber-400">
          Automatyczne przypisywanie zleceń jest włączone: studio aktywowane automatycznie może dostać zlecenie, zanim
          obejrzysz jego prace.
        </p>
      )}

      {msg && <p className={`mt-4 text-sm ${msg.ok ? "text-brand-lime" : "text-red-400"}`}>{msg.text}</p>}
    </div>
  );
}
