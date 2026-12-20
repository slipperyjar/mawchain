# Spam wave: tokens, comments, names, NFTs

Lookalike tokens, slurs in names, comment floods, phishing links in descriptions. The chain is not
censored; moderation hides content in the apps (02 §11). Moderators are the addresses in the API's
`MODERATORS`; every action lands in `moderation_log`.

## 1. Hide content

In any app signed in as a moderator, or with the API directly (session cookie of a moderator):

```bash
curl -X POST https://api.<domain>/v1/admin/hide -H 'Content-Type: application/json' \
  -H "Origin: https://scan.<domain>" --cookie "degen_session=…" \
  -d '{"kind":"token","id":"maw1…","reason":"impersonation"}'
```

Kinds: `token`, `comment`, `collection`, `profile`. Hidden tokens drop out of Pulse and trending on
the next stats tick. `GET /v1/admin/reports` lists user reports; resolve them with
`POST /v1/admin/reports/:id/resolve`. `/v1/admin/log` shows who did what.

## 2. Slow the spammers

- Comments: one per 10 s and 60 per hour per address (P06); for a farm, hide the profiles
  (`kind: profile`) so their comments disappear.
- Token creation costs the launchpad create fee; if a wave continues, raise `create_fee` through an
  expedited governance proposal (`MsgUpdateParams`, 15 min).
- Names: registration costs per length; hide abusive names' profiles, report them in the channel.
- Faucet: tighten `FAUCET_IP_PER_DAY` and deny the farm's IP ranges at the proxy
  ([ddos.md](ddos.md) §2); the X-account and address cooldowns already stop single-key farming.

## 3. Imitation

Verified badges come only from `/v1/admin/verify`; lookalike symbols of verified tokens are
flagged in pump and swap (`apps/pump/src/lib/lookalike.ts`, `apps/swap/src/lib/spoof.ts`), and
lookalike names and collections in names and nft. Hide lookalikes that slip through; never verify on request in DMs.

## 4. Afterwards

Post in the channel what was hidden and why (`moderation_log` export). If a pattern repeats, add a
rule to the API's create-time checks in the owning block.
