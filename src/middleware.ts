import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Typ pojedynczego ciasteczka przekazywanego przez Supabase do setAll()
type CookieToSet = { name: string; value: string; options: CookieOptions };

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll(); },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;

  // Publiczne ścieżki — nie wymagają logowania
  // Publiczny webhook: Supabase (pg_net) nie wysyla ciasteczek sesji, wiec
  //  /api/lead-alert musi ominac guard. Endpoint broni sie sam (staly odbiorca,
  //  tresc z bazy po ID, tylko swieze leady) — patrz src/app/api/lead-alert.
  // /api/cron/* broni się sam (CRON_SECRET); /api/p24/webhook — podpis P24 + verify (src/lib/platnosci.ts); /o/<token> = odpowiedź studia z linku, /k/<token> = oferty klienta z linku (HMAC, bez logowania).
  // /sitemap.xml i /robots.txt muszą być publiczne: sitemapa katalogu jest serwowana pod
  //  zlecoklejanie.pl/sitemap-wykonawcy.xml (proxy Netlify) — za logowaniem zwracała 404.
  const publicPaths = ["/login", "/auth/callback", "/auth/confirm", "/api/lead-alert", "/api/p24/webhook", "/api/cron", "/o/", "/k/", "/wykonawca", "/wykonawcy", "/sitemap.xml", "/robots.txt"];
  if (publicPaths.some((p) => pathname.startsWith(p))) {
    return supabaseResponse;
  }

  // Brak użytkownika → redirect na login
  if (!user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // Sprawdź rolę i uprawnienia do ścieżki
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const role = profile?.role;

  // Blokuj dostęp do paneli innych ról
  if (pathname.startsWith("/admin") && role !== "admin") {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (pathname.startsWith("/studio") && role !== "studio") {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (pathname.startsWith("/klient") && role !== "client") {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (pathname.startsWith("/grafik") && role !== "designer") {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
