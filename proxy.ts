import { NextResponse, type NextRequest } from "next/server";
import { authMiddleware } from "next-firebase-auth-edge";
import { DUMMY_MODE } from "@/lib/db/dummy-dir";
import { devAuthBypassEnabled } from "@/lib/auth/dev-bypass";
import {
  TWO_STEP_PASS_COOKIE,
  isValidTwoStepPass,
  previewTwoStepBypassEnabled,
  twoStepEnabled,
} from "@/lib/auth/two-step-pass";

const PUBLIC_PATHS = [
  "/ctest",
  "/get-app",
  // Candidate no-login forms (migration 0221). `/c/<token>` lets someone who is
  // not an employee yet fill in their own details and sign the policies without
  // creating an account on os.altuscorp.in, and `/c/resume` mails them a fresh
  // link. Public HERE only in the sense that the cookie middleware must not
  // bounce them to /login — the pages themselves are NOT unguarded: every one of
  // them resolves the token through resolveAccessLink() and renders nothing
  // without a live, unrevoked, unexpired link. See lib/hr/candidate/access-link.ts.
  "/c",
  "/login",
  "/forgot-password",
  "/set-password",
  "/welcome",
  "/terms",
  "/privacy",
];

const PUBLIC_API = [
  // Sign-in itself: the server checks the password here (account lockout), so
  // it is by definition reached WITHOUT a session. Without this exclusion the
  // middleware redirects every sign-in attempt to /login and nobody can log in.
  "/api/auth/login",
  // Step two of sign-in (the emailed code). The person has no session yet —
  // these routes are what give them one.
  "/api/auth/two-step/",
  "/api/auth/session",
  "/api/auth/signout",
  "/api/health",
  // Cron routes are authenticated by their own `Authorization: Bearer <CRON_SECRET>`
  // check inside the route handler (see e.g. app/api/cron/digest/route.ts).
  // Without this exclusion, the auth middleware redirects them to /login
  // before the route can verify CRON_SECRET — silently breaking every
  // Vercel cron invocation.
  "/api/cron/",
  // Native-app endpoints authenticate via `Authorization: Bearer <firebaseIdToken>`
  // inside the route (lib/auth/mobile.ts) — there's no session cookie, so the
  // cookie-based auth middleware must skip them or it 307s the app to /login.
  "/api/mobile/",
];

// PWA assets — must be reachable without auth so the browser can install
// the app and register the Service Worker before the user signs in.
const PUBLIC_FILES = ["/manifest.json", "/sw.js"];

/**
 * DEVELOPMENT ONLY — the fixture-data UI previews under `app/ui-preview/`.
 *
 * They exist so a layout can be looked at when the database is unreachable, and
 * the auth check itself is a database read, so they have to skip it. The list is
 * EMPTY in a production build: this cannot become a way in, because the route is
 * not public there and `app/ui-preview/*` calls `notFound()` as well.
 */
const DEV_PUBLIC_PATHS = process.env.NODE_ENV === "production" ? [] : ["/ui-preview"];

function isPublic(pathname: string): boolean {
  if (PUBLIC_FILES.includes(pathname)) return true;
  if (PUBLIC_API.some((p) => pathname.startsWith(p))) return true;
  return [...PUBLIC_PATHS, ...DEV_PUBLIC_PATHS].some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

/**
 * Redirect to /login while CLEARING the session cookie. A token that fails
 * verification/refresh (e.g. its refresh token was revoked on sign-out) must be
 * dropped here — otherwise the dead-but-decodable cookie keeps /login thinking
 * the user is signed in, and /login ⟷ app bounce forever. Clearing it lets the
 * loop self-heal: the next /login render sees no cookie and shows the form.
 */
function redirectClearingSession(url: URL): NextResponse {
  const res = NextResponse.redirect(url);
  // EVERY name the session can occupy. With `enableMultipleCookies: true` the
  // session is split into `__session.id` / `.refresh` / `.custom` / `.sig`;
  // the bare `__session` is kept in the list so a cookie minted BEFORE that
  // change is still cleared, rather than lingering as an undecodable cookie
  // that keeps this redirect firing forever — the exact loop this function
  // exists to break.
  for (const name of [
    "__session",
    "__session.id",
    "__session.refresh",
    "__session.custom",
    "__session.sig",
  ]) {
    res.cookies.set(name, "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" &&
        process.env.ALLOW_INSECURE_COOKIES !== "true",
    });
  }
  return res;
}

