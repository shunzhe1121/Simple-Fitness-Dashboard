"""业务规则的唯一来源：shared/rules.json。

服务器（这里）和手机 App（web/src/lib/rules.ts）读同一份文件，
改餐次时段、缺口分档、手表消耗阈值只改那一个 JSON。
"""

from __future__ import annotations

import json
from pathlib import Path

_PATH = Path(__file__).resolve().parent.parent / "shared" / "rules.json"
RULES: dict = json.loads(_PATH.read_text(encoding="utf-8"))

MEAL_BY_HOUR: list[dict] = RULES["meal_by_hour"]
MEAL_FALLBACK: str = RULES["meal_fallback"]
MEASURED_BURN_MIN: float = float(RULES["measured_burn_min"])
MEASURED_BURN_WINDOW_DAYS: int = int(RULES["measured_burn_window_days"])
DAILY_STEPS_REF: int = int(RULES["daily_steps_ref"])
STEP_KCAL: float = float(RULES["step_kcal"])
DEFICIT_BANDS: list[dict] = RULES["deficit_bands"]
