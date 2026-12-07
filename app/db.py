"""SQLite 连接管理与建表。

每次操作开一条新连接，用完即关：单用户场景下开销可以忽略，
换来的是彻底规避 SQLite 的跨线程限制问题。
"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from typing import Iterator

from . import config

# 建表语句。三张记录表都带 deleted_at 做软删除，
# 误删之后还能从回收站找回来。
SCHEMA = """
CREATE TABLE IF NOT EXISTS diet_records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT    NOT NULL,
    meal_type   TEXT,
    food_name   TEXT    NOT NULL,
    amount      TEXT,
    calories    REAL,
    protein     REAL,
    fat         REAL,
    carbs       REAL,
    source      TEXT    DEFAULT 'manual',
    note        TEXT,
    created_at  TEXT    NOT NULL,
    deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS workout_records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT    NOT NULL,
    category    TEXT    NOT NULL,
    duration_min REAL,
    calories    REAL,
    distance_km REAL,
    avg_hr      REAL,
    source      TEXT    DEFAULT 'manual',
    note        TEXT,
    created_at  TEXT    NOT NULL,
    deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS body_records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT    NOT NULL,
    weight      REAL,
    body_fat    REAL,
    waist       REAL,
    sleep_hours REAL,
    deep_sleep_min REAL,
    rem_sleep_min REAL,
    sleep_score INTEGER,
    resting_hr  REAL,
    stress_avg  REAL,
    steps       INTEGER,
    calories_burned REAL,
    source      TEXT    DEFAULT 'manual',
    note        TEXT,
    created_at  TEXT    NOT NULL,
    deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS daily_reports (
    date        TEXT PRIMARY KEY,
    content     TEXT NOT NULL,
    model       TEXT,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS garmin_sync_log (
    date        TEXT NOT NULL,
    kinds       TEXT,
    synced_at   TEXT NOT NULL,
    PRIMARY KEY (date)
);

CREATE TABLE IF NOT EXISTS user_profile (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    height          REAL,
    birth_year      INTEGER,
    gender          TEXT,
    activity_level  TEXT,
    goal_type       TEXT,
    updated_at      TEXT
);

CREATE TABLE IF NOT EXISTS goals (
    id                    INTEGER PRIMARY KEY CHECK (id = 1),
    bmr                   REAL,
    tdee                  REAL,
    daily_calories        REAL,
    protein_g             REAL,
    fat_g                 REAL,
    carbs_g               REAL,
    target_weight         REAL,
    workout_days_per_week INTEGER,
    updated_at            TEXT
);

CREATE TABLE IF NOT EXISTS pending_actions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    action_type TEXT    NOT NULL,
    record_type TEXT    NOT NULL,
    payload     TEXT    NOT NULL,
    summary     TEXT,
    status      TEXT    NOT NULL DEFAULT 'pending',
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    role        TEXT    NOT NULL,
    content     TEXT    NOT NULL,
    created_at  TEXT    NOT NULL
);