/**
 * Local no-login mode — the inline twin of `localSessionEnabled()` in
 * lib/auth/local-session.ts. It is duplicated rather than imported because that
 * module is `server-only` and this file is the request interceptor; the two
 * MUST stay in lock-step.
 *
 * When on, the whole auth middleware is skipped and /login is folded into /hub.
 * The `VERCEL`/`VERCEL_ENV` guard, and the NODE_ENV floor beneath it, mean a
 * stray DISABLE_AUTH=true in a deployment's environment can never take the
 * login wall down - on Vercel or anywhere else.
 */
function localSessionEnabled(): boolean {
  if (process.env.VERCEL || process.env.VERCEL_ENV) return false;
  if (process.env.NODE_ENV === "production") return false;
  return process.env.DISABLE_AUTH === "true";
}

/**
 * Android mobile browsers are pushed to the native-app install screen (/get-app)
 * — we've retired the responsive web UI on Android in favour of the native app.
 * iOS + desktop are untouched. Detection requires a real browser UA (Mozilla +
 * Android + Mobile); the native app itself calls only /api/mobile/* over OkHttp
 * (UA "okhttp/…", no "Mozilla") so it never matches — and /api is excluded
 * regardless, so no app/data traffic is ever rewritten. Rewrite (not redirect)
 * keeps the typed URL and avoids history/loop churn.
 */
function isAndroidMobileBrowser(userAgent: string): boolean {
  return (
    /Mozilla/i.test(userAgent) &&
    /Android/i.test(userAgent) &&
    /Mobile/i.test(userAgent)
  );
}

