"""Migration and trigger behaviour: every write gets a uid, an updated_at and a new rev."""

from __future__ import annotations

import re
import sqlite3

from app import db, repository

ISO_UTC = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
RECORD_TABLES = ("diet_records", "workout_records", "body_records", "meal_images")


def _counts(path) -> dict:
    conn = sqlite3.connect(path)
    try:
        return {
            t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in (*RECORD_TABLES, "user_profile", "goals")
        }
    finally:
        conn.close()


def test_migrating_real_data_keeps_every_row_and_tags_it(real_db_copy):
    before = _counts(real_db_copy)
    db.init_db()
    assert _counts(real_db_copy) == before

    for table in (*RECORD_TABLES, "user_profile", "goals"):
        rows = db.query(f"SELECT uid, rev, updated_at FROM {table}")
        uids = [r["uid"] for r in rows]
        assert all(uids) and len(set(uids)) == len(uids), table
        assert all(r["rev"] for r in rows), table
        assert all(ISO_UTC.match(r["updated_at"]) for r in rows), table

    assert db.query_one("SELECT uid FROM user_profile")["uid"] == "profile"
    assert db.query_one("SELECT uid FROM goals")["uid"] == "goals"


def test_migration_is_idempotent(real_db_copy):
    db.init_db()
    rev = db.current_rev()
    snapshot = db.query("SELECT uid, rev FROM diet_records ORDER BY id")
    db.init_db()
    assert db.current_rev() == rev
    assert db.query("SELECT uid, rev FROM diet_records ORDER BY id") == snapshot


def test_every_write_path_bumps_rev(fresh_db):
    seen = [db.current_rev()]

    def bumped():
        seen.append(db.current_rev())
        return seen[-1] > seen[-2]

    row = repository.add_record("diet", {"food_name": "米饭", "calories": 174})
    assert bumped() and row["uid"] and row["rev"] == seen[-1]
    assert ISO_UTC.match(row["updated_at"])

    edited = repository.update_record("diet", row["id"], {"calories": 200})
    assert bumped() and edited["rev"] == seen[-1]
    assert edited["updated_at"] >= row["updated_at"]

    repository.soft_delete("diet", [row["id"]])
    assert bumped()
    assert repository.get_record("diet", row["id"])["deleted_at"]

    repository.upsert_device_record(
        "body", {"date": "2026-12-01", "steps": 4000}, {"date": "2026-12-01"}
    )
    assert bumped()

    repository.update_profile({"height": 174})
    assert bumped()
    assert ISO_UTC.match(db.query_one("SELECT updated_at FROM user_profile")["updated_at"])

    repository.update_goals({"daily_calories": 2800})
    assert bumped()


def test_import_replace_leaves_tombstones(fresh_db):
    old = repository.add_record("diet", {"food_name": "旧记录"})
    repository.import_all({"diet": [{"food_name": "新记录"}]}, replace=True)
    assert repository.get_record("diet", old["id"])["deleted_at"]
    names = [r["food_name"] for r in repository.list_records("diet")]
    assert names == ["新记录"]
