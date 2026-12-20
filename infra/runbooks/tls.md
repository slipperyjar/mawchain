# TLS: certificate rotation and failures

The `rpc.`, `rest.` and `grpc.` certificates live on the RPC servers in `/etc/degen/tls/` (nginx); the mode is set by
`proxy_tls_mode` in the inventory:

- `letsencrypt`: certbot HTTP-01 through a webroot, renewed by the `certbot.timer` timer. Both RPC servers serve
  one DNS name (round-robin), so nginx forwards an unknown ACME token to the neighbor: each server renews
  its own certificate by itself;
- `provided`: your own certificate and key from the controller (`nginx_tls_cert_file`, `nginx_tls_key_file`);
- `selfsigned`: for the first launch, while DNS does not point at the servers yet.

## Check the expiry

```bash
echo | openssl s_client -connect rpc.<domain>:443 -servername rpc.<domain> 2>/dev/null | openssl x509 -noout -dates -ext subjectAltName
ssh degenops@<rpc-ip> sudo certbot certificates
```

## Planned rotation

- Let's Encrypt: nothing to do; `certbot renew` runs twice a day and nginx is reloaded by the
  deploy hook. To force it: `sudo certbot renew --force-renewal && sudo systemctl reload nginx`.
- `provided`: put the new files on the controller, run `./deploy.sh <env> --limit rpc`.
- The certificate key leaked (ended up in a chat or the repository): revoke it (`sudo certbot revoke --cert-name degen-<env>`),
  issue a new one (`./deploy.sh <env> --limit rpc`).

## Failures

| Error                                                          | Cause                                                                   | What to do                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `certbot` → `Timeout during connect (likely firewall problem)` | port 80 is closed at the provider or in ufw                             | `sudo ufw status` (80 and 443 must be open), the firewall in the host panel           |
| `certbot` → `NXDOMAIN` / `no valid A records`                  | DNS has not updated yet or the name does not exist                      | `dig +short rpc.<domain>`, wait for the TTL, temporarily `proxy_tls_mode: selfsigned` |
| `too many certificates already issued`                         | the Let's Encrypt limit (5 identical per week)                          | wait a week, or `nginx_tls_acme_staging: true` for tests                              |
| One RPC renewed, the other did not                             | the neighbor does not forward the token (nginx on the neighbor is down) | fix nginx on the neighbor, rerun `certbot renew`                                      |
| Browser: `NET::ERR_CERT_COMMON_NAME_INVALID`                   | the certificate lacks the name                                          | check `subjectAltName` and `proxy_hosts` in the inventory                             |
