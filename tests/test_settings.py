"""In-app settings: values land in .env, take effect at once, and keys are never sent back."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app import config


def test_settings_roundtrip(fresh_db, tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text("# note\nLLM_MODEL=old-model\nPORT=8000\n", encoding="utf-8")
    monkeypatch.setattr(config, "ENV_PATH", env)
    for key in config.EDITABLE:
        monkeypatch.setattr(config, key, "")
    monkeypatch.setattr(config, "LLM_MODEL", "old-model")
    from app.api import app

    with TestClient(app) as c:
        h = {"Authorization": "Bearer test-token"}
        r = c.put("/api/settings", headers=h, json={"values": {"VISION_API_KEY": "sk-abcdef1234", "VISION_MODEL": " m1 ", "LLM_MODEL": "new-model"}})
        assert r.status_code == 200
        body = r.json()
        assert body["settings"]["VISION_API_KEY"] == {"set": True, "hint": "1234"}
        assert "sk-abcdef1234" not in r.text
        assert body["settings"]["VISION_MODEL"] == {"value": "m1"}
        assert config.VISION_API_KEY == "sk-abcdef1234" and config.LLM_MODEL == "new-model"
        text = env.read_text(encoding="utf-8")
        assert "LLM_MODEL=new-model" in text and "old-model" not in text
        assert "# note" in text and "PORT=8000" in text and "VISION_API_KEY=sk-abcdef1234" in text

        assert c.put("/api/settings", headers=h, json={"values": {"PORT": "1"}}).status_code == 400
        assert c.put("/api/settings", headers=h, json={"values": {"LLM_MODEL": "a\nPORT=1"}}).status_code == 400
        assert c.put("/api/settings", json={"values": {"LLM_MODEL": "x"}}).status_code == 401


def test_ai_settings_sync_and_relay(fresh_db, tmp_path, monkeypatch):
    env = tmp_path / ".env"
    env.write_text("", encoding="utf-8")
    monkeypatch.setattr(config, "ENV_PATH", env)
    for key in (*config.EDITABLE, "AI_SETTINGS_UPDATED_AT"):
        monkeypatch.setattr(config, key, "")
    from app.api import app

    h = {"Authorization": "Bearer test-token"}
    with TestClient(app) as c:
        assert c.get("/api/settings/ai").status_code == 401
        assert c.get("/api/settings/ai", headers=h).json()["updated_at"] == ""
        # Keys typed into .env by hand carry no timestamp; devices must still pick them up
        monkeypatch.setattr(config, "LLM_API_KEY", "sk-hand")
        assert c.get("/api/settings/ai", headers=h).json()["updated_at"] == "1970-01-01T00:00:00.000Z"
        # A phone pushes an edit it made offline, with its own timestamp
        stamp = "2026-12-07T06:00:00.000Z"
        r = c.put("/api/settings", headers=h, json={"values": {"LLM_API_KEY": "sk-zz9", "LLM_BASE_URL": "https://m.example/v1", "LLM_MODEL": "m-vl"}, "updated_at": stamp})
        assert r.status_code == 200
        ai = c.get("/api/settings/ai", headers=h).json()
        assert ai == {"values": {"LLM_API_KEY": "sk-zz9", "LLM_BASE_URL": "https://m.example/v1", "LLM_MODEL": "m-vl",
                                 "VISION_API_KEY": "", "VISION_BASE_URL": "", "VISION_MODEL": ""}, "updated_at": stamp}
        assert c.put("/api/settings", headers=h, json={"values": {"LLM_MODEL": "x"}, "updated_at": "yesterday"}).status_code == 400

        # The relay forwards to the configured model (vision falls back to the main model) and passes the reply through
        sent = {}

        class Reply:
            status_code = 401
            text = '{"error":"bad key"}'

        def fake_post(url, headers, json, timeout):
            sent.update(url=url, auth=headers["Authorization"], model=json["model"])
            return Reply()

        import requests

        monkeypatch.setattr(requests, "post", fake_post)
        r = c.post("/api/ai/relay", headers=h, json={"kind": "vision", "body": {"model": "ignored", "messages": []}})
        assert r.json() == {"status": 401, "body": '{"error":"bad key"}'}
        assert sent == {"url": "https://m.example/v1/chat/completions", "auth": "Bearer sk-zz9", "model": "m-vl"}
        assert c.post("/api/ai/relay", headers=h, json={"kind": "other", "body": {}}).status_code == 400
