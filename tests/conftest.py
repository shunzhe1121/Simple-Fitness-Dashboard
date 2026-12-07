"""Shared fixtures: every test runs against its own throwaway SQLite file."""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import config, db  # noqa: E402

REAL_DB = ROOT / "data" / "fitness.db"


@pytest.fixture
def fresh_db(tmp_path, monkeypatch):
    """An empty database with the current schema."""
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "fitness.db")
    monkeypatch.setattr(config, "MEALS_DIR", tmp_path / "meals")
    # A non-empty token stops startup from generating one and writing it into .env
    monkeypatch.setattr(config, "ACCESS_TOKEN", "test-token")
    db.init_db()
    return tmp_path / "fitness.db"


@pytest.fixture
def real_db_copy(tmp_path, monkeypatch):
    """A copy of the user's real database, before migration. Skipped if absent."""
    if not REAL_DB.exists():
        pytest.skip("data/fitness.db not present")
    target = tmp_path / "fitness.db"
    shutil.copy(REAL_DB, target)
    monkeypatch.setattr(config, "DB_PATH", target)
    monkeypatch.setattr(config, "MEALS_DIR", tmp_path / "meals")
    return target


@pytest.fixture
def client(fresh_db, monkeypatch):
    """FastAPI test client bound to the fresh database, access guard off."""
    from fastapi.testclient import TestClient

    from app import api

    monkeypatch.setattr(config, "access_enabled", lambda: False)
    with TestClient(api.app) as test_client:
        yield test_client
