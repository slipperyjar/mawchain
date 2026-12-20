"""Shared paths and fixtures of the infra tests (pytest infra/ansible/tests)."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import jsonschema
import pytest

ANSIBLE_DIR = Path(__file__).resolve().parents[1]
INFRA_DIR = ANSIBLE_DIR.parent
REPO_ROOT = INFRA_DIR.parent
PUBLIC_DIR = INFRA_DIR / "public"


def _load_filters():
    spec = importlib.util.spec_from_file_location("degen_filters", ANSIBLE_DIR / "filter_plugins" / "degen.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["degen_filters"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="session")
def filters():
    return _load_filters()


@pytest.fixture(scope="session")
def repo_root() -> Path:
    return REPO_ROOT


@pytest.fixture(scope="session")
def peers_schema():
    schema = json.loads((PUBLIC_DIR / "peers.schema.json").read_text())
    jsonschema.Draft202012Validator.check_schema(schema)
    return jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker())