// Next.js 16: the request-interception convention is `proxy.ts` exporting an
// async `proxy` (formerly `middleware.ts` / `middleware`). It runs on the
// Node.js runtime — REQUIRED by next-firebase-auth-edge ≥1.12 on Next 16: the
// legacy middleware/Edge path hands jose a raw key and throws
// "Key for the RS256 algorithm must be … Received an instance of Uint8Array".
export async function proxy(request: NextRequest) {
  // DEV_AUTH_BYPASS=true (.env.local, non-production only) — skip Firebase
  // session verification entirely. See lib/auth/dev-bypass.ts. Mirrors the
  // real handleValidToken branch below (same "/" → /hub redirect, same
  // x-pathname header) so the (app) layout behaves identically either way.
  if (devAuthBypassEnabled()) {
    if (request.nextUrl.pathname === "/") {
      return NextResponse.redirect(new URL("/hub", request.url));
    }
    const headers = new Headers(request.headers);
    headers.set("x-pathname", request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  }

  const pathname = request.nextUrl.pathname;
  if (
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/get-app") &&
    !pathname.startsWith("/_next/") &&
    isAndroidMobileBrowser(request.headers.get("user-agent") ?? "")
  ) {
    return NextResponse.rewrite(new URL("/get-app", request.url));
  }

  // Local no-login mode: no cookie to verify, so hand every request straight
  // through with the identity headers the app layout expects, and send the two
  // "signed out" entry points (/ and /login) to the hub — the app starts there.
  if (localSessionEnabled()) {
    if (pathname === "/" || pathname === "/login" || pathname.startsWith("/login/")) {
      return NextResponse.redirect(new URL("/hub", request.url));
    }
    const headers = new Headers(request.headers);
    headers.set("x-pathname", pathname);
    return NextResponse.next({ request: { headers } });
  }

  if (isPublic(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  // DUMMY MODE — every route is public. The cookie check below would redirect
  // to /login, and there is nothing to sign in to: Firebase is not contacted and
  // lib/auth/current.ts hands back the seeded dummy employee instead. Guarded on
  // NODE_ENV inside DUMMY_MODE, so a production build never takes this branch.
  //
  // It must still do the TWO things `handleValidToken` does below, because they
  // are not authentication — they are how the app knows where it is:
  //
  //   · `x-pathname`. Server Components cannot read the request path, so layouts
  //     read this header instead. Without it `workspaceForPath()` sees "/" and
  //     reports NO workspace, and `DashboardHeader` renders its retired
  //     horizontal header (it returns null only INSIDE a workspace) on top of
  //     the layout's own top bar — two stacked headers on every page. The
  //     workspace access checks and the daily-gate scoping read it too.
  //   · the "/" → /hub redirect, so the root lands somewhere real.
  if (DUMMY_MODE) {
    if (pathname === "/") {
      return NextResponse.redirect(new URL("/hub", request.url));
    }
    const forwarded = new Headers(request.headers);
    forwarded.set("x-pathname", pathname);
    return NextResponse.next({ request: { headers: forwarded } });
  }

  // Self-heal a stale/garbage `__session` cookie. A legacy cookie signed with a
  // DIFFERENT algorithm (e.g. an old RS256-header token from a prior auth scheme)
  // makes next-firebase-auth-edge's HS256 custom-JWT verifier throw a hard
  // "RS256 … Received an instance of Uint8Array" — which its own handleError does
  // NOT catch, 500ing every request in a way the user can't escape (they can't
  // reach /login to sign out). Wrapping the whole call turns that dead-end into a
  // clean redirect-to-login that CLEARS the cookie, so the very next request is
  // cookie-free and the login form renders. Valid HS256 cookies never reach here.
  try {
    return await authMiddleware(request, {
    loginPath: "/api/auth/session",
    logoutPath: "/api/auth/signout",
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY!,
    cookieName: "__session",
    // SPLIT ACROSS SEVERAL COOKIES. A Firebase session cookie carries both the
    // ID token and the refresh token, and Chrome SILENTLY DISCARDS any single
    // cookie over 4 KB - no error, the Set-Cookie simply does not stick. The
    // symptom is login appearing to succeed (the mint route returns 200, the
    // 50-byte att_device cookie lands) and then every page bouncing to
    // /login?next=... because __session was never stored.
    //
    // THIS MUST STAY IDENTICAL IN ALL THREE PLACES that touch the cookie -
    // setAuthCookies (app/api/auth/session/route.ts), authMiddleware (proxy.ts)
    // and getTokens (lib/auth/session.ts). They agree on the cookie NAMES, so
    // changing it in one place alone makes the other two unable to read what it
    // wrote - which fails exactly like this bug.
    enableMultipleCookies: true,
    cookieSignatureKeys: [
      process.env.COOKIE_SECRET_CURRENT!,
      process.env.COOKIE_SECRET_PREVIOUS!,
    ],
    cookieSerializeOptions: {
      path: "/",
      httpOnly: true,
      // Override with ALLOW_INSECURE_COOKIES=true for HTTP local-server deploys
      // (LAN-only Windows install on http://<ip>:3000 without TLS).
      secure: process.env.NODE_ENV === "production" && process.env.ALLOW_INSECURE_COOKIES !== "true",
      sameSite: "lax" as const,
      // Persistent cookie (14 days) so users stay signed in across browser
      // restarts — the normal "remember me" behaviour. Paired with
      // browserLocalPersistence in lib/firebase/client.ts + the session-mint
      // route's matching maxAge. Refresh extends it on each authed request.
      maxAge: 14 * 24 * 60 * 60,
    },
    serviceAccount: {
      projectId: process.env.FIREBASE_PROJECT_ID!,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
      privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
    },
    // Verify token signatures locally using cached Google public keys
    // instead of calling Firebase per request. `checkRevoked: true` adds a
    // round-trip to Google on EVERY request (including RSC prefetches),
    // which on a remote DB region compounds with the DB latency on each
    // navigation. We trade that for slightly stale revocation: a forced
    // sign-out propagates on the next token refresh (max 1 hour) rather
    // than instantly. Signing-key rotation is still picked up live.
    checkRevoked: false,
    handleValidToken: async (tokens, headers) => {
      // ── TWO-STEP PASS, CHECKED ON EVERY REQUEST ─────────────────────────
      //
      // A session alone is not enough: the browser must also hold today's
      // two-step pass (lib/auth/two-step-pass.ts). The pass ends at midnight
      // IST while the session cookie can live for 14 days, so this is what
      // makes "asked again the next day" true for someone who never signed
      // out. No pass, yesterday's, or one issued to a different person → the
      // session is dropped and they sign in again: password, then code.
      if (twoStepEnabled() && !previewTwoStepBypassEnabled()) {
        const pass = request.cookies.get(TWO_STEP_PASS_COOKIE)?.value;
        if (!(await isValidTwoStepPass(pass, tokens.decodedToken.uid))) {
          const url = request.nextUrl.clone();
          url.pathname = "/login";
          url.search = "";
          if (request.nextUrl.pathname !== "/") {
            url.searchParams.set("next", request.nextUrl.pathname);
          }
          url.searchParams.set("reason", "two-step");
          return redirectClearingSession(url);
        }
      }
      // The app root is the HUB. Send authed users hitting "/" straight to
      // /hub (the WMS dashboard lives at /dashboard now) — before the (app)
      // layout even runs.
      if (request.nextUrl.pathname === "/") {
        return NextResponse.redirect(new URL("/hub", request.url));
      }
      // Expose the current path to Server Components (layouts can't read it).
      // The (app) layout uses this to scope the WMS-only daily-loop gates.
      headers.set("x-pathname", request.nextUrl.pathname);
      return NextResponse.next({ request: { headers } });
    },
    handleInvalidToken: async () => {
      // ── WHY THIS LOGS AT ALL ─────────────────────────────────────────────
      //
      // This branch is the one place that produces `/login?next=<path>`, and it
      // used to be SILENT — which is what made the 2026-09-12 login loop cost a
      // day. Sign-in returned 200, the cookie was minted, and then every page
      // bounced here with nothing in the logs to say whether the cookie had
      // arrived and failed to verify, or had never reached the browser at all.
      // Those two have completely different causes and the redirect looks
      // identical for both.
      //
      // So: log the FACTS that separate them, permanently. This is not
      // temporary instrumentation — being unable to tell "signed out" from
      // "misconfigured" is the actual defect.
      //
      //   cookiePresent false → the browser never stored it: Secure over plain
      //                         http, over the 4 KB cap, wrong host scope, or a
      //                         proxy stripping Set-Cookie
      //   cookiePresent true  → it is there and will not verify: mismatched
      //                         COOKIE_SECRET_*, clock skew, or a Firebase
      //                         project mismatch
      //
      // NEVER log the cookie VALUE — it is a live session credential. Length
      // and presence are enough to choose a branch.
      const rawSingle = request.cookies.get("__session")?.value;
      const rawSplit = ["id", "refresh", "custom", "sig"]
        .map((p) => request.cookies.get(`__session.${p}`)?.value)
        .filter(Boolean);
      console.error("[auth] invalid session, redirecting to /login", {
        path: request.nextUrl.pathname,
        cookiePresent: Boolean(rawSingle) || rawSplit.length > 0,
        singleCookieLength: rawSingle?.length ?? 0,
        splitCookieCount: rawSplit.length,
        splitCookieTotalLength: rawSplit.reduce((n, v) => n + (v?.length ?? 0), 0),
        proto: request.headers.get("x-forwarded-proto"),
        host: request.headers.get("host"),
      });
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", request.nextUrl.pathname);
      return redirectClearingSession(url);
    },
    handleError: async (error) => {
      console.error("auth middleware error", error);
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return redirectClearingSession(url);
    },
    });
  } catch (err) {
    // A throw that escaped handleError (e.g. the stale-cookie RS256 crypto crash).
    // Clear the offending cookie and bounce to /login so the app self-heals.
    console.error("auth proxy fatal — clearing session cookie", err);
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return redirectClearingSession(url);
  }
}

export const config = {
  matcher: [
    // Native-app and cron handlers authenticate themselves. Keeping them out
    // of this cookie-auth proxy avoids a redundant function hop on every call:
    //   mobile -> Firebase bearer + registered-device check in the route
    //   cron   -> CRON_SECRET bearer check in the route
    // tests/unit/proxy-matcher.test.ts keeps both invariants fail-closed when a
    // new handler is added under either excluded prefix.
    // models/ -> public face-api weights (~12 MB). Through the proxy every file
    //   paid a session check and could not be cached, so each punch re-downloaded
    //   them slowly. They are open-source model weights: nothing to protect.
    "/((?!_next/static|_next/image|favicon.ico|api/mobile(?:/|$)|api/cron(?:/|$)|models/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|xlsx|woff2|woff|ttf|otf|css)$).*)",
  ],
};
