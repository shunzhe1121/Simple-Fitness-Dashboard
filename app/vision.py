"""餐食照片在电脑上的存放：压缩落盘、读拍摄时间、按时间推餐次。

识别本身在 App 里做（web/src/lib/ai.ts）：手机直接调模型，电脑网页经 /api/ai/relay 转发。
"""

from __future__ import annotations

import io
import re
import uuid
from pathlib import Path

from PIL import Image, ImageOps

from . import config, rules

# 落盘规格：长边压到 1280、JPEG q85。
# 手机原图动辄 4-8 MB，存原图既占地方、回看也慢；
# 1280 对「认出一盘菜是什么、大概多少量」这个任务的清晰度绰绰有余。
MAX_SIDE = 1280
JPEG_QUALITY = 85

# 允许接收的图片类型
ALLOWED_MIME = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/bmp",
}


class VisionError(Exception):
    """识图过程中的可预期错误，消息直接给用户看。"""


def _normalize(raw: bytes) -> bytes:
    """纠正方向、限制长边、统一转 JPEG，返回新的字节流。

    手机拍的照片方向信息在 EXIF 里，不转正的话识别出来的图可能是躺倒的。
    """
    try:
        image = Image.open(io.BytesIO(raw))
        image = ImageOps.exif_transpose(image)
        if image.mode not in ("RGB", "L"):
            image = image.convert("RGB")
        image.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=JPEG_QUALITY, optimize=True)
        return buffer.getvalue()
    except Exception as error:  # noqa: BLE001 — Pillow 抛的异常种类多
        raise VisionError(f"图片无法解析，可能格式不支持或文件损坏：{error}") from error


# ---------------------------------------------------------------- 拍摄时间
#
# 攒一批照片一次性上传时，上传那天不等于吃饭那天。照片 EXIF 里的拍摄时间
# 才是真实的「哪天哪一餐」，所以先读它，再压缩（压缩会丢掉 EXIF）。

_EXIF_IFD = 0x8769
_DATETIME_ORIGINAL = 36867
_DATETIME = 306



def read_taken_at(raw: bytes) -> str | None:
    """读照片的拍摄时间，返回本地时间 'YYYY-MM-DDTHH:MM:SS'；读不到返回 None。

    手机相机写的 EXIF 时间不带时区，本身就是拍摄地的本地时间，正好对应「吃饭那天」。
    """
    try:
        exif = Image.open(io.BytesIO(raw)).getexif()
    except Exception:  # noqa: BLE001 — 坏图交给 save_image 报错，这里只是读不到时间
        return None
    value = exif.get_ifd(_EXIF_IFD).get(_DATETIME_ORIGINAL) or exif.get(_DATETIME)
    return normalize_taken_at(value)


def normalize_taken_at(value) -> str | None:
    """把 EXIF（'2026:11:26 08:12:33'）或 ISO 写法统一成 'YYYY-MM-DDTHH:MM:SS'。"""
    if not value:
        return None
    text = str(value).strip().replace("T", " ")
    match = re.match(r"^(\d{4})[:-](\d\d)[:-](\d\d) (\d\d):(\d\d)(?::(\d\d))?", text)
    if not match:
        return None
    y, mo, d, h, mi, sec = match.groups()
    if not (1 <= int(mo) <= 12 and 1 <= int(d) <= 31 and int(h) < 24):
        return None
    return f"{y}-{mo}-{d}T{h}:{mi}:{sec or '00'}"


def meal_type_for(taken_at: str | None) -> str | None:
    """按拍摄时刻推断餐次。"""
    if not taken_at:
        return None
    hour = int(taken_at[11:13])
    for slot in rules.MEAL_BY_HOUR:  # 时段表在 shared/rules.json，左闭右开
        if slot["from"] <= hour < slot["to"]:
            return slot["meal"]
    return rules.MEAL_FALLBACK


def save_image(raw: bytes, original_name: str, day: str) -> dict:
    """压缩后落盘，返回存储信息（stored_name 是相对 data/meals 的路径）。"""
    data = _normalize(raw)
    target_dir = config.MEALS_DIR / day
    target_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{day}/{uuid.uuid4().hex}.jpg"
    (config.MEALS_DIR / stored_name).write_bytes(data)
    return {
        "stored_name": stored_name,
        "original": original_name,
        "mime": "image/jpeg",
        "bytes": len(data),
    }


def image_path(stored_name: str) -> Path:
    """把数据库里的相对路径还原为绝对路径。"""
    return config.MEALS_DIR / stored_name
