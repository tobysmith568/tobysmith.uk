# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Toby Smith's personal portfolio and blog (tobysmith.uk), built with Astro + TypeScript, hosted on
Cloudflare Workers.

## Commands

- `bun install` — install dependencies
- `bun run dev` / `bun run start` — start the Astro dev server (runs through the Cloudflare
  adapter's Vite plugin against the real `workerd` runtime, not a plain Node server)
- `bun run build` — type-check (`astro check`) then build. The Cloudflare adapter writes the
  Worker, its assets and a `config.json` to `.cloudflare/output/v1/` ("Build Output", gitignored;
  there is no `dist/` any more). The build also writes `.cloudflare/types/index.d.ts`, the
  `Cloudflare.Env`/runtime types that `tsconfig.json` includes (regenerated on every dev/build,
  so there's no separate types script)
- `bun run preview` — serve the built output locally via `workerd`. Needs a build first. Under a
  coding agent `astro preview` detaches into the background (`astro preview stop` ends it);
  pass `--ignore-lock` to keep it in the foreground
- `bunx cf deploy --prebuilt --dry-run` — validate the built output as a deploy would, with no
  credentials and no upload. `cf` is Cloudflare's CLI (a devDependency, config in
  `cloudflare.config.ts`); **Node must be installed**: `bunx cf` and `bun run` hand
  `cf`/`astro` to Node through their shebangs, but with no `node` on the `PATH` (or with
  `bunx --bun`) any command that loads that config fails (see
  `docs/adrs/0003-cf-cli-over-wrangler.md`)
- `bun run lint` (`eslint .`) — lint check; `bunx eslint . --fix` to autofix. `eslint.config.mjs`
  (flat config) layers `typescript-eslint/recommended`, `eslint-plugin-astro`'s `flat/recommended`
  and `flat/jsx-a11y-recommended` (real `.astro` **template** a11y linting), plus
  `eslint-plugin-playwright`'s `flat/recommended` scoped to `e2e/**` + `playwright.config.ts`. The
  handful of rule overrides are commented inline in that file.
  `docs/adrs/0001-eslint-over-oxlint-and-biome.md` records why ESLint over oxlint/Biome.
- `bun run format:check` (`prettier --check .`) — whole-repo format check via Prettier +
  `@tobysmith568/prettier-config` (bundles `prettier-plugin-astro`, so `.astro` goes through the
  same tool as everything else); `bun run format` (`prettier --write .`) to fix.
  `dist` and `.cloudflare` are in `.prettierignore`.
  `docs/adrs/0002-prettier-over-oxfmt.md` records why Prettier over oxfmt.
- `bunx astro sync` — regenerate content collection types after editing `src/content.config.ts`
- `bun run e2e` (`playwright test`) — run the Playwright E2E suite (chromium + firefox
  projects). Playwright's own `webServer` runs `bun run e2e:serve`
  (`generate:licenses` → `astro build --mode development` → `astro preview --port 8788 --ignore-lock`) and
  waits on `http://localhost:8788` (`playwright.config.ts`'s `baseURL`); locally it reuses an
  already-running server on that port. `bun run e2e:ui` opens the Playwright UI. Needs
  `.dev.vars` present (copy `.dev.vars.example`) and browsers installed
  (`bunx playwright install chromium firefox`). See "E2E tests" under Architecture for the
  contact-form stubbing.

`bun run dev`/`start`/`build` all run `bun run generate:licenses` first via `pre*` package.json
script hooks (Bun supports npm-style lifecycle hooks) — see "License list" below.

CI (`.github/workflows/integration.yml`) runs ESLint, Prettier, `bun run build` (followed by a
`cf deploy --prebuilt --dry-run` check, then uploading `.cloudflare/output` as the `Build`
artifact), and the Playwright suite (chromium + firefox). The `e2e` job installs Playwright browsers, copies
`.dev.vars.example` → `.dev.vars`, then runs `bunx playwright test` — the `webServer` in
`playwright.config.ts` handles the licenses/build/preview chain itself (so there's no
separate build step for that job, and `E2E=true` reaches `astro build` via `webServer.env`).
`integration.yml` triggers on PRs to `main` and pushes to `renovate/*`, and is also
`workflow_call`ed by `deployment.yml` (which runs on push to `main` — see Deployment).
`.github/workflows/codeql-analysis.yml` runs CodeQL separately.

## Architecture

- **Non-obvious tooling/architecture decisions are recorded as ADRs in `docs/adrs/`** (one
  decision per file, numbered, no template — see the existing files for the expected shape/tone)
  rather than only in this file — check there before re-litigating a choice that already has a
  documented rationale.
- **Astro site on the Cloudflare adapter** (`@astrojs/cloudflare`, `output: "static"` — the
  default and Astro's own recommendation for a mostly-static site; adding an adapter does _not_
  itself switch to on-demand rendering), `build.format: "file"` (routes emit as `foo.html`, not
  `foo/index.html`) — see `astro.config.mjs`. Every page route is still prerendered; the one
  on-demand routes are the `/_actions/*` endpoint Astro injects for the contact-form Action (see
  below) — Astro registers it with `prerender: false` automatically, it isn't a file under
  `src/pages` — and `contact.astro`'s own explicit `export const prerender = false` (see
  the Routing bullet below).
  `adapter: cloudflare({ imageService: "compile" })` — the adapter's default image service
  (`"cloudflare-binding"`) defers `<Image>` to a runtime Cloudflare Images binding via an
  on-demand `/_image` endpoint, which 404s since nothing provisions that binding; `"compile"`
  keeps Sharp-based build-time optimization instead, which is correct since every image-bearing
  route is prerendered anyway.
  Also set in `astro.config.mjs`: `site: "https://tobysmith.uk"` (used by the sitemap + RSS),
  `trailingSlash: "never"`, `prefetch` (`prefetchAll` / `viewport` strategy),
  `experimental: { clientPrerender: true }`, and Shiki dual code themes
  (`shikiConfig.themes`: `light-plus` / `dark-plus` — see Theming below).
- **Content collections** (`src/content.config.ts` — the Content Layer API requires this exact
  filename, not `src/content/config.ts`; `glob()` loaders): `projects`, `blog`, `policies`. Each
  collection's schema is a Zod object; `blog` and `projects` both use `sortWeight` for manual
  ordering. Entry identity works differently per collection: `blog`'s schema has a required
  `slug` field (e.g. `src/content/blog/10-graduated.mdx` → `slug: graduated`) — routing/links use
  `entry.data.slug`, not `entry.id`. `projects` and `policies` have no such field, so
  `entry.id` (the filename, extension stripped) is the routing key instead — e.g.
  `policies/privacy.mdx` → `entry.id === "privacy"`. `policies` has a required `lastUpdated`
  date field, shown in that page's gutter (see Routing below). `blog` and `projects` both have a
  required `featured` boolean — an explicit editorial flag driving that collection's index-page
  spotlight, independent of `sortWeight`; two of the four projects are currently `featured: true`.
  `projects` has an optional `tags: string[]` (chips on the `/projects` listing via
  `ProjectListItem`'s `showTags` prop, and on the project detail header — not the index
  spotlight) and an optional `links: { source?, npm?, site? }` map, rendered as the mono link
  row on the project detail page.
- **Routing**: `src/pages/blog/[...slug].astro` and `src/pages/projects/[...slug].astro` are
  `getStaticPaths()`-driven detail pages reading from the collections above; `blog/index.astro`
  and `projects/index.astro` are their listings — both use the `.listing` layout (see Styling):
  a `# blog` / `# projects` gutter marker, an `<h1>` + a computed mono summary line, then the
  list. `blog/index.astro` groups posts into `.entry-group` blocks by calendar year (newest
  first, sticky year marker in the gutter). Both detail templates open with a left-aligned
  `.entry-head` (title, plus — on projects — the logo, tagline, `.tags` chips and `links` row)
  closed by a hairline rule before the `<Prose>` body. `blog/rss.xml.ts` builds the RSS feed from the
  `blog` collection (via `@astrojs/rss`); `blog/rss.ts` just re-exports its `GET` handler so
  `/blog/rss` and `/blog/rss.xml` both work.
  `cookies.astro`/`privacy.astro`/`terms.astro` each look up their entry in the `policies`
  collection and render it through `PolicyLayout`; `third-party.astro` renders its own markup
  (the generated license list) through `ProseLayout` directly. All four pass a named `rail`
  slot — `← Home` plus, on the three policy pages, a mono last-updated date (from the
  `policies` collection's `lastUpdated` field) — into `ProseLayout`'s `.doc-rail`.
  `about.astro` no longer exists (its content was folded into `index.astro`, see below) and
  `contact.astro` is now a redirect-only route (`export const prerender = false` + a bare
  `return Astro.redirect("/#contact")` in its frontmatter) — the only on-demand page route besides
  Astro's own injected `/_actions/*` endpoint; making it on-demand gets a real `302`, not the
  2-second client-side meta-refresh a prerendered `Astro.redirect()` would otherwise emit for a
  static route.
- **Index page** (`src/pages/index.astro`) composes five sections from `src/components/Index/`:
  `Hero.astro` (name/tagline, pre-existing), `About.astro` (folded in from the old
  `/about` page's content, typos fixed), `ProjectsSpotlight.astro` (featured projects, reusing
  `Projects/ProjectListItem.astro`, "More projects →" link to `/projects`), `BlogSpotlight.astro`
  (every post with `featured: true`, ordered by `sortWeight`, mirroring `ProjectsSpotlight` — no
  fixed count; "More posts →" link to `/blog`), and `ContactSection.astro` (wraps
  `Contact/ContactForm.astro`, `id="contact"` — the target of `contact.astro`'s redirect above).
- **Layouts**: `BaseLayout.astro` wraps every page (header/nav/footer, `<head>`). `ProseLayout.astro`
  and the `Prose.astro` component style long-form content (blog posts, policy pages); `Index/About.astro`
  also wraps its prose in `Prose.astro` directly (it isn't itself a full page, so it doesn't go
  through `ProseLayout`).
  `PolicyLayout.astro` wraps the policy pages specifically — it forwards its own `rail` slot
  through to `ProseLayout`'s (`<slot name="rail" slot="rail" />`, Astro's slot-forwarding
  pattern) rather than rendering a rail itself.
  `ProseLayout` also sizes the page's `<h1>` (`:global(.prose h1) { font-size: var(--text-2xl) }`)
  — scoped to `ProseLayout` itself, not `Prose.astro`, since blog/project post bodies use `Prose`
  directly and shouldn't be affected (one blog post's body has its own stray top-level heading).
- **Header/nav** (`BaseLayout/Header.astro`): desktop nav links to `/projects`, `/blog`, and
  `/#contact` (no `/about` link — that page is gone); `Header.astro` owns the link list and
  passes it to `MobileMenu.astro` as a `links` prop. Below 640px the links are hidden and an
  icon `<button>` ("Open menu") shows instead — these are plain media queries on the elements,
  not `.desktop-only`/`.mobile-only` helper classes (those were removed after they lost a
  specificity fight and rendered both at once). Mobile nav (`BaseLayout/MobileMenu.astro`) uses
  Alpine.js: `x-data="{ mobileMenuOpen: false }"` on the `<nav>` in `Header.astro`, the toggle
  button sets it `true`, and the drawer has its own close button + `@keydown.escape.window`; an
  `x-effect` locks body scroll while open. `x-show`/`x-cloak`/`x-transition` on the drawer root —
  the child component's `x-show` sees the parent's `x-data` because Alpine scopes by rendered-DOM
  nesting, not Astro component identity. `[x-cloak] { display: none !important; }` in
  `global.css` prevents a flash of the unhydrated drawer. The drawer had a real z-index bug once
  (painted behind page content) — it carries an explicit `z-index: 100` now.
- **Contact form flow**: `Contact/ContactForm.astro` (rendered on the index page inside
  `Index/ContactSection.astro` — see the Index page bullet above) renders the form
  and loads Cloudflare
  Turnstile (`managed` mode, explicit client-side rendering so the challenge can be deferred until
  form submit — `turnstile.render()` with `execution: "execute"`, then `turnstile.execute()` on
  submit, mirroring the old invisible-reCAPTCHA UX). On submit,
  `src/scripts/contact/parseFormData.ts` validates the `FormData` client-side, then
  `src/scripts/contact/sendContactEmail.ts` calls the `contact` Astro Action (`src/actions/index.ts`,
  same-origin, no CORS needed) — Astro auto-injects its RPC endpoint at `/_actions/contact`. The
  action re-validates input with its own Zod schema, verifies the Turnstile token server-side
  (`src/actions/contact/verifyTurnstileToken.ts`, against Cloudflare's own siteverify endpoint),
  then sends the email (`src/actions/contact/sendPlainTextEmail.ts`, via `mimetext` + the `SEB`
  `send_email` binding declared in `cloudflare.config.ts`). On a send failure the action logs the real
  error server-side (`console.error`, visible in Worker tail logs) and throws an `ActionError`
  with a generic user-facing message — raw error strings can carry internal binding detail, so
  they never reach the browser. **This backend used to live in a separate Cloudflare Worker repo
  (`tobysmith568/email.tobysmith.uk`) — it was folded into this repo.**
- **Images**: project logos (`src/components/Projects/resolveProjectImage.ts`, used from
  `projects/[...slug].astro`) are rendered as a plain `<img>`, not `astro:assets`'s `<Image>` —
  `resolveProjectImage` resolves the Vite-processed asset itself (`{ src, width, height }`) so
  the page can use its `.src` directly. `<Image>` doesn't currently appear anywhere in the
  codebase; if it's reintroduced, know that **it only gets Sharp-based (`"compile"`)
  optimization for prerendered routes at `astro build` time** (see the `imageService` note
  above) — `astro dev` renders every route on demand, so `<Image>` there (and for any
  non-prerendered route in production) always goes through the adapter's _runtime_ image
  service instead, which only transforms `jpeg`/`png`/`gif`/`webp`/`avif` — **not SVG** ("Unsupported
  format: svg", a 400 from `/_image`). This is exactly why the logos were moved off `<Image>`:
  SVGs don't need Sharp's resize/recompress anyway, so a plain `<img>` sidesteps the image
  service question in both dev and prod rather than fighting it.
- **Styling**: plain component-scoped `<style>` blocks with native CSS nesting, no preprocessor
  (Sass was dropped; `lighten()` → `color-mix(in srgb, ...)`). Design tokens live in
  `src/styles/tokens.css`, shared resets + utilities in `src/styles/global.css` (both imported
  once from `BaseLayout.astro`): `.wrap` (page shell at `--shell`), `.section` (the two-track
  label-gutter grid used by the Index sections — mono `.eyebrow` in a `--gutter` column on
  ≥960px, body at `--measure`, 1px `--ink` opening rule), `.doc` (the same gutter grid with one
  page-wide sticky rail — article/policy/404 pages), `.listing` + `.entry-group` (the `/blog` +
  `/projects` listing pages — a `.listing-head` that opens like a `.section`, then `.entry-group`
  blocks whose mono marker sticks in the gutter per group, e.g. one per year on `/blog`),
  `.entry-head` (the hairline-ruled header on the detail pages), `.tags` (mono chips — listing
  rows + project detail), `.eyebrow`, `.text-link` / `.more`
  (link + section-action affordances, resting `--underline` → `--accent` on hover), `.back`
  (leading-arrow-left back-links — pairs with `.more` for the underline/colour but nudges the
  icon the opposite way on hover/focus), `.sr-only`.
  Icons are inline SVG via `src/components/Icon.astro` (`name` prop; geometric, 1.5px stroke,
  `currentColor`) — no icon dependency, no SVG asset files.
- **Theming**: light + dark, both defined as token sets in `src/styles/tokens.css` — `:root` is
  light; `:root[data-theme="dark"]` and a guarded `@media (prefers-color-scheme: dark)` block
  (keep the two dark blocks in sync) supply dark. An explicit choice stamps `data-theme` on
  `<html>` and wins; "system" leaves it off. `BaseLayout.astro`'s inline `<head>` script reads
  `localStorage.theme` (`"light"|"dark"|"system"`) and sets `data-theme` + `data-choice` before
  first paint (no flash); the header button in `Header.astro` cycles system → the theme the OS
  isn't → the theme the OS is (pinned) → system (so the first click always changes something),
  and its icon is CSS-driven off `data-choice` (see the `.theme-toggle` rules in `global.css`). Code
  blocks use Shiki dual themes (`shikiConfig.themes` in `astro.config.mjs`), activated by CSS in
  `global.css` mirroring the palette's two cases.
- **License list**: `scripts/generate-licenses.mjs` runs `generate-license-file`'s
  `getProjectLicenses` as a standalone `bun` script (via the `generate:licenses` package.json
  script, wired in as a `pre*` hook on `dev`/`start`/`build`) and writes
  `src/data/licenses.generated.json` (gitignored). `third-party.astro` statically imports that
  file rather than calling `getProjectLicenses` at render time — it used to, but that dependency
  chain uses `__dirname`, which is undefined once the Cloudflare adapter bundles prerendered
  pages into ESM chunks (via rolldown) for its build-time prerenderer, so calling it from inside
  the page crashed the build. `generate-license-file` has no `bun.lock`-specific code path (it
  only special-cases `pnpm-lock.yaml`, else falls back to walking the installed `node_modules`
  tree via `@npmcli/arborist`) — that fallback is what runs here and it resolves the full tree
  correctly from Bun's node-compatible `node_modules`, so no config is needed, but a
  `bun install` must have populated `node_modules` first (the `generate:licenses` script and the
  CI jobs that call it all run after `bun install`).
- **E2E tests** (Playwright, `playwright.config.ts`) follow a page-object pattern:
  `e2e/**/*.spec.ts` specs pair with `e2e/page-objects/**/*.po.ts` — one page object per route
  (constructor takes `Page`, getters return `Locator`), exposing selectors/actions rather than
  specs touching the DOM directly. Suite runs against the built site under `astro preview` (the adapter
  serves the build in real workerd), so the contact-form Action's real request path is exercised.
  The **contact-form flow is tested end-to-end** — real `/_actions/contact` route, Zod schema,
  `ActionError` mapping, `#result-message` UI, and (happy path) a real server-side Turnstile
  siteverify call + a real local `SEB` email send. Only the two external
  boundaries are stubbed, both driven by test input so a single server covers every outcome:
  - **Server side**: `astro.config.mjs`'s `e2e-contact-stubs` Vite plugin (active only when
    `E2E=true`) redirects `src/actions/contact/{verifyTurnstileToken,sendPlainTextEmail}` to the
    stubs in `src/actions/contact/testing/`. Those delegate to the real implementation unless
    the token is exactly `e2e-turnstile-fail` or the message contains `[e2e:send-fail]`, which
    force the respective failure branches. Never imported in a normal build (tree-shaken out).
  - **Browser side**: `e2e/support/turnstile.ts`'s `stubTurnstile(page)` blocks the real
    `challenges.cloudflare.com/turnstile/*` script and installs a fake `window.turnstile` via
    `page.addInitScript` that keeps the same `render`/`execute` contract — the real widget is
    third-party UI that's flaky to automate. The token it issues still travels to the real Action.
- **Env vars**: `PUBLIC_TURNSTILE_SITE_KEY` (`.env.development`, `.env.production`) is the only
  client-exposed var — `.env.development` uses Cloudflare's published "always passes" invisible
  test sitekey; `.env.production` carries the real production sitekey (a public value — the
  widget was created in the Cloudflare dashboard). Server-side, the contact Action reads
  bindings/secrets via `import { env } from "cloudflare:workers"` (the current adapter's
  `Astro.locals.runtime.env` was
  removed — using it now throws, pointing at this import instead). `TURNSTILE_ENDPOINT` is a plain,
  non-sensitive `bindings.text()` entry in `cloudflare.config.ts`; `EMAIL_TO`/`EMAIL_FROM`/
  `TURNSTILE_SECRET_KEY` are declared there as `bindings.secret()` (so the generated
  `.cloudflare/types` types them) and are real Worker secrets whose values are never committed
  (`deployment.yml` uploads them with `cf deploy --secrets-file`). Locally, `astro dev`/
  `astro preview`/`astro build` read `.dev.vars` (gitignored) for these instead — seeded with Cloudflare's published "always passes"
  Turnstile test secret. `.dev.vars.example` (committed, all-public test values) is what a new
  checkout / the CI E2E job copies to `.dev.vars`.
- **Deployment**: `cloudflare.config.ts` configures the Cloudflare Worker (`worker.name:
"tobysmith-uk"`, `entrypoint` pointing at the adapter's own server entrypoint, an `ASSETS`
  binding, a `send_email` binding named `SEB` with **no** destination address: this repo is
  public, so the real recipient only ever lives in the `EMAIL_TO` secret, never committed,
  `compatibilityFlags: ["global_fetch_strictly_public"]` (not `nodejs_compat`: nothing in the
  deployed bundle uses Node builtins, which is why `sendPlainTextEmail.ts` imports
  `mimetext/browser` rather than the Node entry), `domains: ["tobysmith.uk"]` and
  `observability.enabled`). `deployment.yml` (push to `main`) builds via `integration.yml`,
  downloads that build artifact into `.cloudflare/output`, writes the three secrets from GitHub
  Actions secrets to a JSON file in the runner's temp directory, then runs
  `cf deploy --prebuilt --secrets-file <file>`. It reads the `CLOUDFLARE_API_TOKEN` /
  `CLOUDFLARE_ACCOUNT_ID` GitHub secrets for auth. Locally, `cf auth login` (personal OAuth)
  covers `cf deploy`, no stored token needed. Wrangler is no longer a dependency (see
  `docs/adrs/0003-cf-cli-over-wrangler.md`).
- **Package manager**: Bun (`bun.lock`). `astro`/`cf`/`playwright` are
  invoked directly via `bunx` (or `bun run <script>` for the `package.json` script aliases) —
  there's no `bunx`-equivalent-of-`pnpm exec` distinction to worry about, both resolve the same
  local binaries.
