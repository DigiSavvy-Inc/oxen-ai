# Oxen Studio

A light web studio for [Oxen AI](https://docs.oxen.ai/inference-api/overview) image and video generation. You pick a mode and a model, write a prompt, attach references, and the app queues the job. Finished files are saved for you.

The default site name is **Oxen Studio**, with Oxen’s mark bundled in the repo. An admin changes the name and logo for the whole instance in Settings → Branding. DigiSavvy runs a copy at **https://studio.digisavvy.dev**. This repository is the app. You can run your own.

Each signed-in person keeps their own Oxen API key. The server encrypts it and talks to Oxen. The browser never sees the key again after it is saved.

Image and video generation always go through Oxen’s async queue. There is no synchronous generate path.

## What it does

- Text → Image, Image → Image, Text → Video, Image → Video, Video → Video
- Live model catalog, per-mode defaults, and Oxen favorites
- `@Image` / `@Video` / `@Audio` mentions for models that take references
- 1–4 outputs per prompt, group tags, and a library of past results
- Estimated cost on Generate, and a Buy Credits link to Oxen billing
- Optional installable app with a notification when a job finishes

## Who can sign in

GitHub only.

- People in the GitHub organization named by `GITHUB_ORG`
- GitHub logins on the in-app allowlist
- Accounts in `GITHUB_ADMINS`, who can also manage the allowlist

Leave `GITHUB_ORG` empty if you only want the allowlist and admins.

## Run it locally

You need Node 22+, a Cloudflare account (Wrangler uses it for local D1 and R2), and the [GitHub CLI](https://cli.github.com/) logged in.

```bash
cp .dev.vars.example .dev.vars
```

In `.dev.vars`:

- Set `GITHUB_ADMINS` to your numeric GitHub account id (`gh api user --jq .id`). Logins still work, but a renamed login can be re-registered by someone else; ids cannot.
- Set `ENCRYPTION_KEY`, `SESSION_SECRET`, and `MEDIA_SIGNING_KEY` to long random strings. `ENCRYPTION_KEY` encrypts stored Oxen keys; `MEDIA_SIGNING_KEY` signs media URLs, so either can rotate without breaking the other. Without `MEDIA_SIGNING_KEY`, media URLs are signed with `ENCRYPTION_KEY`.
- Leave `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` empty.
- Set `GH_TOKEN` to the output of `gh auth token`.

Do not commit `.dev.vars`.

```bash
npm install
npm run db:migrate:local
npm run dev
```

Open http://localhost:5173 and continue with this machine’s GitHub account. Then open Settings and paste an Oxen API key from your Oxen account.

Local uploads are sent as data URIs because `PUBLIC_BASE_URL` is empty. That is enough for most image references. Seedance face references need a public HTTPS URL, so use a deployed origin for those.

## Deploy your own

CI lints, tests, and builds. It does not deploy. You deploy with Wrangler.

The step-by-step version, with a settings reference and troubleshooting, is in [docs/cloudflare-setup.md](docs/cloudflare-setup.md).

Create a new GitHub OAuth app. Give it one callback: `https://YOUR_DOMAIN/api/auth/callback`. Do not point that callback at `*.workers.dev`.

```bash
npx wrangler d1 create oxen-studio
npx wrangler r2 bucket create oxen-studio-media
```

Put the printed D1 `database_id` in `wrangler.jsonc` in place of the existing id, then run the commands below. Every schema change ships as a file under `migrations/`; the Worker does not alter the database itself, so run `migrations apply` after each deploy that adds one.

```bash
npx wrangler d1 migrations apply oxen-studio --remote
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put SESSION_SECRET
npx wrangler secret put MEDIA_SIGNING_KEY
```

Attach your domain to the Worker in the Cloudflare dashboard. Then deploy with every variable you intend to keep. Omitting a variable on a later deploy can clear it. `--keep-vars` retains variables you do not pass this time.

```bash
npm run build && npx wrangler deploy --keep-vars \
  --var GITHUB_ORG:your-org \
  --var GITHUB_ADMINS:your-github-account-id \
  --var GITHUB_CLIENT_ID:your-oauth-client-id \
  --var PUBLIC_BASE_URL:https://YOUR_DOMAIN \
  --var OXEN_BILLING_URL:https://www.oxen.ai/your-namespace/settings/billing \
  --var SESSION_TTL_SECONDS:604800
```

`PUBLIC_BASE_URL` must be the HTTPS origin Oxen can fetch. Signed media URLs last 12 hours.

After a deploy, `scripts/deploy-notify.sh https://YOUR_DOMAIN` can tell a bot or a person to run the short after-deploy check in [docs/smoke-checklist.md](docs/smoke-checklist.md). It does nothing unless `DEPLOY_HOOK_URL` is set.

`OXEN_BILLING_URL` is where Buy Credits goes. If you omit it, the link points at DigiSavvy’s Oxen billing page.

### Optional: sign-in for an automated browser check

A bot that runs `docs/smoke-checklist.md` after a deploy cannot sign in with GitHub. To let one in, make a long random secret where the bot runs, keep it there, and give the Worker only its SHA-256:

```bash
openssl rand -base64 48 | tr -d '\n' > qa-secret && chmod 600 qa-secret
shasum -a 256 < qa-secret | cut -d' ' -f1 | npx wrangler secret put QA_LOGIN_SHA256
```

That switches on `POST /api/auth/qa-login`. It signs in one fixed account, `studio_qa`, which is not an admin and is separate from every GitHub account. Sessions last two hours, and the route allows ten attempts every ten minutes. Without `QA_LOGIN_SHA256` the route returns 404.

To switch it off, run `npx wrangler secret delete QA_LOGIN_SHA256`. Open QA sessions stop working on their next request. To change the secret, put a new hash; sessions from the old secret end within two hours.

Notifications are optional. Generate a VAPID key pair, store the private key with `wrangler secret put VAPID_PRIVATE_KEY`, and pass `VAPID_PUBLIC_KEY` as a variable. `VAPID_SUBJECT` can be a `mailto:` address or your origin.

The committed `wrangler.jsonc` is safe for local development: no production OAuth client id and no `PUBLIC_BASE_URL`. The D1 id in that file is DigiSavvy’s production database. Replace it before you deploy your own.

## API tokens

Scripts and agents can use the Studio API with a personal token from Settings → API tokens. Each token has a daily dollar cap and a fixed scope. See [docs/api.md](docs/api.md).

## Providers

Oxen runs every job by default. Video jobs can also go to [VideoRouter](https://videorouter.sh/docs/api-reference).
Nothing is configured on the server for that: each person saves their own VideoRouter key in
Settings → Providers, encrypted with `ENCRYPTION_KEY` like the Oxen key. A self-hoster only needs to:

1. Apply migration `0035_providers.sql` (`provider`, `actual_cost_usd`, and the `provider_keys` table).
   Studio keeps working before it is applied; every row then reads as Oxen.
2. Set `PUBLIC_BASE_URL`. VideoRouter downloads references from signed Studio links, so a job with
   references fails early, with a plain message, when the Studio has no public address (local dev).

VideoRouter outputs are archived to R2 like Oxen results. The price shown before sending is VideoRouter's
quote, and a job is never sent without one. The quote is an estimate, not a ceiling: what VideoRouter
actually charged is stored per job (`actual_cost_usd`), shown next to the quote when they differ, and
used by Project Spend. API tokens run Oxen jobs only.

### Writing a provider adapter

A provider is one file in `worker/providers/` implementing the `Provider` interface in
`worker/providers/types.ts`: `listModels`, `quote`, `enqueue`, `poll`, `download`, and optionally
`cancel` and `balance`. Set `quotes: true` when `quote` prices a job; Studio then refuses to send a job it
could not price. When `enqueue` sends several jobs and a later one fails, throw `ProviderPartialEnqueue`
with the ones created so Studio records them and tells the person. Keep the request and response mappers pure and exported so they can be tested
(see `videorouter.ts` and `test/videorouter.test.ts`). Then add the id to `PROVIDER_IDS` and a label to
`PROVIDER_LABELS` in `types.ts`, and register the adapter in `worker/providers/index.ts`. The generate,
poll, archive, cancel, and delete paths read the provider from the row and need no change. The remote
job id lives in `generations.oxen_generation_id` for every provider; the name is historical.
Adapter rules: never log a key, never send the key to a download host, map the provider's statuses to
`queued`, `running`, `succeeded`, `failed`, and throw on a 5xx poll so it counts as a poll failure rather
than a failed job.

## Mac app

A native Mac shell lives in `macos/`. Download it from Releases or build it yourself;
setup is in [docs/mac-app.md](docs/mac-app.md), and the release steps are in
[docs/mac-release.md](docs/mac-release.md).

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Vite and the Worker locally |
| `npm run build` | Typecheck and production build |
| `npm run lint` | oxlint |
| `npm test` | Unit tests. No live Oxen or R2 calls |
| `npm run test:e2e` | Browser tests against a throwaway local Studio. Run `npx playwright install chromium` once first |
| `npm run db:migrate:local` | Apply D1 migrations locally |
| `npm run deploy` | Build and `wrangler deploy` with whatever vars are already on the Worker |

## License

[MIT](LICENSE) © DigiSavvy, Inc.
