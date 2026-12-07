"""多端同步：手机和电脑各存一份完整数据，这里负责两边对齐。

协议只有两步，手机每次联网时按顺序调用：

1. push：把本机改过的行（新增、修改、删除都算）发给服务器。
   服务器按 uid 认行，比较 updated_at，较晚的一方胜出（last-writer-wins）。
   输掉的行原样跳过，下一步 pull 会把服务器上的版本带回去。
2. pull：带上次拿到的 rev，取回服务器上 rev 更大的所有行（含墓碑）。

删除一律是软删除（deleted_at 有值），所以删除也能作为一行变更同步过去。
rev 和 updated_at 由数据库触发器维护（见 db._install_sync），这里只读不写 rev。

数据量是个人级的（几百到几千行），pull 不分页，一次返回全部变更。
"""

from __future__ import annotations

import re

from . import db, repository, utils

# 同步类型 → 表名，与 db.SYNC_TABLES 互为反向
TABLES: dict[str, str] = {kind: table for table, kind in db.SYNC_TABLES.items()}

# pull 时不发给客户端的列：整数 id 只在本机有效；图片的磁盘路径、MIME 是服务器内部细节
_PRIVATE_COLUMNS = {"id", "stored_name", "mime"}

# 照片元数据允许手机改的字段。照片本身必须走上传接口，push 不能凭空建一张图。
_PHOTO_FIELDS = ("date", "meal_type", "status", "result_text", "error", "deleted_at")

# updated_at 必须是 UTC ISO 时间（2026-12-06T07:13:00.123Z），否则字典序比较会出错
_ISO_UTC = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$")


class SyncError(Exception):
    """客户端发来的数据不合法，消息直接返回给客户端。"""


# ---------------------------------------------------------------- pull


def pull(since: int = 0) -> dict:
    """返回 rev > since 的所有行，按类型分组；rev 是这次拉取后的游标。"""
    since = max(int(since or 0), 0)
    # 先读游标再读数据：读数据期间新写入的行 rev 一定更大，下次 pull 不会漏
    rev = db.current_rev()
    changes: dict[str, list[dict]] = {}
    for kind, table in TABLES.items():
        rows = db.query(
            f"SELECT * FROM {table} WHERE rev > ? AND rev <= ? ORDER BY rev",
            (since, rev),
        )
        changes[kind] = [_public(row) for row in rows]
    return {"rev": rev, "changes": changes}


def _public(row: dict) -> dict:
    return {k: v for k, v in row.items() if k not in _PRIVATE_COLUMNS}


# ---------------------------------------------------------------- push


def push(changes: dict) -> dict:
    """应用客户端发来的变更。返回 {"applied", "skipped", "rev"}。

    skipped 里是因为服务器版本更新而没有采用的行，附原因，方便客户端排查。
    """
    if not isinstance(changes, dict):
        raise SyncError("changes 必须是 {类型: [行, ...]} 的对象")

    applied = 0
    skipped: list[dict] = []
    for kind, rows in changes.items():
        if kind not in TABLES:
            raise SyncError(f"未知的同步类型：{kind}")
        if not isinstance(rows, list):
            raise SyncError(f"{kind} 必须是数组")
        for row in rows:
            outcome = _apply(kind, row)
            if outcome == "applied":
                applied += 1
            else:
                # 附上服务器当前版本，客户端直接覆盖本地，不用等下次 pull
                current = db.query_one(
                    f"SELECT * FROM {TABLES[kind]} WHERE uid = ?", (row.get("uid"),)
                )
                skipped.append({
                    "kind": kind,
                    "uid": row.get("uid"),
                    "reason": outcome,
                    "row": _public(current) if current else None,
                })

    return {"applied": applied, "skipped": skipped, "rev": db.current_rev()}


def _apply(kind: str, row: dict) -> str:
    """应用一行，返回 "applied" 或跳过原因。"""
    if not isinstance(row, dict):
        raise SyncError(f"{kind} 里有一项不是对象")
    uid = str(row.get("uid") or "").strip()
    if not uid:
        raise SyncError(f"{kind} 里有一行缺少 uid")
    updated_at = row.get("updated_at")
    if not isinstance(updated_at, str) or not _ISO_UTC.match(updated_at):
        raise SyncError(f"{kind} {uid} 的 updated_at 不是 UTC ISO 时间：{updated_at!r}")

    table = TABLES[kind]
    existing = db.query_one(f"SELECT * FROM {table} WHERE uid = ?", (uid,))
    if existing and (existing.get("updated_at") or "") >= updated_at:
        return "server_newer"

    if kind in repository.RECORD_TYPES:
        _apply_record(kind, table, uid, row, existing, updated_at)
    elif kind == "profile":
        repository.update_profile(row, updated_at=updated_at)
    elif kind == "goals":
        repository.update_goals(row, updated_at=updated_at)
    elif kind == "meal_photo":
        if not existing:
            return "photo_not_uploaded"
        _apply_photo(table, uid, row, updated_at)
    return "applied"


def _apply_record(
    kind: str, table: str, uid: str, row: dict, existing: dict | None, updated_at: str
) -> None:
    """饮食 / 训练 / 身体记录：沿用 repository 的字段归一化，再按 uid 新增或覆盖。"""
    # 先把服务器上的旧值垫底，客户端只发了部分字段时也不会把其余字段清空
    merged = {**(existing or {}), **row}
    cleaned = repository.normalize_fields(kind, merged)
    cleaned["deleted_at"] = merged.get("deleted_at") or None
    cleaned["updated_at"] = updated_at

    if existing:
        assignments = ", ".join(f"{field} = ?" for field in cleaned)
        db.execute(
            f"UPDATE {table} SET {assignments} WHERE uid = ?", (*cleaned.values(), uid)
        )
        return

    cleaned["uid"] = uid
    cleaned["created_at"] = merged.get("created_at") or utils.now_str()
    columns = ", ".join(cleaned)
    placeholders = ", ".join("?" for _ in cleaned)
    db.execute(
        f"INSERT INTO {table} ({columns}) VALUES ({placeholders})", tuple(cleaned.values())
    )


def _apply_photo(table: str, uid: str, row: dict, updated_at: str) -> None:
    """照片元数据：只改白名单字段（日期、餐次、识别状态与结果、删除）；图片本身走上传。"""
    fields = {field: row.get(field) for field in _PHOTO_FIELDS if field in row}
    if "date" in fields:
        fields["date"] = utils.resolve_date(fields["date"])
    fields["updated_at"] = updated_at
    assignments = ", ".join(f"{field} = ?" for field in fields)
    db.execute(f"UPDATE {table} SET {assignments} WHERE uid = ?", (*fields.values(), uid))
