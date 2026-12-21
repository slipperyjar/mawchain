# Waitlist site: setup

Manual steps to put the pre-launch site on Cloudflare. Everything runs from the repo root with the
Cloudflare CLI that ships in the workspace (`wrangler`, pinned in `apps/waitlist/package.json`).
Steps marked **UNVERIFIED** were written from the provider docs and have not been run against a live
account from this repo yet.

## 1. Cloudflare account and the database

1. Create or pick a Cloudflare account; add the project domain (`brand.domain` in `chain.json`) as a zone
   if the site will live on it.
2. Sign in the CLI once: `pnpm --filter @degen/waitlist exec wrangler login`.
3. Create the D1 database:
   ```bash
   pnpm --filter @degen/waitlist exec wrangler d1 create degen-waitlist
   ```
   Copy the printed `database_id` into `apps/waitlist/wrangler.jsonc` → `d1_databases[0].database_id`
   (the zero id there only works locally). The id is not a secret.
4. Create the tables: `pnpm --filter @degen/waitlist db:migrate:remote`. Run it again after every pull that
   adds a file to `migrations/`, before `deploy`. `0002_queue.sql` turns the old points waitlist into a plain
   line: it drops the task, points, referral and ledger tables and keeps every entrant with their id, so
   nobody loses their place. `0003_session_epoch.sql` adds the session epoch that signing out moves on; the
   Worker that reads it signs everyone out once (old session cookies are refused), and on a database
   without the column nobody stays signed in, so migrate first.

## 2. Secrets and settings

Secrets go to Cloudflare only, never into `wrangler.jsonc`, `.env` files or the chat. If one ever lands in a
chat or a commit, rotate it.

```bash
cd apps/waitlist
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
npx wrangler secret put X_CLIENT_SECRET     # from §3; skip for a public (PKCE-only) X client
npx wrangler secret put TURNSTILE_SECRET    # from §4
```

The site no longer reads posts, so an `X_BEARER_TOKEN` secret from an earlier setup is unused: remove it with
`npx wrangler secret delete X_BEARER_TOKEN`.

Plain settings live in `wrangler.jsonc` → `vars` (README.md lists them all): `X_CLIENT_ID`,
`TURNSTILE_SITE_KEY` and `SITE_URL`, the one public origin (now `https://mawchain.com`). Changing
`SESSION_SECRET` signs everyone out; nothing else is lost.

In the dashboard the same settings are under Workers & Pages → `degen-waitlist` → Settings → Variables and
Secrets. A value set there is replaced by the next `wrangler deploy` unless it is also in `wrangler.jsonc`, so
plain settings belong in the file; secrets added there (type **Secret**) stay.

## 3. X developer app — UNVERIFIED

The X API is pay-per-use: the site makes one paid user lookup (`GET /2/users/me`) per sign-in and nothing
else. The profile picture is then loaded from X's image host, which is not an API call.

1. In the X developer console create a project and an app; add pay-per-use credits.
2. User authentication settings: OAuth 2.0 on; app permissions **Read**; type of app **Web App** (gives a
   client secret) or **Native App** (public client, no secret).
3. Callback URI: `https://mawchain.com/api/auth/x/callback`, character for character (X compares it
   exactly; it is `SITE_URL` + `/api/auth/x/callback`), and `http://localhost:3013/api/auth/x/callback` for
   local runs. Website URL: `https://mawchain.com`. X refuses a `redirect_uri` that is not on this list, so
   sign-in from any other host (workers.dev, www) cannot work.
4. Put the OAuth 2.0 **Client ID** into `X_CLIENT_ID` in `wrangler.jsonc` (not a secret; a value typed in the
   dashboard is wiped by the next deploy) and, for a Web App, the **Client Secret** into the
   `X_CLIENT_SECRET` secret. Scopes requested by the site: `users.read tweet.read`.
5. `brand.x` in `chain.json` names the project account (now `https://x.com/mawchain`); after a change run
   `pnpm codegen`: the footer and the share text link to it.

## 4. Turnstile — UNVERIFIED

Optional, recommended before the link is shared widely. Dashboard → Turnstile → Add widget: the site
hostname(s), widget mode **Managed**. Put the site key into `TURNSTILE_SITE_KEY` and the secret into the
`TURNSTILE_SECRET` secret. Set both or neither: with only one of them, sign-up stays closed and
`/api/health` names the missing one.

