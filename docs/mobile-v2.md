# Mobile v2: phone app with local data, synced with the PC

Architecture decisions and status of 2.0. Read this before working on the app, the sync layer or the UI.

## Decisions

- **One frontend for phone and PC.** React + TypeScript + Vite + Tailwind + Motion, packaged for Android with Capacitor. The PC opens the same build in a browser, served by FastAPI. The 1.x frontends (`static/`, `pwa/`, `mobile/`) are deleted; `web/` is the only UI.
- **Every device holds a full copy of the data.** The PC is the sync hub because Garmin sync, AI reports and the assistant run there.
- **Sync protocol** (`app/sync.py`): each synced row has `uid` (global id), `updated_at` (UTC ISO, ms) and `rev` (server change number). The phone pushes its changed rows, then pulls everything with `rev > last_rev`. Conflicts: the later `updated_at` wins. Deletes are tombstones (`deleted_at`).
- **`rev` and `updated_at` are maintained by SQLite triggers** (`db._install_sync`), so no write path can forget them. Do not set `rev` by hand; set `updated_at` only when applying a change from another device.
- **Photos are filed by when they were taken.** Upload order: client `taken_at` > photo EXIF > `date` field > today. The meal comes from the hour (`vision.meal_type_for`). Each photo is recognised and parsed on its own.
- **Recognition runs on the PC** (one API key, one prompt). Offline, the phone queues photos and can log by typing against a personal food library built from past records.
- **Phone ↔ PC transport:** Tailscale (stable `100.x` address, free personal plan) or the home Wi-Fi. The app authenticates with `Authorization: Bearer <ACCESS_TOKEN>`; `<img>` tags carry `?k=<token>` instead (accepted on `/api/*` only, no cookie set).
- **Pairing:** the PC shows a QR of `fitrec://pair?u=<address>&t=<token>`. The Android manifest claims the `fitrec` scheme, so the system camera opens the app, which stores the connection and does a full resync. The link can also be pasted.
- **Business rules have one source:** `shared/rules.json` (meal by hour, deficit bands, measured-burn window, step burn). `app/rules.py` and `web/src/lib/rules.ts` read it. The day summary exists in Python (`repository.daily_summary`) and TypeScript (`web/src/lib/summary.ts`, so the phone works offline); `shared/contract/summary.json` is generated from synthetic cases by `python -m tests.contract --write` and both `pytest` and `vitest` check against it. Known gap: the TS summary has no formula fallback when `goals.tdee` is empty.
- **Android package:** `com.shunzhe.fitdashboard`, the same id and keystore as 1.x, so 2.0 installs as an upgrade. Built and published as a GitHub Release by `.github/workflows/android.yml` (keystore from the secret `ANDROID_KEYSTORE_BASE64`); `build-apk.bat` is the local fallback.
- **Visual direction:** structure from direction B (week strip + photo timeline, photo-grid review with day-level select), color rules from direction A (cool chalk ground, ink navy, color only for macros: red protein, yellow fat, blue carbs). Mockups: https://claude.ai/artifact/HpKFuZ1C1XTMQ2JWJw7RHc

## Stages

| Stage | Scope | Status |
| --- | --- | --- |
| 1 | Sync columns + triggers + migration, `/api/sync/pull` and `/api/sync/push`, photo dating by EXIF, per-photo recognition, Bearer auth | Done |
| 2 | App shell, design tokens, Today, type-to-log with personal food library, local store + sync engine | Done |
| 3 | Batch photo flow (pick, date, queue, upload, review), Android project + build script | Done; APK built by GitHub Actions |
| 4 | Log, trends, goals, pairing, Garmin, reports, assistant, theme; old frontends deleted | Done |

Verified on a copy of the real database (Playwright, two browser contexts as two devices): EXIF dating and meal assignment, per-photo recognition (vision mocked), review and commit, rows reaching the server with `photo_uid`, an edit on one device reaching the other, a delete propagating as a tombstone.

## Pending confirmation

These endpoints are no longer called by the UI. They are public API of an open-source project, so they stay until there is evidence nobody else calls them (or after a deprecation period):

- `GET/PUT /api/profile`, `GET/PUT /api/goals` (the app syncs these rows instead)
- `/api/records/{type}` CRUD, `/trash`, `/restore`
- `POST /api/parse/import`, `GET /api/meals`, `GET /api/meals/{id}/image`, `POST /api/meals/mark-imported`, `DELETE /api/meals/{id}`
- `GET /api/summary/daily`, `GET /api/stats/range`, `POST /api/import`, `GET/PUT /api/memory`, `DELETE /api/agent/history`

The agent's tools call `repository` directly, not these endpoints.

## Running the tests

    pip install -r requirements.txt -r requirements-dev.txt
    python -m pytest tests
    cd web && npm install && npm test
