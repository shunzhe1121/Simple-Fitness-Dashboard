"""The server's parser matches the shared contract the app's parser is also tested against."""

from __future__ import annotations

import json

from tests import parse_contract


def test_server_parser_matches_contract():
    fixture = json.loads(parse_contract.FIXTURE.read_text(encoding="utf-8"))
    assert parse_contract.build()["cases"] == fixture["cases"]
