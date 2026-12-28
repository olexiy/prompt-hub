# Findings log

Observations that are not decisions: measurements, surprises, things that did not work. Newest first, dated.


## 2026-12-28 — The daily scan stayed red for two months, and it blocked Dependabot too (#109)

- The `audit` job (`pnpm audit --prod`) failed on **hono 4.13.13**, our only affected runtime dependency (mount/wildcard middleware bypass, `csrf()`, form validator, `css` helper, Lambda adapter). OSV also flagged dev tooling: vite, ws, cross-spawn, minimatch, semver.
- Every Dependabot PR ran the same audit against the same old hono, so #116 and #118 were red although their own changes were fine. Dependabot did not raise hono in its group; fix the advisory first, then look at its PRs.
- `packageManager` and the root devDependency `pnpm` must be the same version: Dependabot raises only the second, and nested `pnpm` calls then stop with `ERR_PNPM_BAD_PM_VERSION` under corepack.
- `docker` could not publish port 54322: Windows had reserved 54255-54354 (`netsh interface ipv4 show excludedportrange protocol=tcp`). The range changes with every boot.

## 2026-10-25 — UX review and local stack notes (#38)

- **Docker Desktop would not start** after `wsl --shutdown`: "rename …/sailor-ingest.sock …sock.stale: The file cannot be accessed by the system". The AF_UNIX socket files left behind cannot be deleted, only their folders renamed. Fix: stop Docker processes, `wsl --shutdown`, rename `%LOCALAPPDATA%\Docker\run` and `%LOCALAPPDATA%\docker-secrets-engine`, recreate them empty, start Docker. Never "Reset to factory defaults".
- **axe's `label-content-name-mismatch`** fails an `aria-label` that does not contain the visible text (a Primer `Button` with `count` shows "History 4"). Primer's counter is already hidden from assistive tech, so no override is needed; a browser tool that lists aria-hidden text reports it as "History 4 (4)".
- The local stack is fast: p95 under 100 ms for sign-in and under 60 ms for reads at 5 parallel requests with 60 prompts (#37 draft).

## 2026-10-23 — Vertical slice UI notes (#41)

- **The Windows clipboard turns `
` into `
`**: the copied prompt read back in the e2e on Windows/Edge had CRLF line ends. That is what users get when pasting on Windows and is fine; the test compares with normalised newlines.
- Primer marks required fields with ` *` in the accessible name, so `getByLabel("Name", { exact: true })` misses them; use `getByLabel(/^Name/)`.
- A browser logs every 4xx fetch as a console error, so e2e flows that must stay error-free should not request foreign resources on purpose (404 cases are tested at the API level).

## 2026-10-23 — Projects API notes (#40)

- **Drizzle column refs in a raw `sql` subquery are unqualified**: `` sql`(select count(*) from ${prompt} where ${prompt.projectId} = ${project.id})` `` renders `"id"`, which inside the subquery means `prompt.id`, so every count was 0. Written with explicit `"table"."column"` names instead; caught by the API test.
- Drizzle wraps Postgres errors; the unique-violation code `23505` sits on `err.cause`, so 409 detection walks the cause chain.
- Tests that need state of their own use `withNewUser` (`apps/api/test/helpers.ts`), which creates and deletes a Supabase user per test; the shared suite user keeps its defaults for files running in parallel.

## 2026-10-23 — App shell notes (#24)

- **No router or i18n library needed** at this size: `useSyncExternalStore` over `popstate` plus a typed message catalog (TypeScript enforces every key in en/ru/de) cover routing and translations; URL parsing lives in `packages/core` with unit tests.
- **Primer `ActionList.GroupHeading` inside an `ActionMenu` must not get `as="h2"`**: it throws an invariant at runtime and blanks the app. Only an e2e that opens the menu caught it.
- **Primer `ThemeProvider` takes `colorMode` `auto | light | dark`** and marks its element with `data-color-mode`, which the e2e uses to check the theme.
- The per-IP sign-in limit (10/min) tripped in e2e as soon as specs signed in more often; `page.setExtraHTTPHeaders({"cf-connecting-ip": …})` gives each page its own key under `wrangler dev`.

## 2026-10-23 — First cloud environment (#21)

- Supabase CLI `projects create` works non-interactively with `--org-id --region --db-password`; new projects sign JWTs with ES256 (JWKS), so the Worker's verification works unchanged.
- `supabase config push` only pushes keys the config declares, so a minimal throwaway config is a safe way to change single settings; `config diff` previews exactly what changes. Right after a push, `diff` can briefly still show the old value.
- `supabase projects api-keys` masks secret keys unless `--reveal`; the masked value gives "Invalid API key". `sb_secret_` keys work in the `apikey` header only.
- gitleaks `generic-api-key` flags Supabase publishable keys; they now come from GitHub variables via `wrangler deploy --var`.
- Staging smoke (sign-in → `/api/me` through Hyperdrive → sign-out) passed on the first deploy; one leftover `app_user` row from the deleted smoke user remains in staging.

## 2026-10-23 — Security baseline notes (#23)

- **Primer React 38 runs under a strict CSP** (`style-src 'self'`, no `unsafe-inline`): no violations on the sign-in and reset screens. React `style` props are applied through the CSSOM, which `style-src` does not block; only the inline `<style>` in `index.html` had to move to a CSS file.
- **The Rate Limiting binding works locally**: Miniflare implements it, so the 429 test runs in the Workers Vitest pool and under `wrangler dev`. All requests without `cf-connecting-ip` share one key, so API tests set a random IP per request.
- **`_headers` in `apps/web/public`** is copied to `dist/` by Vite and applied by `wrangler dev` to the HTML and the SPA fallback, not to `/api/*` (the Worker sets those).

## 2026-10-23 — CI and push protection checked (#18)

- First CI run green in about 1 minute wall time; CodeQL default setup picked up `javascript-typescript` on the first TypeScript PR.
- Push protection test: a commit with a fake `sk_live_…` key on a throwaway branch was rejected (`GH013 … Push cannot contain secrets`); the branch never reached GitHub.

## 2026-10-23 — Skeleton toolchain notes (#17)

- **TypeScript 7.0 is too new for typescript-eslint** (8.72 wants `>=4.8.4 <6.1.0`); pinned `typescript@~6.0` (6.0.3).
- **pnpm 12.15.0 was 2 days old**, so the 3-day release-age gate would refuse it; pinned 12.14.0.
- **pnpm blocks dependency build scripts** (`strictDepBuilds`): `esbuild` and `workerd` postinstalls only verify binaries that already arrive as optional dependencies — denied, wrangler and Vite work. `pnpm` (pinned as a root devDependency so nested `pnpm` calls work without a global install) needs its install script to link the binary — allowed.
- **Primer React 38**: `ThemeProvider` from `@primer/react` is deprecated, use `@primer/react/next`; theme CSS variables apply inside the provider's element, so `BaseStyles` paints the page background (otherwise dark mode shows light text on the browser's white body).
- Wrangler sends anonymous telemetry by default; disabled with `send_metrics: false`.

## 2026-10-23 — Reddit is not reachable for research

`WebSearch` with `site:reddit.com` returns no Reddit pages, and `WebFetch` refuses reddit.com (including the `.json` API). User voices for research come from HN (the Algolia API `hn.algolia.com/api/v1/search` works well, also for comments: `tags=comment,story_<id>`) and GitHub issues (`api.github.com/search/issues`). For Reddit, ask Olexiy for thread links.

## 2026-10-23 — Vendor numbers disagree across aggregators

For Langfuse, Agenta and PromptLayer, third-party pricing sites gave different prices and feature splits than the vendors' own pages. The market scan uses vendor pages and the GitHub API only; aggregator numbers are marked as such.

## 2026-10-23 — A brand-new workers.dev route answers 404 for a moment

The first production deploy (run 40019896834) went through, but the smoke test 0.1 s later got 404 from the fresh `prompt-hub.ol-sakura.workers.dev` route; a minute later it served 200. `curl --retry` does not retry 4xx, so the smoke tests use `--retry-all-errors` (#65).
