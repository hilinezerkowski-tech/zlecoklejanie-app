"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { wybierzZTokenu } from "./actions";

export function WybierzButton({ token, quoteId, studio }: { token: string; quoteId: string; studio: string }) {
  const router = useRouter();
  const [potwierdz, setPotwierdz] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function wybierz() {
    setError(null);
    start(async () => {
      const r = await wybierzZTokenu(token, quoteId);
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  if (!potwierdz) {
    return (
      <button
        onClick={() => setPotwierdz(true)}
        className="w-full sm:w-auto px-5 py-3 bg-brand-lime text-brand-grafit text-sm font-bold rounded-lg hover:opacity-90 transition"
      >
        Wybierz to studio
      </button>
    );
  }
  return (
    <div>
      <p className="text-sm text-brand-chrom mb-3">
        Wybrać {studio}? Studio dostanie Twój e-mail, a pozostałe oferty zostaną odrzucone.
      </p>
      <div className="flex gap-3">
        <button
          onClick={wybierz}
          disabled={pending}
          className="px-5 py-3 bg-brand-lime text-brand-grafit text-sm font-bold rounded-lg disabled:opacity-50 transition"
        >
          {pending ? "Wybieranie…" : "Tak, wybieram"}
        </button>
        <button
          onClick={() => setPotwierdz(false)}
          disabled={pending}
          className="px-4 py-3 text-sm text-brand-chrom hover:text-brand-kosc transition"
        >
          Anuluj
        </button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
    </div>
  );
}