## 5. Deploy and the domain

The site answers on one host, `SITE_URL` (`https://mawchain.com`). Sign-in depends on it: the OAuth state
cookie, the session cookie and the X callback all belong to that host, so a page served from another host
cannot sign anyone in. `wrangler.jsonc` therefore attaches the apex as a Custom Domain (`routes`), turns
workers.dev off (`workers_dev: false`) and leaves `www` to a redirect rule.

1. **Free the apex.** Dashboard → the `mawchain.com` zone → DNS → Records: delete the `A` (and `AAAA`/`CNAME`)
   records named `mawchain.com` left from the registrar. A Custom Domain cannot be created over them
   ("Hostname 'mawchain.com' already has externally managed DNS records"). Cloudflare adds its own record for
   the Custom Domain.
2. **Deploy.**
   ```bash
   pnpm --filter @degen/waitlist db:migrate:remote
   pnpm --filter @degen/waitlist run deploy
   ```
   `run` is required: `pnpm deploy` is a built-in pnpm command, and without `run` pnpm answers
   `ERR_PNPM_INVALID_DEPLOY_TARGET` instead of running the script.
   The build prints `_headers, robots.txt and sitemap.xml for https://mawchain.com`; `wrangler deploy` creates
   the Custom Domain from `routes` and switches the workers.dev address off. Attaching it by hand instead
   (Workers & Pages → `degen-waitlist` → Settings → Domains & Routes → Add → Custom domain, subdomain empty)
   works the same. If a Route `mawchain.com/*` to this Worker was added earlier, delete it once the Custom
   Domain is active. **UNVERIFIED**: `wrangler deploy` with `routes` against a live account from this repo.
3. **`www`.** Do not attach `www.mawchain.com` to the Worker. DNS → Add record: type `AAAA`, name `www`,
   IPv6 `100::`, Proxied. Rules → Redirect Rules → Create rule: wildcard pattern, request URL
   `https://www.*`, target URL `https://${1}`, status 301, preserve query string on.
4. **The old deployment.** The first deploy on the earlier Cloudflare account
   (`degen-waitlist.forkswiki.workers.dev`) is a separate Worker with its own database: delete it there
   (Workers & Pages → `degen-waitlist` → Settings → Delete) so nobody joins a line that is not this one.

Check:

```bash
curl https://mawchain.com/api/health       # {"ok":true,"missingEnv":[]}
curl -sI https://www.mawchain.com/waitlist/ | grep -i location   # https://mawchain.com/waitlist/
```

Then on a phone: `https://mawchain.com/waitlist/` → Continue with X opens X's consent screen at once →
Authorize → back on the page with "You are in line", your spot and your card.

To serve the site elsewhere later (the hub takes the apex at launch): change `SITE_URL` and the `routes`
pattern together (a test checks they match and sit under `brand.domain`), add the new callback URL in the X
app, deploy.

## 6. Running the line

All admin work is SQL on the remote database:

```bash
cd apps/waitlist
DB="npx wrangler d1 execute degen-waitlist --remote"
$DB --command "SELECT id, x_handle, status, x_followers, x_created_at FROM entrants ORDER BY id LIMIT 50"
$DB --command "UPDATE entrants SET status = 'review' WHERE x_handle = 'someone' COLLATE NOCASE"   # hold: out of the line
$DB --command "UPDATE entrants SET status = 'banned' WHERE x_handle = 'someone' COLLATE NOCASE"   # ban: API answers REVIEW
$DB --command "UPDATE entrants SET status = 'ok' WHERE x_handle = 'someone' COLLATE NOCASE"       # clear
$DB --json --command "SELECT x_handle, email FROM entrants WHERE status = 'ok' AND email IS NOT NULL ORDER BY id" > wave.json
```

- Pause new sign-ups: set `WAITLIST_OPEN` to `"0"` and deploy (or edit the variable in the dashboard).
  People already in line keep signing in and keep their spot.
- The order is the sign-up order (`entrants.id`). Holding or banning an account takes it out of the line and
  moves everyone behind it up; clearing it puts it back at its original place. Do not edit ids.
- A daily cron (`17 3 * * *`) deletes expired rate-limit counters.
- Exported emails are for the one launch-day message promised on the page, nothing else.