-- 待识别的餐食图片。平时拍照攒着，等电脑开着时一次性上传识别，
-- 识别出的文本仍走 parser 解析，与「粘贴识图结果」共用同一条链路。
CREATE TABLE IF NOT EXISTS meal_images (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT    NOT NULL,
    original    TEXT,
    stored_name TEXT    NOT NULL,
    mime        TEXT,
    status      TEXT    NOT NULL DEFAULT 'pending',
    result_text TEXT,
    error       TEXT,
    record_ids  TEXT,
    created_at  TEXT    NOT NULL,
    deleted_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_diet_date    ON diet_records (date);
CREATE INDEX IF NOT EXISTS idx_workout_date ON workout_records (date);
CREATE INDEX IF NOT EXISTS idx_body_date    ON body_records (date);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages (created_at);
CREATE INDEX IF NOT EXISTS idx_meal_images_date ON meal_images (date);
"""


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """打开一条数据库连接，正常结束自动提交，异常自动回滚。"""
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """建表并写入单例行（个人资料与目标各只有一行）。"""
    with connect() as conn:
        conn.executescript(SCHEMA)
        conn.execute("INSERT OR IGNORE INTO user_profile (id) VALUES (1)")
        conn.execute("INSERT OR IGNORE INTO goals (id) VALUES (1)")
        _migrate(conn)
        _install_sync(conn)


# 已有库的增量迁移：PRAGMA 里查不到的列就 ALTER 加上，
# 旧数据保持原样，新列默认为 NULL。
_MIGRATIONS: list[tuple[str, str]] = [
    ("workout_records", "distance_km REAL"),
    ("workout_records", "avg_hr REAL"),
    ("workout_records", "source TEXT DEFAULT 'manual'"),
    ("body_records", "sleep_hours REAL"),
    ("body_records", "deep_sleep_min REAL"),
    ("body_records", "rem_sleep_min REAL"),
    ("body_records", "sleep_score INTEGER"),
    ("body_records", "resting_hr REAL"),
    ("body_records", "stress_avg REAL"),
    ("body_records", "steps INTEGER"),
    ("body_records", "calories_burned REAL"),
    ("body_records", "source TEXT DEFAULT 'manual'"),
    # 照片按拍摄时间归档：taken_at 是照片里的拍摄时刻（本地时间），meal_type 由它推出
    ("meal_images", "taken_at TEXT"),
    ("meal_images", "meal_type TEXT"),
    # 从照片识别出来的饮食记录指回那张照片，今日时间线用它显示缩略图
    ("diet_records", "photo_uid TEXT"),
    # 去重：origin 是添加这张照片的设备（只有它负责识别），fingerprint 是原图内容指纹（同一张图不收第二次）
    ("meal_images", "origin TEXT"),
    ("meal_images", "fingerprint TEXT"),
]

# ---------------------------------------------------------------- 多端同步
#
# 手机和电脑各存一份完整数据，靠下面三列对齐：
#   uid        全局唯一 ID，各端都用它认同一条记录（整数 id 只在本机有效）
#   updated_at 最后修改时刻（UTC，毫秒），冲突时以较晚的为准
#   rev        服务器上的变更序号，手机凭它增量拉取「上次之后变过的行」
#
# rev 和 updated_at 由触发器维护，而不是靠每个写入函数记得去改：
# 任何一条 INSERT/UPDATE（包括佳明同步、导入、软删除）都会自动拿到新 rev，
# 不会有写入路径漏掉同步。

# 参与同步的表 → 同步时的类型名。user_profile 和 goals 是单例，uid 固定。
SYNC_TABLES: dict[str, str] = {
    "diet_records": "diet",
    "workout_records": "workout",
    "body_records": "body",
    "meal_images": "meal_photo",
    "user_profile": "profile",
    "goals": "goals",
}
SINGLETON_UIDS = {"user_profile": "profile", "goals": "goals"}

# SQLite 的 UTC 毫秒时间，字符串可直接按字典序比较先后
NOW_UTC_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"


def _install_sync(conn: sqlite3.Connection) -> None:
    """补齐同步列、建变更计数器和触发器，并给老数据回填 uid / rev。可重复执行。"""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS sync_counter "
        "(id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL)"
    )
    conn.execute("INSERT OR IGNORE INTO sync_counter (id, value) VALUES (1, 0)")

    for table in SYNC_TABLES:
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        for column, ddl in (("uid", "TEXT"), ("updated_at", "TEXT"), ("rev", "INTEGER")):
            if column not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")

        conn.executescript(
            f"""
            CREATE TRIGGER IF NOT EXISTS trg_{table}_sync_ins AFTER INSERT ON {table}
            BEGIN
                UPDATE sync_counter SET value = value + 1 WHERE id = 1;
                UPDATE {table} SET
                    rev = (SELECT value FROM sync_counter WHERE id = 1),
                    uid = COALESCE(NEW.uid, lower(hex(randomblob(16)))),
                    updated_at = COALESCE(NEW.updated_at, {NOW_UTC_SQL})
                WHERE rowid = NEW.rowid;
            END;

            CREATE TRIGGER IF NOT EXISTS trg_{table}_sync_upd AFTER UPDATE ON {table}
            WHEN NEW.rev IS OLD.rev
            BEGIN
                UPDATE sync_counter SET value = value + 1 WHERE id = 1;
                UPDATE {table} SET
                    rev = (SELECT value FROM sync_counter WHERE id = 1),
                    updated_at = CASE
                        WHEN NEW.updated_at IS OLD.updated_at THEN {NOW_UTC_SQL}
                        ELSE NEW.updated_at
                    END
                WHERE rowid = NEW.rowid;
            END;
            """
        )

        # 老数据回填：单例用固定 uid，其余随机；这条 UPDATE 会触发上面的触发器补 rev
        if table in SINGLETON_UIDS:
            conn.execute(
                f"UPDATE {table} SET uid = ? WHERE uid IS NULL", (SINGLETON_UIDS[table],)
            )
        else:
            conn.execute(
                f"UPDATE {table} SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL"
            )

        conn.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{table}_uid ON {table} (uid)")
        conn.execute(f"CREATE INDEX IF NOT EXISTS ix_{table}_rev ON {table} (rev)")


def current_rev() -> int:
    """服务器当前的变更序号。"""
    row = query_one("SELECT value FROM sync_counter WHERE id = 1")
    return int(row["value"]) if row else 0


def _migrate(conn: sqlite3.Connection) -> None:
    """对老库逐列检查并补齐新增字段。"""
    for table, column_def in _MIGRATIONS:
        column = column_def.split()[0]
        existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column_def}")


def query(sql: str, params: tuple = ()) -> list[dict]:
    """执行查询并返回字典列表。"""
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(row) for row in rows]


def query_one(sql: str, params: tuple = ()) -> dict | None:
    """执行查询并返回首行，无结果时返回 None。"""
    with connect() as conn:
        row = conn.execute(sql, params).fetchone()
    return dict(row) if row else None


def execute(sql: str, params: tuple = ()) -> int:
    """执行写入语句，返回新增行 id（非插入语句返回受影响行数）。"""
    with connect() as conn:
        cursor = conn.execute(sql, params)
        return cursor.lastrowid if cursor.lastrowid else cursor.rowcount
