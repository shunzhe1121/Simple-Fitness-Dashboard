"""Push/pull between the PC and a phone, simulated through the HTTP API."""

from __future__ import annotations

import uuid

from app import repository


def stamp(text: str) -> str:
    return f"2026-12-06T{text}.000Z"


def pull(client, since=0) -> dict:
    response = client.get("/api/sync/pull", params={"since": since})
    assert response.status_code == 200
    return response.json()


def push(client, changes: dict):
    return client.post("/api/sync/push", json={"changes": changes})


def test_pull_from_zero_returns_everything_without_local_ids(client):
    repository.add_record("diet", {"food_name": "米饭", "calories": 174})
    data = pull(client)
    assert data["rev"] > 0
    rows = data["changes"]["diet"]
    assert len(rows) == 1 and "id" not in rows[0] and rows[0]["uid"]
    assert {r["uid"] for r in data["changes"]["profile"]} == {"profile"}


def test_phone_insert_reaches_the_pc_and_comes_back_once(client):
    start = pull(client)["rev"]
    uid = uuid.uuid4().hex
    row = {"uid": uid, "date": "2026-12-05", "meal_type": "午餐", "food_name": "牛肉面",
           "calories": 530, "updated_at": stamp("12:00:00")}
    result = push(client, {"diet": [row]}).json()
    assert result["applied"] == 1 and result["skipped"] == []

    stored = repository.list_records("diet", date="2026-12-05")
    assert [r["food_name"] for r in stored] == ["牛肉面"]
    assert stored[0]["updated_at"] == stamp("12:00:00")

    changes = pull(client, start)["changes"]["diet"]
    assert [r["uid"] for r in changes] == [uid]
    assert pull(client, result["rev"])["changes"]["diet"] == []


def test_last_writer_wins(client):
    uid = uuid.uuid4().hex
    push(client, {"diet": [{"uid": uid, "food_name": "面", "calories": 500,
                            "updated_at": stamp("10:00:00")}]})

    # An older edit from a second device loses
    late = push(client, {"diet": [{"uid": uid, "food_name": "面", "calories": 999,
                                   "updated_at": stamp("09:00:00")}]}).json()
    assert late["applied"] == 0 and late["skipped"][0]["reason"] == "server_newer"
    assert late["skipped"][0]["row"]["calories"] == 500  # server copy returned for the client

    # A newer edit wins
    newer = push(client, {"diet": [{"uid": uid, "food_name": "面", "calories": 600,
                                    "updated_at": stamp("11:00:00")}]}).json()
    assert newer["applied"] == 1
    assert repository.list_records("diet")[0]["calories"] == 600


def test_pc_edit_beats_an_earlier_phone_edit(client):
    row = repository.add_record("diet", {"food_name": "面", "calories": 500})
    repository.update_record("diet", row["id"], {"calories": 520})  # stamped "now"
    stale = push(client, {"diet": [{"uid": row["uid"], "food_name": "面", "calories": 1,
                                    "updated_at": "2020-01-01T00:00:00.000Z"}]}).json()
    assert stale["skipped"][0]["reason"] == "server_newer"
    assert repository.get_record("diet", row["id"])["calories"] == 520


def test_photo_link_on_diet_rows_survives_sync(client):
    uid = uuid.uuid4().hex
    push(client, {"diet": [{"uid": uid, "food_name": "面", "photo_uid": "p1",
                            "updated_at": stamp("10:00:00")}]})
    assert pull(client)["changes"]["diet"][0]["photo_uid"] == "p1"


def test_partial_push_keeps_other_fields(client):
    uid = uuid.uuid4().hex
    push(client, {"diet": [{"uid": uid, "food_name": "面", "meal_type": "午餐",
                            "calories": 500, "protein": 20, "updated_at": stamp("10:00:00")}]})
    push(client, {"diet": [{"uid": uid, "calories": 450, "updated_at": stamp("10:05:00")}]})
    row = repository.list_records("diet")[0]
    assert (row["food_name"], row["meal_type"], row["calories"], row["protein"]) == \
        ("面", "午餐", 450, 20)


def test_deletes_travel_both_ways(client):
    # Phone deletes a row the PC has
    row = repository.add_record("diet", {"food_name": "面"})
    push(client, {"diet": [{"uid": row["uid"], "deleted_at": "2026-12-06 10:00:00",
                            "updated_at": "2099-01-01T00:00:00.000Z"}]})
    assert repository.list_records("diet") == []

    # PC deletes a row; the phone gets a tombstone
    other = repository.add_record("diet", {"food_name": "饭"})
    rev = pull(client)["rev"]
    repository.soft_delete("diet", [other["id"]])
    tombstones = pull(client, rev)["changes"]["diet"]
    assert [t["uid"] for t in tombstones] == [other["uid"]] and tombstones[0]["deleted_at"]


def test_profile_and_goals_sync(client):
    result = push(client, {"profile": [{"uid": "profile", "height": 174,
                                        "updated_at": "2099-01-01T00:00:00.000Z"}],
                           "goals": [{"uid": "goals", "daily_calories": 2800,
                                      "updated_at": "2099-01-01T00:00:00.000Z"}]}).json()
    assert result["applied"] == 2
    assert repository.get_profile()["height"] == 174
    assert repository.get_goals()["daily_calories"] == 2800


def test_bad_input_is_rejected_with_a_reason(client):
    assert push(client, {"diet": [{"uid": "x", "updated_at": "2026-12-06 10:00"}]}).status_code == 400
    assert push(client, {"diet": [{"food_name": "no uid", "updated_at": stamp("10:00:00")}]}).status_code == 400
    assert push(client, {"nonsense": []}).status_code == 400


def test_photo_metadata_needs_an_uploaded_photo(client):
    result = push(client, {"meal_photo": [{"uid": "nope", "meal_type": "午餐",
                                           "updated_at": stamp("10:00:00")}]}).json()
    assert result["skipped"][0]["reason"] == "photo_not_uploaded"


def test_app_auth_header_and_image_token(fresh_db, monkeypatch):
    from fastapi.testclient import TestClient

    from app import api, config

    monkeypatch.setattr(config, "ACCESS_TOKEN", "tok-123")
    with TestClient(api.app) as c:
        assert c.get("/api/sync/pull").status_code == 401
        assert c.get("/api/sync/pull", headers={"Authorization": "Bearer tok-123"}).status_code == 200
        preflight = c.options("/api/sync/pull", headers={
            "Origin": "https://localhost", "Access-Control-Request-Method": "GET"})
        assert preflight.status_code == 200
        # image route: token in the query is accepted without a redirect
        assert c.get("/api/photos/none/image?k=tok-123", follow_redirects=False).status_code == 404
