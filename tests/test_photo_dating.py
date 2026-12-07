"""Photos are filed under the day and meal they were taken, not the upload day."""

from __future__ import annotations

import io

import pytest
from PIL import Image

from app import vision


def jpeg(taken: str | None = None) -> bytes:
    image = Image.new("RGB", (64, 48), (200, 150, 90))
    exif = Image.Exif()
    if taken:
        exif.get_ifd(0x8769)[36867] = taken
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif.tobytes())
    return buffer.getvalue()


@pytest.mark.parametrize("taken,meal", [
    ("2026-11-26T08:12:00", "早餐"), ("2026-11-26T12:06:00", "午餐"),
    ("2026-11-26T15:30:00", "加餐"), ("2026-11-26T18:47:00", "晚餐"),
    ("2026-11-26T23:10:00", "加餐"), ("2026-11-26T03:00:00", "加餐"), (None, None),
])
def test_meal_from_time(taken, meal):
    assert vision.meal_type_for(taken) == meal


def test_exif_time_is_read():
    assert vision.read_taken_at(jpeg("2026:11:24 19:02:11")) == "2026-11-24T19:02:11"
    assert vision.read_taken_at(jpeg()) is None
    assert vision.read_taken_at(b"not an image") is None


def upload(client, photos: list[tuple[str, bytes]], **form):
    files = [("files", (name, data, "image/jpeg")) for name, data in photos]
    response = client.post("/api/meals/upload", files=files, data=form)
    assert response.status_code == 200, response.text
    return response.json()


def test_batch_upload_files_each_photo_under_its_own_day_and_meal(client):
    result = upload(client, [
        ("a.jpg", jpeg("2026:11:24 08:20:00")),
        ("b.jpg", jpeg("2026:11:25 19:15:00")),
        ("c.jpg", jpeg()),  # no EXIF: falls back to the date field
    ], date="2026-12-06")
    got = [(r["date"], r["meal_type"], r["taken_at"]) for r in result["saved"]]
    assert got == [
        ("2026-11-24", "早餐", "2026-11-24T08:20:00"),
        ("2026-11-25", "晚餐", "2026-11-25T19:15:00"),
        ("2026-12-06", None, None),
    ]


def test_client_supplied_time_wins_and_uid_makes_retries_safe(client):
    photo = jpeg("2026:11:24 08:20:00")
    first = upload(client, [("a.jpg", photo)], taken_at="2026-11-26T12:06:00", uid="phone-1")
    assert (first["saved"][0]["date"], first["saved"][0]["meal_type"]) == ("2026-11-26", "午餐")
    again = upload(client, [("a.jpg", photo)], taken_at="2026-11-26T12:06:00", uid="phone-1")
    assert again["saved"][0]["id"] == first["saved"][0]["id"]
    assert len(client.get("/api/meals").json()["images"]) == 1


def test_origin_and_fingerprint_are_stored_and_synced(client):
    upload(client, [("a.jpg", jpeg("2026:11:24 08:20:00"))], uid="p-1", origin="phone-abc", fingerprint="123-deadbeef")
    rows = client.get("/api/sync/pull", params={"since": 0}).json()["changes"]["meal_photo"]
    row = next(r for r in rows if r["uid"] == "p-1")
    assert (row["origin"], row["fingerprint"]) == ("phone-abc", "123-deadbeef")
    # A device cannot rewrite who added the photo or what it contains
    client.post("/api/sync/push", json={"changes": {"meal_photo": [{**row, "origin": "pc", "fingerprint": "x", "updated_at": "2030-01-01T00:00:00.000Z"}]}})
    again = next(r for r in client.get("/api/sync/pull", params={"since": 0}).json()["changes"]["meal_photo"] if r["uid"] == "p-1")
    assert (again["origin"], again["fingerprint"]) == ("phone-abc", "123-deadbeef")



def test_recognition_result_set_on_a_device_reaches_the_server(client):
    upload(client, [("a.jpg", jpeg("2026:11:24 12:20:00"))], uid="p-3", origin="phone-abc")
    row = next(r for r in client.get("/api/sync/pull", params={"since": 0}).json()["changes"]["meal_photo"] if r["uid"] == "p-3")
    text = "###\n食物: 牛肉面\n卡路里: 560\n###"
    client.post("/api/sync/push", json={"changes": {"meal_photo": [{**row, "status": "analyzed", "result_text": text, "updated_at": "2030-01-01T00:00:00.000Z"}]}})
    again = next(r for r in client.get("/api/sync/pull", params={"since": 0}).json()["changes"]["meal_photo"] if r["uid"] == "p-3")
    assert (again["status"], again["result_text"]) == ("analyzed", text)


def test_photo_recorded_on_the_phone_before_upload_arrives_recorded(client):
    result = upload(client, [("a.jpg", jpeg("2026:11:24 12:20:00"))], uid="p-4", status="imported", result_text="###\n食物: 面\n###")
    assert (result["saved"][0]["status"], result["saved"][0]["result_text"]) == ("imported", "###\n食物: 面\n###")
    weird = upload(client, [("b.jpg", jpeg("2026:11:24 12:21:00"))], uid="p-5", status="hacked")
    assert weird["saved"][0]["status"] == "pending"
