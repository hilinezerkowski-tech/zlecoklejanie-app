-- =============================================
-- 035: ochrona roli w profiles (audyt 15.12.2026, punkty K1 i K2)
--
-- K1: polityka UPDATE z 001 pozwala właścicielowi wiersza zmienić KAŻDĄ kolumnę,
--     także role → zalogowany klient/studio mógł nadać sobie 'admin'.
-- K2: handle_new_user (004) brał rolę z raw_user_meta_data, które przy
--     rejestracji przez publiczne API ustawia sam rejestrujący.
--
-- Rolę nadaje wyłącznie kod serwerowy (service role) po createUser:
-- admin/studia, admin/graficy, admin/zlecenia, onboarding, zlecenie-z-leada.
--
-- Porównane z produkcją 22.12.2026: handle_new_user = 004, polityka UPDATE = 001,
-- brak triggerów na profiles, SELECT admina przez get_my_role() — bez zmian.
--
-- Migracja idempotentna, nie zmienia żadnych danych. Uruchamia Wojtek w SQL Editorze.
-- =============================================

BEGIN;

-- 1. Chronione pola: sesja z przeglądarki (anon / authenticated) ich nie zmieni,
--    chyba że to admin. Service role, SQL Editor i Supabase Auth przechodzą.
--    SECURITY DEFINER: sprawdzenie admina czyta profiles z pominięciem RLS.
CREATE OR REPLACE FUNCTION public.trg_profiles_chron_pola()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'To pole zmienia tylko administrator.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_profiles_chron_pola ON public.profiles;
CREATE TRIGGER trg_profiles_chron_pola
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_profiles_chron_pola();

-- 2. Polityka UPDATE: tylko własny wiersz, przed i po zmianie.
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- 3. Nowe konto zawsze jako 'client'; metadane rejestracji nie decydują o roli.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  -- Nigdy nie blokuj utworzenia konta auth.
  BEGIN
    INSERT INTO public.profiles (id, email, role)
    VALUES (new.id, new.email, 'client'::public.user_role)
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_new_user failed: %', SQLERRM;
  END;
  RETURN new;
END;
$fn$;

COMMIT;
