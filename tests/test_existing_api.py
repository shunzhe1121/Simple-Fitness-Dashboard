"""The current web UI keeps working on a migrated copy of the real database."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app import api, config, repository


def test_old_endpoints_behave_the_same_after_migration(real_db_copy, monkeypatch):
    before = repository.daily_summary("2026-11-26")  # read before migration columns exist
    monkeypatch.setattr(config, "ACCESS_TOKEN", "test-token")
    monkeypatch.setattr(config, "access_enabled", lambda: False)
    with TestClient(api.app) as client:  # startup runs the migration
        after = client.get("/api/summary/daily", params={"date": "2026-11-26"}).json()
        for key in ("target_calories", "deficit", "tdee", "today_burn"):
            assert after[key] == before[key], key
        assert after["diet"]["total"] == before["diet"]["total"]

        assert client.get("/api/stats/range", params={"days": 30, "date_to": "2026-11-27"}).status_code == 200
        created = client.post("/api/records/diet", json={"food_name": "测试", "date": "2026-12-06"}).json()
        rid = created["records"][0]["id"]
        assert client.put(f"/api/records/diet/{rid}", json={"calories": 100}).json()["calories"] == 100
        assert client.delete(f"/api/records/diet/{rid}").status_code == 200
        assert client.get("/api/export").status_code == 200
        assert client.get("/api/meals").status_code == 200
