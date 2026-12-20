# Data leak

Personal or secret data left its store: a database dump, an S3 bucket made public, logs with
secrets, a Supabase key in a bundle, an `.env` in a commit.

What we hold: wallet addresses (public anyway), X user ids and handles linked to addresses (quests,
faucet), IP addresses in rate-limit keys and logs (short retention), session ids, uploaded media
(public by design), moderation logs. No emails, no passwords, never users' keys.

## 1. Contain (first hour)

1. Close the hole: make the bucket private, revoke the leaked DB user, take the bad deploy down
   (Netlify "publish previous deploy").
2. Rotate every secret that may have been exposed:
   - `SESSION_SECRET` in the API **and** the quests Netlify env together (they share it): every
     session ends, users sign in again;
   - `INTERNAL_TOKEN` in the API and quests; `X_CLIENT_SECRET` in the X developer portal;
   - S3 keys, `DATABASE_URL` / `SUPABASE_DB_URL` passwords, the Turnstile secret;
   - any hot key in the same place: [hot-key-leak.md](hot-key-leak.md).
3. Preserve evidence: access logs of the bucket or DB, the deploy id, timestamps.

## 2. Assess

Which tables or files, which time range, how many users, whether X handles were included. The
quests DB links X accounts to wallets: that is the sensitive join.

## 3. Notify

Within 72 hours, publish what leaked, when, and what users should do (usually nothing for wallets;
X users may revoke the app in their X settings). Follow the privacy notice of the hub. Do not
minimise.

## 4. Afterwards

- `node security/scripts/bundle-secrets.mjs` on every build in CI; add the leaked pattern to it if
  it was missed.
- Write the root cause in a private security advisory (GitHub → Security → Advisories → New draft advisory).
