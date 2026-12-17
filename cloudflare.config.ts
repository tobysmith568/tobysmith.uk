import { bindings, defineConfig } from "cf/config";

// Worker configuration for tobysmith.uk, read by the Astro Cloudflare adapter and by `cf`.
// This repo is public, so only non-sensitive values live here. The values of the secrets are
// never committed: they are uploaded at deploy time (`cf deploy --secrets-file`) and read from
// `.dev.vars` locally.

export default defineConfig({
  worker: {
    name: "tobysmith-uk",
    compatibilityDate: "2026-08-25",
    compatibilityFlags: ["global_fetch_strictly_public"],
    entrypoint: "@astrojs/cloudflare/entrypoints/server",
    observability: {
      enabled: true
    },
    domains: ["tobysmith.uk"],
    env: {
      // Not sensitive: Cloudflare's own public siteverify endpoint.
      TURNSTILE_ENDPOINT: bindings.text(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      ),
      TURNSTILE_SECRET_KEY: bindings.secret(),
      // The recipient is only ever a secret, never committed, so the `send_email` binding has no
      // fixed destination.
      EMAIL_TO: bindings.secret(),
      EMAIL_FROM: bindings.secret(),
      SEB: bindings.sendEmail({}),
      ASSETS: bindings.assets()
    }
  }
});
