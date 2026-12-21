# @degen/types — changelog

Synchronised with `docs/knowledge/02-interfaces.md` §13: every contract change there gets an entry here in the same
change, and the minor version is bumped. `test/changelog.test.ts` checks that every §13 row is mentioned below.

## 0.21.0 — 2026-12-21

- waitlist X sign-in — §3.3: new `GET /auth/x/start`, the direct sign-in: a tap on the site navigates there and the Worker answers with the X consent screen in one hop (cookie and redirect), only for a top-level navigation from the site on `SITE_URL`'s host; other sites, embeds, other hosts and a Worker with Turnstile land on `/waitlist/#enlist`. `POST /auth/x/start` stays for the Turnstile path. The site has one public origin, `SITE_URL`, which the build also prints. Affected blocks: waitlist, P05 (SDK `DegenWaitlist.xSignInUrl()`). TS: `WaitlistXResult` gains `limited` (too many sign-in starts or callbacks from one IP).

## 0.20.0 — 2026-12-20

- MAW apps — §3 `GET /search`: an emoji address (§8.1) in `q` is read as the `maw1…` account it spells, so ⌘K finds it in every app; a broken one stays free text. The address result's `sub` and the name label use the TLD from config instead of a literal. Response shape unchanged. §1, §8: the domain is `mawchain.com` (01 §17). Affected blocks: P06, P09, P16 and every app with ⌘K. TS: no shape change.
- security — §3.3: the waitlist session token is bound to the entrant's X account and session epoch; `POST /auth/logout` ends every copy of the session; Turnstile tokens must come from `SITE_URL`'s hostname (D1 migration `0003_session_epoch.sql`; old session cookies are refused once). §3.2 and §12.1: `POST /internal/session/revoked` (`{sig}` → `{revoked}`), and the quests functions treat a session signed out at the API as no session. §4: the hub runs in its own API processes (`API_ROLE=ws`/`rest`), invisible to clients. §1.8: localhost origins only on local and devnet. §7: uploads over 25 megapixels (all frames counted) are refused. SDK clients (`DegenApi`, `DegenFaucet`, `DegenQuests`, `DegenWaitlist`) raise `BAD_RESPONSE` (502) for a 2xx answer that is not JSON. Affected blocks: P05, P06, P17, waitlist, P19. TS: no type in `@degen/types` changes.
- wallet MAW — §8.1 "Where it appears": the wallet shows the emoji spelling in more places (Your address, the balance card, the account list, request windows, account addresses in tx reviews, the Send preview of a typed `maw1…`). `<EmojiAddress>` gains `display="grid"`. Display only: no wire format, DTO or provider change. Affected block: P08 (wallet). TS: no type in `@degen/types` changes.

## 0.19.0 — 2026-12-20

