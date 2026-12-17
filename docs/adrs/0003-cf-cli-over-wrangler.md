# Cloudflare's `cf` CLI and `cloudflare.config.ts` over Wrangler

Version 15 of `@astrojs/cloudflare` moved to v2 of the Cloudflare Vite plugin and made `cf`
(the `cf` package on npm, Cloudflare's unified CLI) the supported way to configure and deploy.
The adapter now fails the build when a `wrangler.jsonc` exists without a `cloudflare.config.ts`,
so staying on Wrangler was not an option short of pinning the adapter on v14. This repo
therefore migrated: `wrangler.jsonc` became `cloudflare.config.ts` (generated with `cf migrate`,
then tidied by hand), the `wrangler` dependency and the generated `worker-configuration.d.ts`
are gone, and deployment runs `cf deploy --prebuilt` instead of `wrangler-action`.

Decisions that were not obvious:

- **`cf` is a project dependency, not a mise-managed or globally installed tool.** The config
  file imports from `cf/config`, so the package has to be in `node_modules` for type-checking
  and for the adapter to load the config. A second copy from another installer would only
  drift from it, and a global `cf` hands each command to the project's copy anyway. This repo
  has no mise config; the Node version is set per workflow with `actions/setup-node`.
- **`cf` needs Node installed, but Bun can still launch it.** Its docs say commands that load
  `cloudflare.config.ts` fail on Bun. Bun stays the package manager and script runner, and
  `bunx cf` / `bun run build` work because the `cf` and `astro` binaries start with a Node
  shebang. Tested directly: with Node on the `PATH` they build fine; with no `node` on the `PATH`,
  or with `bunx --bun`, `cf build` and `astro build` fail with "cloudflare.config.ts loading is not
  supported on Bun". `cf deploy --prebuilt` never loads the config, so it works either way. CI
  jobs that build, serve or deploy therefore install Node (`actions/setup-node`) and use `bunx`.
- **Secrets are declared as `bindings.secret()`** (`EMAIL_TO`, `EMAIL_FROM`,
  `TURNSTILE_SECRET_KEY`), which makes the generated `.cloudflare/types/index.d.ts` type them and
  removes the hand-written `Cloudflare.Env` augmentation. Their values are still never
  committed: `deployment.yml` writes them from GitHub secrets to a JSON file in the runner's
  temp directory and passes it with `--secrets-file`.
- **Build once, deploy that build.** The build job runs `cf deploy --prebuilt --dry-run` (no
  credentials needed, so it also works for fork and Renovate PRs) and uploads
  `.cloudflare/output`; the deploy job downloads it and runs `cf deploy --prebuilt`. The
  artifact upload needs `include-hidden-files` because the directory name starts with a dot.
- **E2E serves the build with `astro preview --ignore-lock`** instead of `wrangler dev`, since
  `cf dev` runs the dev server, not a built output. `--ignore-lock` is required because preview
  otherwise detaches into the background when it detects a coding agent.
- **`mimetext/browser` instead of `mimetext`.** The default entry is the Node build, which pulls
  in `mime-types` and a `require("path")` that the v2 plugin's bundle cannot satisfy without
  Node compat (the contact action returned a 500). The browser entry has no Node dependencies.
