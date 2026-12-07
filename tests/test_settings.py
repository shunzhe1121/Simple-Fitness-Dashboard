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
