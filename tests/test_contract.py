"""The server's daily summary matches the shared contract the app is also tested against."""

from __future__ import annotations

import json

from tests import contract


def test_server_summary_matches_contract(tmp_path, monkeypatch):
    monkeypatch.setattr(contract.sys, "path", list(contract.sys.path))
    fixture = json.loads(contract.FIXTURE.read_text(encoding="utf-8"))
    assert contract.build(tmp_path)["cases"] == fixture["cases"]
