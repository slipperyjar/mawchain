"""Renders the monitoring templates the way Ansible does (trim_blocks) and checks the YAML."""

from __future__ import annotations

import jinja2
import yaml

from conftest import ANSIBLE_DIR

ROLE = ANSIBLE_DIR / "roles" / "monitoring" / "templates"


def _env(filters) -> jinja2.Environment:
    env = jinja2.Environment(trim_blocks=True, undefined=jinja2.StrictUndefined)
    env.filters["degen_host_ip"] = filters.host_ip
    env.filters["difference"] = lambda a, b: [x for x in a if x not in b]
    return env


def test_prometheus_config_renders_valid_yaml(filters):
    groups = {
        "all": ["val-1", "rpc-1", "seed-1", "services-1"],
        "validators": ["val-1"],
        "rpc": ["rpc-1"],
        "seed": ["seed-1"],
        "services": ["services-1"],
        "monitoring": ["services-1"],
        "ungrouped": [],
    }
    hostvars = {
        "val-1": {"ansible_host": "10.0.0.1", "moniker": "v1", "provider": "a"},
        "rpc-1": {"ansible_host": "10.0.0.2"},
        "seed-1": {"ansible_host": "10.0.0.3"},
        "services-1": {"ansible_host": "10.0.0.4", "services_apps": [{"name": "api", "metrics_port": 9000, "job": "api"}]},
    }
    text = (ROLE / "prometheus.yml.j2").read_text()
    out = _env(filters).from_string(text).render(
        ansible_managed="test",
        groups=groups,
        hostvars=hostvars,
        degen_node_hosts=["val-1", "rpc-1", "seed-1"],
        monitoring_scrape_interval="15s",
        degen_env="e2e",
        degen_cometbft_metrics_port=26660,
        degen_node_exporter_port=9100,
        degen_mtail_port=3903,
        degen_cadvisor_port=8081,
        degen_services_metrics_port=9102,
    )
    config = yaml.safe_load(out)
    jobs = {j["job_name"]: j for j in config["scrape_configs"]}
    assert set(jobs) == {"prometheus", "alertmanager", "cometbft", "node", "proxy", "cadvisor", "api"}
    cometbft = jobs["cometbft"]["static_configs"]
    assert [c["targets"] for c in cometbft] == [["10.0.0.1:26660"], ["10.0.0.2:26660"], ["10.0.0.3:26660"]]
    assert cometbft[0]["labels"] == {"instance": "val-1", "role": "validator", "moniker": "v1", "provider": "a"}
    assert jobs["api"]["metrics_path"] == "/api/metrics"
    # Every job labels its targets by inventory host, so inhibit rules can match on `instance`.
    for job in config["scrape_configs"]:
        for sc in job["static_configs"]:
            if job["job_name"] not in ("prometheus", "alertmanager"):
                assert sc["labels"]["instance"] in groups["all"]


def test_alertmanager_config_renders_valid_yaml():
    text = (ROLE / "alertmanager.yml.j2").read_text()
    env = jinja2.Environment(trim_blocks=True, undefined=jinja2.StrictUndefined)
    for enabled in (True, False):
        out = env.from_string(text).render(
            ansible_managed="test",
            monitoring_telegram_enabled=enabled,
            monitoring_group_wait="30s",
            monitoring_group_interval="2m",
            monitoring_repeat_interval="3h",
            monitoring_telegram_chat_id=-100123,
            monitoring_telegram_api_url="https://api.telegram.org",
        )
        config = yaml.safe_load(out)
        assert config["route"]["receiver"] == ("telegram" if enabled else "blackhole")
        names = [r["name"] for r in config["receivers"]]
        assert ("telegram" in names) is enabled


def test_services_vhost_sends_the_websocket_path_to_its_own_replicas():
    env = jinja2.Environment(trim_blocks=True, undefined=jinja2.StrictUndefined)
    text = (ANSIBLE_DIR / "roles" / "services" / "templates" / "degen-services.conf.j2").read_text()
    out = env.from_string(text).render(
        ansible_managed="test",
        nginx_tls_fullchain="/etc/ssl/full.pem",
        nginx_tls_privkey="/etc/ssl/key.pem",
        degen_services_metrics_port=9102,
        degen_monitoring_ips=["10.0.0.9"],
        services_apps=[
            {"name": "api", "port": 8080, "env": {"API_ROLE": "rest"},
             "vhost": {"host": "api.example", "websocket": True, "ws_port": 8082}},
            {"name": "api-ws", "port": 8082, "env": {"API_ROLE": "ws"}},
            {"name": "faucet", "port": 8090, "vhost": {"host": "faucet.example"}},
        ],
    )
    api = out.split("server_name api.example;")[1].split("server_name")[0]
    ws_block = api.split("location = /v1/ws {")[1].split("}")[0]
    assert "proxy_pass http://127.0.0.1:8082;" in ws_block
    assert "proxy_set_header Upgrade $http_upgrade;" in ws_block
    rest_block = api.split("location / {")[1].split("}")[0]
    assert "proxy_pass http://127.0.0.1:8080;" in rest_block
    faucet = out.split("server_name faucet.example;")[1]
    assert "location = /v1/ws" not in faucet.split("server {")[0]
    assert "server_name api-ws" not in out
