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


def test_analyze_parses_each_photo_with_its_own_day(client, monkeypatch):
    upload(client, [("a.jpg", jpeg("2026:11:24 08:20:00")), ("b.jpg", jpeg("2026:11:25 19:15:00"))])
    answers = iter([
        "###\n食物: 猪肉包\n分量: 140g\n卡路里: 322\n###",
        "###\n食物: 麻辣香锅\n卡路里: 760\n###",
    ])
    monkeypatch.setattr(vision, "analyze", lambda path, meal=None: {"text": next(answers), "error": None})
    data = client.post("/api/meals/analyze", json={}).json()
    diet = [(r["date"], r["meal_type"], r["food_name"]) for r in data["parsed"]["diet"]]
    assert diet == [("2026-11-24", "早餐", "猪肉包"), ("2026-11-25", "晚餐", "麻辣香锅")]
