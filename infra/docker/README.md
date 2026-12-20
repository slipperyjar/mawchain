# infra/docker — docker assets of the deploy (P04)

There is no shared Dockerfile here: every image is either the node image of P01 (`chain/Dockerfile`, released
as `ghcr.io/<owner>/degend:vX.Y.Z` by `.github/workflows/release.yml`) or a pinned upstream image.

| Where                                                     | What                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `infra/public/docker-compose.validator.yml`               | one-command node for external validators (`install.sh --docker`)               |
| `infra/ansible/roles/services/templates/compose.yml.j2`   | services hosts: Postgres, Redis, cAdvisor, the service images of P06, P09, P14 |
| `infra/ansible/roles/monitoring/templates/compose.yml.j2` | monitoring host: Prometheus, Alertmanager, Grafana (host network, 127.0.0.1)   |
| `infra/ansible/roles/docker`                              | docker.io + compose v2 from the Ubuntu archive, log rotation, registry mirrors |
| `infra/test/e2e/Dockerfile`                               | the "fresh VPS" image of the rehearsal                                         |
| `infra/localnet/docker-compose.yml`                       | local dev stack (P00)                                                          |

Rule: published ports bypass ufw, so every compose file on a server binds to `127.0.0.1` or uses the host
network with loopback listeners. Only `docker-compose.validator.yml` publishes p2p 26656.
