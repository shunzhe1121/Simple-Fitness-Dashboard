<p align="center"><a href="README-CN.md">简体中文</a> · <b>English</b></p>

# Simple Fitness Recorder: local-first fitness tracker with photo meal logging, phone ↔ PC sync and an optional AI assistant

Simple Fitness Recorder logs diet, workouts and body measurements against a daily calorie target. Data lives only on your own PC and phone, which sync with each other directly; no cloud service is involved.

One frontend (React + TypeScript) runs both in the PC browser and in the Android app. The FastAPI server on the PC is the sync hub and runs Garmin sync, AI daily reports and the assistant. Photo recognition runs on the device itself: the phone calls the model directly, so logging a meal needs no PC.

## Screenshots

#### Desktop · Today

![Desktop today](assets/screenshots/desktop-today.jpg)

#### Mobile · Today

<p align="center"><img src="assets/screenshots/mobile-today.jpg" width="320" alt="Mobile today"></p>

#### Desktop · Trends

![Desktop trends](assets/screenshots/desktop-stats.jpg)

#### Mobile · Trends

<p align="center"><img src="assets/screenshots/mobile-stats.jpg" width="320" alt="Mobile trends"></p>

## Installation

### PC

Requires Python 3.10+. The built frontend ships in `web/dist/`, so running the server needs no Node.js.

```bash
git clone git@github.com:shunzhe1121/Simple-Fitness-Dashboard.git
cd Simple-Fitness-Dashboard
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### Android

Open the repository's [latest release](https://github.com/shunzhe1121/Simple-Fitness-Dashboard/releases/latest) on the phone and install `fitness-recorder-v*.apk` (allow "install unknown apps" the first time). 2.0 is signed with the same key as 1.x and installs over it.

GitHub Actions builds and publishes the APK whenever `web/` changes on main, or when the "Android APK" workflow is run by hand. The signing keystore lives in the repository secret `ANDROID_KEYSTORE_BASE64`, base64-encoded.

To build locally on Windows, run `build-apk.bat` (needs Node.js, JDK 17, the Android SDK and the keystore at `web/android/app/fitness-recorder-release.jks`).

## Usage

```bash
python run.py
```

Open http://127.0.0.1:8000 (on Windows, `start.bat` does the same).

- **Today**: week strip, calories left, a meal-segmented budget bar, macros, and a photo timeline by meal.
- **Log a meal** (the camera button): pick a batch of photos; each is filed by the time it was taken (EXIF) into the right day and meal, recognised on the device, then reviewed and confirmed by day. A photo is recognised once and recorded once, however many devices are open. Or type: matches come from your own food history, offline and free.
- **Log**, **Trends** (7/30/90 days), and **Me** (goals, pairing, Garmin, AI reports, assistant, theme, export).
- **AI & watch settings** (under Me): pick a provider and paste the API key on any device; the settings sync between devices and the PC's `.env` (the later edit wins). The Garmin account is stored on the PC. Keys are write-only in the UI.

### Pairing the phone

1. Install [Tailscale](https://tailscale.com/) on both PC and phone (free personal plan) so the phone reaches the PC from anywhere. Same Wi-Fi only? Skip this.
2. On the PC open **Me → Connect phone**: it shows a QR code.
3. Scan it with the phone's camera; the app opens and pairs. Without a camera, paste the pairing link in the app under **Me → Connect PC**.

The phone keeps a full local copy and syncs on open, on resume, when back online and every minute. The later edit wins.

## Project structure

```
repo/
├── app/          FastAPI backend: API, SQLite (with sync triggers), sync protocol, nutrition, parsing, vision, LangGraph agent
├── web/          Frontend (React + TypeScript + Vite + Tailwind), shared by the PC browser and the Android app
│   ├── dist/     Built frontend served by FastAPI (committed)
│   └── android/  Capacitor 6 Android project
├── shared/       Business rules (rules.json) and cross-language contract fixtures used by both Python and TypeScript
├── tests/        pytest suites
├── docs/         Architecture decisions (mobile-v2.md)
├── .github/      GitHub Actions: builds the APK and publishes a release
├── build-apk.bat Local Windows APK build (fallback)
└── run.py        Server entry point
```

## Development

```bash
pip install -r requirements.txt -r requirements-dev.txt && python -m pytest tests
cd web && npm install && npm run dev    # /api is proxied to 127.0.0.1:8000
npm test && npm run build
```

Calorie rules live in `shared/rules.json` only. After changing them, run `python -m tests.contract --write` to regenerate the contract fixture both test suites check against.

## Contributing

1. Fork the repository.
2. Create a branch: `git checkout -b feature/xxx`.
3. Make changes and add tests.
4. Run all tests locally and make sure they pass.
5. Open a pull request describing (a) motivation and (b) impact scope.

## License

MIT — see the [LICENSE](LICENSE) file.

## Contact

Open an issue at https://github.com/shunzhe1121/Simple-Fitness-Dashboard/issues
