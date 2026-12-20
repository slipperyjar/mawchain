# DDoS on the RPC or the API

Alerts: `DegenRpc5xx`, `DegenServiceDown`, latency panels in Grafana, users' reports. Validators
are not exposed (only p2p, P04), so a flood hits the RPC proxies, the API and Netlify.

## 1. Which layer

```bash
# on an RPC proxy
sudo tail -f /var/log/nginx/access.log | awk '{print $1}' | sort | uniq -c | sort -rn | head
sudo nginx -T | grep -E 'limit_req|limit_conn'
# on the API host
curl -s 127.0.0.1:9464/metrics | grep -iE 'http|rate'   # METRICS_PORT of the API (default 9464)
```

## 2. Actions, cheapest first

1. **Block the top sources** at the proxy: add `deny <ip-or-cidr>;` lines to the `server` blocks
   of `/etc/nginx/conf.d/degen-nodes.conf`, `sudo nginx -t && sudo nginx -s reload`. The next
   `./deploy.sh` overwrites the file: make the list permanent in
   `infra/ansible/roles/proxy/templates/degen-nodes.conf.j2` after the incident.
2. **Tighten limits**: lower `proxy_rpc_rate`, `proxy_rest_rate`, `proxy_grpc_rate` and
   `proxy_ws_conn_per_ip` in `inventory/<env>/group_vars` and run `./deploy.sh <env> --limit rpc`;
   on the API lower `RATE_LIMIT_PER_SECOND` and `RATE_LIMIT_PER_MINUTE` and restart it. Apps
   degrade gracefully (cached data, retry states).
3. **Heavy JSON-RPC**: if the load comes from expensive RPC methods, block those methods at the proxy for the
   duration of the incident and record them in the advisory.
4. **Move traffic**: put a CDN or a provider DDoS filter in front of `rpc.` and `api.` (DNS
   change, TTL 300). Netlify apps are already behind Netlify's edge.
5. **Shed load**: the faucet can pause claims (`FAUCET_PAUSED=true`); the screener and terminal
   keep working from cached API data.

## 3. Afterwards

Record the peak rate and the sources; if the limits were too loose, change the inventory defaults
and the load numbers in a private security advisory (GitHub → Security → Advisories → New draft advisory).