- waitlist queue — §3.3: the waitlist is a plain line by sign-up order. Removed: tasks (`POST /tasks/:id/open`, `POST /tasks/:id/verify`), points, recruits and `?ref=` codes, `GET /leaderboard`, the post check (`X_BEARER_TOKEN`, `X_VERIFY_POSTS`, `X_LAUNCH_POST_ID`). New: `GET /me/avatar` (the caller's X picture through the Worker, for the share card drawn in the browser) and `WaitlistMe.avatar`. TS: `WaitlistTask`, `WaitlistTaskState`, `WaitlistVerification`, `WaitlistRules`, `WaitlistVerifyResult`, `WaitlistLeaderboard`, `WaitlistLeaderboardEntry` removed; `WaitlistMe` loses `refCode`, `refLink`, `points`, `recruits` and gains `avatar`; `WaitlistState` loses `rules` and `tasks`; `WaitlistDenyReason` drops `NOT_OPENED`, `WAIT`, `BAD_LINK`, `HANDLE_MISMATCH`, `LINK_USED`, `POST_UNVERIFIED` and gains `NO_AVATAR`.

## 0.18.0 — 2026-12-20

- emoji address — §8.1 (new): emoji addresses, a second way to write an account address (20 bytes as emoji of a fixed 256-emoji alphabet + 2 checksum emoji over the HRP and the bytes); display and input only, the chain and every API keep `maw1…`. §9: new `emoji-address.json`. SDK: `toEmojiAddress`, `fromEmojiAddress`, `isEmojiAddress`, `looksLikeEmojiAddress`, `parseAccountInput`, `shortEmojiAddress`, `EMOJI_ALPHABET`; `parseRecipient` gains `kind: 'emoji'`. Affected blocks: P05 (SDK), P08 (wallet send and receive), P10 (scan search and address page), P12 (faucet), P13 (tracker), P14 (bridge recipient), P16 (names transfer). TS: no type in `@degen/types` changes (the format lives in `@degen/sdk`).

## 0.17.0 — 2026-12-20

- rebrand — §9: `adr036.json` regenerated because the sign-in message carries the public name, now `MAW Chain`. Format, fields and endpoints unchanged. §1, §9: addresses are `maw1…` (HRP `maw`): every vector and the amino golden regenerated, address examples updated (the `Address` and `TokenAddress` comments). §3.3: waitlist task copy softened (`invite` task title "Invite friends"); task ids, rewards and rules unchanged; the waitlist moved off the home page to `/waitlist/`, so the X callback redirects to `/waitlist/?x=<WaitlistXResult>#enlist` and `refLink` is `{site}/waitlist/?ref={refCode}`. TS: the `WaitlistMe.refLink` comment; no shape change.

## 0.16.0 — 2026-12-16

- waitlist — §3.3: Waitlist API of the pre-launch site (`/state`, X sign-in `/auth/x/start` and `/auth/x/callback`, `/auth/logout`, task `open`/`verify`, `/me/email`, `/me/delete`, `/leaderboard`, `/health`), rules (Worker-defined tasks, timer and post-link checks, recruits, ledger idempotency keys, spot in line, review hold), error `reason`/`retryAt`. TS: new file `waitlist.ts` (`WaitlistState`, `WaitlistTask`, `WaitlistMe`, `WaitlistRules`, `WaitlistStartResult`, `WaitlistVerifyResult`, `WaitlistLeaderboard`, `WaitlistXResult`, `WaitlistDenyReason`, `WaitlistErrorBody`, …). §12.5: the waitlist's own stricter `_headers` (`connect-src 'self'`, Turnstile).

## 0.15.0 — 2026-12-14

- P19 — §12.1: `INTERNAL_ADMIN_ALLOWED_IPS` (moderation `POST /internal/hidden` needs its own allowlist, empty = loopback only; the read-only internal routes keep `INTERNAL_ALLOWED_IPS`). New §12.5: every static app ships Netlify `_headers` with a Content-Security-Policy generated by `@degen/config/headers` (`connect-src` = the network's RPC, REST, API and WS origins plus the app origins; `frame-ancestors 'none'` except the screener `/embed/*`). TS types unchanged.

## 0.14.0 — 2026-12-14

- P14 — §2: `Activity.txHash` is `''` for block-level rows: x/bridge mints queued deposits in its end blocker, and their `bridge_in` rows carry the id `{height}:{txCount}:{n}`, the minted amount and the summary "Bridged {amount} {symbol} in from {network}"; `NetworkStatus.paused.bridge` reflects x/bridge params. §3: `/wallets/:addr/activity` accepts a comma-separated `kind` list. §8: bridge links (`&amount`, withdrawals, `/tx/{trackId}`, `/history`, `/status`). §9: exact `bridge.json` vector format. §10: four new `bridge:*` error mappings. §12.2: bridge-attester metrics and alerts. §12.4: the `bridge.json` networks config. TS: a doc comment on `Activity.txHash`; no shape change (0.13.0 is taken by P15).

## 0.13.0 — 2026-12-14

- P15 — §2: new `NftWindow`, `NftWindowStats`, `NftHolder`, `NftHistoryPoint`, `NftAllowlist`, `NftCollectionUpload`; optional `NftCollection.stats.windows` (1h/24h/7d volume, sales, change) and `NftCollection.banner`; optional `NetworkStatus.blockTime` (mint timers follow the chain clock). §3: `/nft/collections` takes `window`, `creator`, `verified`; `/wallets/:addr/nfts` takes `listed`; new `GET /wallets/:addr/nft-offers`, `GET /nft/collections/:addr/holders`, `GET /nft/collections/:addr/history`, `GET /nft/allowlists/:root`, `POST /media/collection`, `PUT /nft/collections/:addr/profile`. §7: `kind=nft` uploads, collection folders and allowlists, display URLs of collection images. TS: new types `NftWindow`, `NftWindowStats`, `NftHolder`, `NftHistoryPoint`, `NftAllowlist`, `NftCollectionUpload`; optional fields `NftCollection.stats.windows`, `NftCollection.banner`, `NetworkStatus.blockTime`.

## 0.12.0 — 2026-12-14

- P13 — §2: optional `TerminalSettings.slippagePoolBps` (AMM pool slippage; `slippageBps` stays the bonding-curve tolerance) and a doc comment on the per-column `pulseFilters`. §3: `/me/settings/terminal` defaults are now curve 10 %, pool 3 %, hotkeys off; `PUT` answers with the defaults filled in, like `GET`. Additive: old clients that never send `slippagePoolBps` keep working. TS: one optional field on `TerminalSettings`.

## 0.11.0 — 2026-12-14

- P17 — §3.2: Quests API (`/state`, `/profile`, quest `open`/`verify`, `/daily`, `/leaderboard`, `/referrals`, badges and their art and metadata, `/health`), rules (server-side checks, ledger idempotency keys, the daily multiplier, referral qualification, anti-sybil review, soulbound badge minting), error `reason`/`retryAt`. Uses §6 sessions and §12.1 internal APIs unchanged. TS: new file `quests.ts` (`QuestVerification`, `QuestState`, `QuestSeason`, `QuestView`, `QuestsMe`, `QuestsState`, `QuestOutcome`, `QuestVerifyResult`, `DailyResult`, `LeaderRow`, `Leaderboard`, `Invitee`, `Referrals`, `BadgeClaimStatus`, `BadgeCriterion`, `BadgeView`, `QuestDenyReason`, `QuestErrorBody`), exported from the package root and `@degen/types/quests`.

## 0.10.0 — 2026-12-09

- P08 — §5: provider error codes (`PROVIDER_ERROR_CODES`: 4001, 4002 request expired after 5 minutes, 4100, 4200, 4900, 4901, -32602, -32603), event payloads, `getAccount` → `null` without `connect`, request queue and fee `auto` semantics, `signAndBroadcast` resolves after CheckTx, discovery `icon`, the web wallet popup provider (`wallet.{DOMAIN}/connect?origin=…`, `postMessage` protocol) and the SDK kind `degen-web`. TS: new const `PROVIDER_ERROR_CODES`, types `ProviderErrorCode`, `ProviderRpcErrorLike`, `ProviderEventPayload`.

## 0.9.0 — 2026-12-09

- P12 — §2: new `BoostedToken` and `MarketStats` (additive); optional `TokenStats.volumeBuyQuote`, `buyers`, `sellers` (buy/sell split for the token page). §3: `/tokens` accepts `window` for `sort=trending`, the sorts `change5m` and `change6h`, and `order=asc`; new `GET /boosts` (Top boosted row) and `GET /stats/market` (24 h network totals). Existing responses unchanged. TS: new interfaces `BoostedToken`, `MarketStats`; optional fields `TokenStats.volumeBuyQuote`, `TokenStats.buyers`, `TokenStats.sellers`.

## 0.8.0 — 2026-12-09

- P09 — §3: public `GET /wallets/:addr/meta` (`firstSeen`, `firstFunder`, `txCount`; SDK `walletMeta`) for Scan. §3.1: Faucet API (`POST /claim`, `GET /claim/:id`, `GET /status`, `GET /me`, error `reason`/`retryAt`, limits, batching, the localnet-only `FAUCET_MOCK_X`). §12.1: `meta.x.id` (additive) and the `txCount` meaning. §12.2: `degen_faucet_queue`, `degen_faucet_send_errors_total` with alerts, dashboard metrics. TS: new file `faucet.ts` (`FaucetClaim`, `FaucetStatus`, `FaucetEligibility`, `FaucetDenyReason`, `FaucetClaimStatus`, `FaucetErrorBody`), exported from the package root and `@degen/types/faucet`.

## 0.7.0 — 2026-12-09

- P11 — §2: optional `Token.replies` (visible comments in the thread) and `Token.nsfwReports` (distinct reporters with an open `nsfw` report), filled by every token list and `tokens:new` / `pulse:*` payloads; they feed the Pump board cards and its "Hide NSFW reports" filter. §3: `GET /comments?author=` lists one address's comments across tokens (`ta` or `author` is required). Additive, no behavior change for existing callers. TS: two optional fields on `Token`.

## 0.6.0 — 2026-12-09

- P06 — §1.6: boosts are counted from `MsgFundCommunityPool` with memo `degen:app=screener;v=1;boost=<ta>` (`MsgSend` to the treasury is blocked), plus the `boostScore` formula. §2: `NetworkStatus.service?: ServiceHealth` (REST `/v1/status` only, not WS). §3: `/admin/*`, `/openapi.json` and `/healthz` endpoints, per-address write limits. §4: `tx:{hash}` catch-up from the DB, hub limits (50 connections per IP, 4 KB messages, 1013 for slow clients). §6: X linking details (`degen_x_oauth` cookie, token revocation, `?x=` codes). §7: CDN path rewrite, `MEDIA_DIR` on localnet. §11: `MODERATORS`, the action log. §12.1: `x` and `fundedCount` in `meta` (additive), the `POST /internal/hidden` body, `INTERNAL_ALLOWED_IPS`, parameters of every quest type. §12.2: the remaining service metrics. TS: new interface `ServiceHealth`, optional field `NetworkStatus.service`.

## 0.5.0 — 2026-12-09

- P05 — §9: exact `adr036.json` format (fields `name` and `signBytesHex` added so that both the sign doc and the signature can be checked; 4 cases). TS types and endpoints unchanged.

## 0.4.0 — 2026-12-08

- P04 — §12.2: service metrics for monitoring (`degen_indexer_lag_blocks`, `degen_bridge_paused`, `degen_faucet_balance_low`, job names). §12.3: the `peers.json` network manifest (schema `infra/public/peers.schema.json`). TS types unchanged.

## 0.3.0 — 2026-12-08

- P02 — §9: exact formats of `amm.json` and `launchpad.json`. §10: error mappings `amm:*` and `launchpad:*` (codes from 01 §7–§8). TS types unchanged.
- P03 — §9: `merkle.json` format (`{addresses, rootHex, proofs}`, trees of 1, 7 and 1000 addresses). §10: error mappings `names:ErrNameExpired`, `names:ErrInvalidName`, `nftlaunch:ErrPhaseNotActive`, `nftlaunch:ErrSoldOut`, `nftlaunch:ErrNotTransferable`, `nftmarket:ErrMaxTotalExceeded`, `nftmarket:ErrOfferExpired`, `nftmarket:ErrNotOwner` (codes from 01 §9–§11). TS types unchanged.

## 0.2.0 — 2026-12-08

- P01 — §10: error mappings `token:ErrSendToTA`, `token:ErrTaExists`, `token:ErrInvalidMetadata` (x/token codes from 01 §6). TS types unchanged.

## 0.1.0 — 2026-12-08

- init — first version of the contracts: DTOs from 02 §2 (`api.ts`), the wallet provider from 02 §5 (`provider.ts`).
- P00 — §4: added the TS block `ws.ts` (channels, payload per channel, client and server messages, `WS_LIMITS`). A formalization of the protocol with no behavior change.
