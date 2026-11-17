import path from "node:path";
import type { NextConfig } from "next";

// The @sparticuz/chromium binary pack (pnpm-hoisted, any version) — traced into
// the rich-letter PDF routes so executablePath() finds it at runtime on Vercel.
const CHROMIUM_BIN =
  "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**";

// Security response headers (applied to every route). The CSP is deliberately
// BALANCED: strict on the structural directives that stop clickjacking / base-tag
// / form-hijack / plugin embeds (frame-ancestors, base-uri, form-action,
// object-src), but permissive on script/style/connect where the app legitimately
// needs it — inline <style>/style= are used app-wide, and it talks to Firebase +
// Supabase (+ realtime wss) over https. `unsafe-inline`/`unsafe-eval` are kept so
// a live app used by real staff doesn't break; a nonce/hash-based script CSP is a
// separate hardening pass. Stored-HTML XSS is closed at the source (sanitised on
// save) rather than relying on CSP alone.
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  // va.vercel-scripts.com is named because app/layout.tsx renders
  // <SpeedInsights />, whose script is served from there. Without it the policy
  // blocked the very script the app asks for, logging a CSP violation on every
  // page load. Named explicitly rather than widening script-src to https:.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://va.vercel-scripts.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https: wss:",
  "frame-src 'self' https:",
  "media-src 'self' blob: https:",
  "worker-src 'self' blob:",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // The app USES camera (attendance selfie / work camera), microphone and
  // geolocation (geofence) — allow those to self; deny the rest by default.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  /**
   * WHERE THE BUILD OUTPUT GOES — overridable, so DUMMY MODE can run BESIDE the
   * real dev server instead of instead of it.
   *
   * Next refuses to start a second `next dev` from the same directory ("Another
   * next dev server is already running"), because both would fight over
   * `.next/`. That made the dummy sandbox an either/or: stop the server pointed
   * at the real database, or do not look at dummy data. Giving the sandbox its
   * own output directory lets both run — :3000 on the real data, :3002 on
   * PGlite (see `pnpm dev:dummy`).
   *
   * Defaults to `.next`, so every existing build and deploy is unchanged.
   */
  distDir: process.env.NEXT_DIST_DIR || ".next",

  // TypeScript is still mandatory in CI (`pnpm typecheck`). Do not run the
  // same whole-program check again inside `next build`: on Vercel's 8 GB
  // builder webpack is temporarily allowed a 4 GB heap while the larger
  // production graph is being reduced; Vercel still enforces the 8 GB machine cap.
  // while the duplicate Next typecheck needs more than that and aborts after
  // compilation. Keeping the checks separate makes both fit and preserves the
  // fail-closed GitHub check on every pushed commit.
  typescript: {
    ignoreBuildErrors: true,
  },

  // LAN ACCESS IN DEV — let a phone (or a second machine) open the dev server.
  //
  // `next dev` already listens on 0.0.0.0, so http://<lan-ip>:3002 CONNECTS and
  // the server-rendered HTML arrives intact. But Next blocks cross-origin
  // requests to its dev-only assets: anything under `/_next/*` or `/__nextjs*`
  // whose Origin/Referer host isn't on the allowlist gets a bare 403
  // "Unauthorized" (server/lib/router-utils/block-cross-site-dev.ts). The
  // allowlist defaults to `localhost` alone, so over a LAN IP every JS chunk
  // 403s while the HTML still renders — the page loads as a BLANK gradient with
  // no error on screen, because nothing ever hydrates.
  //
  // The patterns are wildcards over the private IPv4 ranges rather than one
  // pinned address, because the address is not stable: this machine alone
  // exposes Wi-Fi (192.168.1.x) alongside two VMware adapters (192.168.17.1,
  // 192.168.247.1), and DHCP moves the Wi-Fi one. Next matches a host by
  // splitting on "." and allowing `*` per segment (app-render/csrf-protection.ts),
  // which is why an IP wildcard works here at all.
  //
  // DEV ONLY by construction — `next build` / `next start` never consult this,
  // so it cannot widen anything in production.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
  // THIS DIRECTORY IS THE WORKSPACE, full stop.
  //
  // Turbopack infers the root by walking UP for a lockfile, and there is a stray
  // 84-byte `package-lock.json` sitting in the Windows home folder
  // (C:\Users\<you>\package-lock.json, no packages in it). It outranked our own
  // pnpm-lock.yaml, so every `next dev` opened with "Next.js inferred your
  // workspace root, but it may not be correct" and then rooted the module graph
  // at the HOME DIRECTORY — watching the entire user profile for changes.
  //
  // That is not just noise: a file-watch tree that large invalidates unreliably,
  // which is how an edit to lib/ecos/queries.ts came back as "Export
  // nextPopupBroadcastForEmployee doesn't exist in target module" for an export
  // that plainly does. Pinning the root keeps the graph inside the app.
  turbopack: {
    root: path.join(__dirname),
  },
  // Server Actions receive multipart posts carrying file uploads (the onboarding
  // form alone requires selfie / Aadhaar / PAN / cancelled-cheque attachments). Next's
  // DEFAULT Server Action body cap is 1 MB, which silently rejected every onboarding
  // submit before the action ran — yet the form allows up to 25 MB per file (MAX_BYTES).
  // Raise the framework cap to match. NOTE: the HOST may still impose its own request-
  // body limit (Vercel serverless functions cap around 4.5 MB); files above the host
  // limit need a direct-to-storage upload, not a Server Action post.
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
    },
    /* THE VERCEL BUILD RAN OUT OF MEMORY — 19 Sep, and again on 23 Sep.
     *
     * The 23 September recurrence is measured rather than guessed. The build
     * log for `altus-gmufbxaco` (9 min, Error) ends:
     *
     *   ⚠ Compiled with warnings in 7.4min
     *   Next.js build worker exited with code: null and signal: SIGKILL
     *   • At least one "Out of Memory" ("OOM") event was detected during the build.
     *
     * So the compile FINISHED and the very next phase — page-data collection on
     * 431 route entries — is where it died. The 46-minute failure beside it is
     * the same event with the 45-minute wall hit first.
     *
     * WHY IT CAME BACK. It was the merge of the fork's 23 September delivery
     * (56 commits: the billing document engine, Customer KYC, the executive
     * calendar, the control panel, global logs) that grew the route graph past
     * what 8 GB holds. Nothing in that delivery is individually at fault — the
     * two heavy dependencies it added (`pdfjs-dist`, `@napi-rs/canvas`) are
     * externalized above and lazily imported from exactly one file.
     *
     * `webpackMemoryOptimizations` trades a little build speed for a lower peak
     * heap. It also disables the separate webpack build worker, which is the
     * other half of the fix and not something to turn back on here.
     *
     * ── THE HEAP SIZE IS PART OF THIS FIX, AND IT WENT DOWN ───────────────
     * package.json's `build` script now passes `--max-old-space-size=4096`,
     * lowered from 6144, and it also no longer starts with `rm -rf .next`.
     * Both are deliberate, and the second is the one that reads as wrong:
     *
     *   · RAISING the limit on a fixed-size container makes OOM MORE likely,
     *     not less. V8 defers collection until it approaches the ceiling, so
     *     6144 told the main process it could grow to 6 GB of an 8 GB box and
     *     left ~2 GB for webpack's non-heap memory, the workers and the
     *     container itself. Lowering it makes V8 collect earlier and bounds
     *     peak RSS, which is the number the kernel actually kills on.
     *
     *   · `rm -rf .next` DELETED VERCEL'S BUILD CACHE. Vercel restores
     *     `.next/cache` between deployments of the same project; removing it
     *     forced a cold webpack compile every single time — 7.4 min of the
     *     9-minute run above, on a build that then had no time left to spare.
     *     It was there for local convenience, so it moved to `build:clean`.
     *     (`build:clean` is also the honest home for it: the tracing note
     *     above records that a build following `rm -rf .next` traced ZERO
     *     node_modules, so the flag produces worse output as well as a slower
     *     build.)
     *
     * The first production build after the 23 September merge still reached
     * the container's 8 GB limit with a 4096 MB heap during compilation. The
     * cap was therefore 3072 MB. After the 29 September fork integration,
     * Vercel exhausted both the 3072 MB and 3584 MB JavaScript heaps during
     * compilation. This temporary 4096 MB attempt is bounded by Vercel's 8 GB
     * machine cap; the durable fix remains reducing the production build graph.
     *
     * ── TURBOPACK WAS TRIED AND REJECTED (2026-09-24) ─────────────────────
     * DO NOT "just drop --webpack". It is half the build time and it will
     * break the deployment on Functions Storage. Measured, one machine, both
     * cold, both exit 0:
     *
     *                       webpack     Turbopack
     *     compile           8.4 min      3.9 min
     *     TypeScript        3.3 min      1.8 min
     *     total            15m03s        6m01s
     *
     * The speed is real and the tax is not. `pnpm measure:functions` over a
     * Turbopack build reported:
     *
     *     TOTAL  29.23 GB   (allowance 10 GB)   514 functions traced
     *       @electric-sql/pglite   9.98 GB   in 509 of 514 functions
     *       @napi-rs/canvas-win32-x64-msvc  183.2 MB  (the WINDOWS binary)
     *       largest single function  119.7 MB
     *
     * Turbopack's tracer is far blunter than nft. It re-broke the PGlite leak
     * that the note above records as fixed — 509 functions, and the variable
     * specifier in lib/db/index.ts does not hide it from this tracer — and it
     * followed an optional Windows-only dependency into the server bundle.
     * 29 GB against a 10 GB allowance is not a warning, it is a failed deploy
     * with a different error message than the one we started with.
     *
     * `build:turbopack` is kept so the next attempt is one command, and so
     * this comment is where they will find out why it is not the default. What
     * has to be solved first: make the tracer see nothing it should not. Start
     * by getting `pnpm measure:functions` under the allowance on a Turbopack
     * build, then re-check it ON VERCEL — the script's own header says not to
     * quote a local total, and that advice is exactly right here. */
    webpackMemoryOptimizations: true,
  },
  /**
   * TYPED ROUTES ARE OFF — the app outgrew them.
   *
   * `typedRoutes` makes `Route` a template-literal union of every route in the
   * app. This codebase now has enough routes that TypeScript gives up computing
   * it, and the production build died with:
   *
   *   app/(app)/productivity/page.tsx:57
   *   Type error: Expression produces a union type that is too complex to represent.
   *
   * That is a CEILING, not a bug at the reported site: the union simply exceeded
   * what the checker will materialise, and the first expression to force its
   * resolution is where it surfaces. Fixing that one line moves the failure to
   * one of the other 572 `as Route` casts in the tree, and the next route anyone
   * adds re-breaks whichever site is unlucky.
   *
   * The safety it bought was already largely notional: 573 explicit `as Route`
   * casts opt out of the checking, because most hrefs here are built at runtime
   * from query strings and ids, which a literal union cannot describe anyway. So
   * this trades a guarantee the code had mostly stopped relying on for a build
   * that does not fall over on route count.
   *
   * `Route` stays exported and every existing cast keeps compiling — it just
   * resolves to a string type now, so this is a one-line change and not a
   * 573-file rewrite.
   *
   * TO REVISIT: if the route surface shrinks materially, turning this back on is
   * a one-word change. Verify it with a full `pnpm build` and NOT with
   * `tsc --noEmit`: the route union lives in generated `.next/types`, and the
   * dev server (Turbopack) writes a different set from `next build` (webpack).
   * A local `tsc --noEmit` against dev-generated types passed clean while the
   * production build failed on exactly this — which is how it reached main.
   */
  typedRoutes: false,
  devIndicators: false,
  // Don't advertise the framework/version.
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Face-check model weights (~12 MB) never change between deploys, so let
      // browsers keep them for 30 days instead of re-downloading on every punch.
      // If a model file is ever REPLACED, rename the folder (e.g. /models/face2)
      // and update MODEL_URL in face-verification-modal.tsx.
      {
        source: "/models/face/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }],
      },
    ];
  },
  /**
   * ROUTE-LEVEL FORWARDS, not `redirect()` in a page.
   *
   * `/billing` used to be a server component whose whole body was
   * `redirect("/billing/documents")`. A redirect raised while the app router
   * is rendering becomes an MPA navigation, and Next 16.2.6 has a rules-of-
   * hooks bug on that path: `Router` throws `unresolvedThenable` when
   * `pushRef.mpaNavigation` is set — BEFORE its last five hooks — so the next
   * render runs more hooks than the previous one and React tears the tree
   * down with "Rendered more hooks than during the previous render." That
   * escapes app/(app)/error.tsx (it is thrown inside the router itself, above
   * the boundary), so the viewer gets the bare "This page couldn't load"
   * screen instead of the Billing module.
   *
   * Answering here instead sends a 308 from the routing layer: the browser
   * follows it before React ever mounts, so the buggy path is never entered.
   * Only forwards with NO auth or data behind them belong here — `/operations`
   * must stay a page because it calls `requireWorkspace` first.
   */
  async redirects() {
    return [
      { source: "/billing", destination: "/billing/documents", permanent: false },
      { source: "/daily-checklist", destination: "/my-day", permanent: false },
      { source: "/dcc", destination: "/dcc/wcc", permanent: false },
      { source: "/dcc/call-log", destination: "/dcc/dashboard", permanent: false },
      { source: "/dcc/sp1", destination: "/dcc/dashboard", permanent: false },
      // `?emp=` rides along: Next forwards a source query string the
      // destination does not itself set.
      { source: "/appraisal", destination: "/productivity/appraisal", permanent: false },
      // THE CONTROL PANEL'S OLD HOME (2026-09-24). It was a group inside the
      // Admin Panel at `/admin/control-panel/*`; it is a module of its own now.
      // These forward rather than 404 because the old paths are in people's
      // history, in bookmarks and in links sent two days before the move — and
      // because the Admin Panel is no longer allowed to answer for it, so a
      // redirect is the only honest response left there.
      //
      // Answering from the routing layer (rather than a catch-all page under
      // `app/(admin)/admin/`) is deliberate: it keeps the Admin Panel's route
      // tree free of Control Panel paths entirely.
      { source: "/admin/control-panel/:path*", destination: "/control-panel/:path*", permanent: false },
      { source: "/admin/temporary-access", destination: "/control-panel/temporary-access", permanent: false },
    ];
  },
  /**
   * KEEP THE DUMMY-MODE DATABASE OUT OF PRODUCTION FUNCTIONS.
   *
   * ── THE MEASUREMENT ──────────────────────────────────────────────────────
   * On 2026-09-15 Vercel reported Functions Storage at 10.6 GB against a 10 GB
   * allowance. Summing every function's traced files (.next/server/**\/*.nft.json)
   * found 10.30 GB across 431 functions, and 7.14 GB of that — 69% — was ONE
   * devDependency:
   *
   *   @electric-sql/pglite   7.14 GB   in 426 of 431 functions   17.2 MB each
   *
   * ── WHY IT WAS THERE, THOUGH EVERY PRECAUTION WAS ALREADY TAKEN ─────────
   * PGlite is the local fixture database (DUMMY_MODE, port 3002). It is a
   * devDependency, it is in `serverExternalPackages` below, and `dummyDb()` in
   * lib/db/index.ts `require()`s it at CALL time with a comment saying the real
   * database path must never pay for it. All correct, and none of it helps:
   *
   *   · `serverExternalPackages` stops it being BUNDLED. It does not stop it
   *     being TRACED — that is the point of the option, to keep it a plain
   *     runtime require out of node_modules.
   *   · A call-time `require()` with a LITERAL string is still statically
   *     analysable, so nft follows it exactly as it would an import.
   *
   * So every function that touched `lib/db` — all 426 of them — shipped a copy
   * of PostgreSQL-compiled-to-WASM that production can never execute.
   *
   * ── WHY EXCLUDING IS SAFE ───────────────────────────────────────────────
   * `dummyDb()` is reached only when DUMMY_MODE=true, which is the local
   * sandbox and never a deployment. If it somehow ran on Vercel it would fail
   * at the require rather than misbehave — a loud failure in a mode that is not
   * supposed to exist there, which is the right way round.
   *
   * ── WHY THIS IS FIXED IN lib/db/index.ts AND NOT WITH AN EXCLUDE HERE ───
   * `outputFileTracingExcludes` was tried and then abandoned, for a reason
   * worth recording because it will waste the next person's afternoon too.
   *
   * DO NOT TRUST A LOCAL `.nft.json` MEASUREMENT. Three builds of essentially
   * the same tree gave 10.30 GB, then 1.95 GB, then 1.95 GB again — and the
   * two small ones traced NO node_modules AT ALL: zero for `@sparticuz/
   * chromium`, zero for `firebase-admin`, zero for `postgres`. An app missing
   * its own database driver cannot run, so those traces are simply incomplete,
   * not a saving. (The full one came from a build that reused an existing
   * `.next`; the empty ones followed `rm -rf .next`.) The exclude was blamed
   * for that and was innocent — the same emptiness appears with no exclude
   * configured at all.
   *
   * The one trustworthy local measurement is the complete trace, and it is
   * where the 7.14 GB above comes from: internally consistent, with chromium
   * in exactly the four routes configured for it and firebase-admin in 92.
   *
   * The fix lives at the source instead: `dummyDb()` requires PGlite through a
   * VARIABLE specifier, which a static analyser cannot resolve and so cannot
   * follow. Chosen over an exclude because it is precise BY CONSTRUCTION —
   * there is no glob to get wrong and no way for it to catch another package —
   * and because it cannot break anything even if it turns out to save nothing:
   * production never calls `dummyDb()`, and Node resolves a variable specifier
   * perfectly well at runtime for the local sandbox that does.
   *
   * VERIFY ON VERCEL, NOT HERE: Usage → Functions Storage, after a deploy.
   */
  // Ship the hand-crafted Goals bulk-import workbook INTO the template route's
  // serverless function bundle (public/ assets are CDN-served and NOT guaranteed
  // to be on the function filesystem, so a bare readFile would 500 in prod).
  outputFileTracingIncludes: {
    "/goals/template.xlsx": ["./public/templates/Altus-Goals-Template.xlsx"],
    // The generic download door — every module's "Download Template" button —
    // builds the Goals workbooks from the same static file (lib/templates/
    // goals.ts), so it needs tracing into its own function too.
    "/api/templates/[key]": ["./public/templates/Altus-Goals-Template.xlsx"],
    // The Upload Master download route serves the same built-in Goals workbook
    // (via lib/templates/goals.ts) without module access, so it needs the file
    // traced into its own function too.
    "/admin/upload-master/download/[key]": ["./public/templates/Altus-Goals-Template.xlsx"],
    // @sparticuz/chromium's binary lives in its `bin/` dir and is unpacked at
    // RUNTIME by executablePath() — nothing statically imports it, so Vercel's
    // file-tracing drops it from the function ("input directory …/bin does not
    // exist"). Force-include it into every route that renders a RICH letter PDF
    // with headless Chromium. The @* matches whatever pnpm-hoisted version is
    // installed (currently @sparticuz/chromium@149).
    // Rich letters print on headless Chromium, which ships NO fonts — the
    // self-hosted letter fonts (public/letter-fonts/*.woff2) are read off disk
    // and base64-embedded per render (render-rich.ts). Like the chromium binary,
    // these public/ assets are CDN-served and NOT guaranteed to be on the
    // function filesystem, so trace the whole dir into each PDF route.
    // BOTH renderers read the letterhead off disk and 500-degrade if it's not on
    // the function FS: the pdfkit (structured) renderer embeds the baked strip
    // public/letterhead/header-<id>.jpg (drawHeaderBand) and falls back to an
    // ugly code-drawn red band when existsSync() fails; the Chromium (rich)
    // renderer inlines public/letterhead/altus-{header,footer}.png + the entity
    // logo public/logos/<id>.*. public/ is CDN-served and NOT guaranteed on the
    // function FS, so trace both dirs into every letter-PDF route.
    "/api/hr/letters/issue-rich": [CHROMIUM_BIN, "./public/letter-fonts/**", "./public/letterhead/**", "./public/logos/**"],
    "/api/hr/letters/pdf": [CHROMIUM_BIN, "./public/letter-fonts/**", "./public/letterhead/**", "./public/logos/**"],
    "/api/hr/letters/email-pdf": [CHROMIUM_BIN, "./public/letter-fonts/**", "./public/letterhead/**", "./public/logos/**"],
    // BILLING — the invoice is the on-screen sheet printed by headless Chromium
    // (lib/billing/invoice-sheet-render.ts). It reads its CSS out of
    // app/globals.css and inlines the logo and signature from public/, none of
    // which a function gets by default — trace them into every route that
    // renders the sheet (PDF download, email picture, email send).
    "/billing/documents/[id]/pdf": [CHROMIUM_BIN, "./app/globals.css", "./public/logos/**", "./public/signatures/**", "./public/billing/**"],
    "/billing/documents/[id]/png": [CHROMIUM_BIN, "./app/globals.css", "./public/logos/**", "./public/signatures/**", "./public/billing/**"],
    "/billing/documents/[id]/email": [CHROMIUM_BIN, "./app/globals.css", "./public/logos/**", "./public/signatures/**", "./public/billing/**"],
  },
  // Externalize heavy server packages so the bundler does NOT compile their huge
  // trees into every route (the Sentry + OpenTelemetry + Prisma-instrumentation
  // graph was adding ~50s to first-compile of EVERY page). They're require()'d at
  // runtime from node_modules instead. Sentry has no build-time hook here (config
  // isn't wrapped with withSentryConfig), so externalizing the runtime SDK is safe.
  serverExternalPackages: [
    "firebase-admin",
    // DUMMY MODE's fixture database (lib/db/index.ts). PGlite ships PostgreSQL
    // as a WASM blob plus a `.data` file it locates RELATIVE TO ITS OWN MODULE
    // URL. Bundled, that URL becomes the bundler's placeholder root and loading
    // dies with `ERR_INVALID_FILE_URL_PATH: file:///ROOT/.../pglite.data`.
    // Externalizing keeps it a plain runtime require out of node_modules, where
    // the path resolves. This entry MUST be local-dummy-only: a production
    // external is still copied into function traces even when its require uses
    // a variable specifier.
    ...(process.env.DUMMY_MODE === "true" && process.env.NODE_ENV !== "production"
      ? ["@electric-sql/pglite"]
      : []),
    "pdfkit",
    // Server-only headless-Chromium PDF renderer for rich ("Google Docs") HR
    // letters. Externalized like pdfkit so their large native/binary trees are
    // require()'d at runtime and never compiled into a route graph (and NEVER a
    // client one). Imported lazily inside the server function that runs them.
    "puppeteer-core",
    "@sparticuz/chromium",
    // Invoice PDF → PNG for the email body (lib/billing/pdf-to-png.ts): a
    // native canvas binding and pdf.js, loaded lazily on the send path only.
    "pdfjs-dist",
    "@napi-rs/canvas",
    "@sentry/nextjs",
    "@sentry/node",
    "@opentelemetry/instrumentation",
    "@prisma/instrumentation",
  ],
};

export default nextConfig;
