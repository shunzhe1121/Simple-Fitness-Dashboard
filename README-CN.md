<p align="center"><b>简体中文</b> · <a href="README.md">English</a></p>

# Simple Fitness Recorder：本地优先的健身记录助手，拍照记餐、手机电脑同步，可选 AI 助手

Simple Fitness Recorder 是一个本地优先的健身记录工具：记录饮食、训练与身体数据，对照每日热量目标。数据只存在你自己的电脑和手机上，两边自动同步，不经过任何云服务。

一套前端（React + TypeScript）同时跑在电脑浏览器和 Android App 里；电脑上的 FastAPI 服务是同步中枢，也负责佳明同步。手机上的 AI 功能（识图、AI 解析文字、健身助手、AI 日报）由 App 用自己存的 API Key 直接调模型，不需要连电脑。

## 界面预览

#### 桌面端 · 今日

![桌面端今日](assets/screenshots/desktop-today.jpg)

#### 手机端 · 今日

<p align="center"><img src="assets/screenshots/mobile-today.jpg" width="320" alt="手机端今日"></p>

#### 桌面端 · 趋势

![桌面端趋势](assets/screenshots/desktop-stats.jpg)

#### 手机端 · 趋势

<p align="center"><img src="assets/screenshots/mobile-stats.jpg" width="320" alt="手机端趋势"></p>

## 安装

### 电脑端

需要 Python 3.10+。前端已经构建好放在 `web/dist/`，只跑服务不需要 Node.js。

```bash
git clone git@github.com:shunzhe1121/Simple-Fitness-Dashboard.git
cd Simple-Fitness-Dashboard
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### 手机端（Android）

在手机浏览器打开本仓库的 [Releases](https://github.com/shunzhe1121/Simple-Fitness-Dashboard/releases/latest)，下载 `fitness-recorder-v*.apk` 安装（首次安装需允许「安装未知来源应用」）。2.0 与 1.x 用同一把签名密钥，可以直接覆盖升级。

安装包由 GitHub Actions 自动构建：`web/` 有改动推到 main，或在 Actions 页手动运行「Android APK」，就会签名打包并发布到 Releases。签名密钥以 base64 存在仓库的 Secret `ANDROID_KEYSTORE_BASE64` 里，不入库。

本地构建（备用）：Windows 上双击 `build-apk.bat`（需要 Node.js、JDK 17、Android SDK；会用国内镜像下载依赖），产物在 `apk/fitness-recorder-v<版本>.apk`。需要把签名密钥放在 `web/android/app/fitness-recorder-release.jks`。

## 使用

### 启动电脑端

```bash
python run.py
```

访问 http://127.0.0.1:8000。Windows 上也可以直接双击 `start.bat`。

- **今日**：一周条形图切日期；剩余热量、按餐分段的进度条、三大营养素；按餐次的照片时间线，点任一项可改。
- **记一餐**（底部中间的相机按钮）：从相册批量挑照片；或者直接打字，按你吃过的东西联想（离线可用、零成本）；也可以让电脑解析一段文字。
- **记录**：按天回看饮食、训练、身体数据，点开即可编辑或删除。
- **趋势**：7 / 30 / 90 天的摄入与目标、体重、营养素占比、训练时长。
- **我的**：目标（手动调整或按资料重算）、连接手机、佳明同步、AI 日报、健身助手、外观（浅色 / 深色 / 跟随系统）、导出数据。

每日热量目标按 BMR（Mifflin-St Jeor）→ TDEE（活动系数）→ 目标系数推算；接入手表数据后改用实测消耗动态调整。

### 连接手机

手机和电脑之间直接同步，不经过云：

1. 电脑和手机都装 [Tailscale](https://tailscale.com/)（个人版免费），登录同一个账号。这样手机在外面用流量也能连上家里的电脑。只在家用 Wi-Fi 的话可以跳过这步。
2. 电脑上打开「我的 → 连接手机」，会显示一个二维码（地址优先用 Tailscale 的 `100.x` 地址）。
3. 手机装好 App 后，用系统相机扫这个码，会自动打开 App 完成配对。扫不了码时，复制下面的配对链接发到手机，在 App 的「我的 → 连接电脑」里粘贴。

配对后，手机每次打开、切回前台、联网恢复和每分钟都会同步一次；在手机上记的内容先存本地，电脑关着也能用，连上后自动补传。冲突按「后改的为准」。

### 粘贴模板（不花 token）

在「记一餐」的输入框里直接粘贴带 `###` 分隔的模板文本（比如豆包的回复），App 会当场按规则读出每一项，显示「识别到模板，按规则读取，不调用 AI」，点「加入」即可。这一步在手机上完成，不调用模型、不需要连电脑。

输入框下方的「复制提示词去豆包识图」会复制同一份模板提示词：发给豆包并附上照片，把回复粘贴回来就行。

### 让 AI 解析（分层解析）

不是模板格式的文字，可以点「让 AI 解析」——豆包的原始输出、自己整理的菜单、
甚至顺手打的一段「早饭吃了鸡蛋沙拉 465 千卡」都行。解析分两层：

| 层 | 触发条件 | 成本 |
|---|---|---|
| 本地规则 | 文本带 `###` 分隔和「键: 值」特征 | 0 token |
| AI 兜底 | 本地解析后仍有残余片段 | 一次几百 token |

本地层先跑，只有它吃不下**剩下的片段**才交给模型，已命中的部分不重复付费。
两条入口（记一餐、AI 助手对话）共用同一套逻辑，口径一致。

一个容易漏的坑：识图输出常带「早 + 午合计」这类汇总行。它一旦被当成
独立记录，全天热量会直接翻倍。服务端在本地层和 AI 层都做了过滤，
命中的汇总行会被跳过并在预览里提示。

### 手机离线用 AI

手机 App 里，AI 解析文字、健身助手、AI 日报、按资料重算目标都在手机上完成：App 用自己存的 Key 直接调模型，读写的是手机上的那份数据，连上电脑时再同步过去。手机上的对话记录和日报只存在手机上；电脑网页仍用电脑上的助手和日报。提示词和电脑共用 `shared/prompts/` 里的同一份。

AI 兜底需要配文本模型（`LLM_*`），与识图用的视觉模型（`VISION_*`）是两套配置。

### 拍照识餐（图片分析）

适合「平时随手拍、攒几天一次性导入」的用法：

1. 点底部中间的相机按钮 →「从相册挑照片」，一次选好几天的照片。
2. App 读每张照片的拍摄时间（EXIF），自动分到对应的日期和餐次。
3. 手机直接调模型逐张识别、逐张解析（日期和餐次跟着照片走，不会混成一段），**不需要连电脑**；电脑网页上传的照片由本机服务转发请求，走同一套识别和解析。
4. 在「核对这一批」里按天勾选、改数、删项，点「记下」入库。

不会重复：一张照片只由添加它的设备识别，别的设备等结果同步过来；同一张照片在几台设备上记几次都只有一份；同一张图再选一次会直接跳过。

连上电脑时照片会补传过去，压缩后存在 `data/meals/<日期>/`，原图不保存。识别失败会给出具体原因（key 不对、余额不足、模型不支持图片等）。

需要一个能看图的多模态模型——**文本模型认不了图**。在 App 的「我的 → AI 与手表设置」里选服务商、粘贴 Key 即可：设置存在每台设备上，和电脑的 `.env` 互相同步，在哪一端改都行，以后改的为准。也可以直接编辑电脑上的 `.env`：

```bash
# 方案一：小米 MiMo（mimo-v2.6-flash 是全模态模型，认图 + 结构化输出）
VISION_API_KEY=sk-xxxxx
VISION_BASE_URL=https://api.xiaomimimo.com/v1
VISION_MODEL=mimo-v2.6-flash

# 方案二：SiliconFlow
VISION_API_KEY=你的 SiliconFlow key
VISION_BASE_URL=https://api.siliconflow.cn/v1
VISION_MODEL=Qwen/Qwen2.5-VL-7B-Instruct
```

三项留空时会回落到 `LLM_*`，那时识图会明确提示是哪个模型不支持。没配也能上传、看图库、删图。
未充值的 key 会返回 `402 账户余额不足`，这是计费错误不是配置错误——链路是通的，充上钱即可用。

**单张成本量级**：图片压到长边 1280 后约 1300 token，加提示词和 `###` 输出合计约 2000 token。
按 SiliconFlow 现价（Qwen2.5-VL-7B 输入输出均 $0.05/M、72B 均 $0.59/M）：

| 模型 | 单张 | 一天三张 | 一个月 |
|---|---:|---:|---:|
| Qwen2.5-VL-7B | 约 $0.0001 | 约 $0.0003 | 约 $0.01 |
| Qwen2.5-VL-72B | 约 $0.0012 | 约 $0.0035 | 约 $0.10 |

即「零点几分钱」这个量级，比几分钱还低。价格随厂商调整，下单前以官网为准。

### 佳明手表同步

在「我的 → AI 与手表设置」里填佳明账号（或直接写进 `.env`），日常同步走本地缓存的 OAuth token，不用反复输密码：

```bash
GARMIN_EMAIL=你的佳明账号（手机号也行）
GARMIN_PASSWORD=密码
```

首次登录若遇到短信验证码，跑一次 `python scripts/garmin_login.py` 完成验证即可，token 存在 `data/garmin_tokens/`。

每天早 8 点自动同步一次，也可以在「我的 → 佳明手表」手动同步最近 7 天。拉回来的字段：

| 来源 | 写入 | 说明 |
|---|---|---|
| 睡眠 | 睡眠时长 / 深睡 / REM / 睡眠评分 | |
| 每日汇总 | 步数 / 全天消耗 / 静息心率 / 平均压力 | 全天消耗是「0 点到此刻」的累计值，当天是半截数据，页面按日期判定完整性后再用 |
| 活动 | 跑步、骑行等 → 训练记录 | 自动归类到「有氧 / 全身」 |
| **体重** | 体重 / 体脂 | 见下 |

体重走 `/weight-service/weight/dateRange` 端点，**单位是克**，写入时转成 kg。两点注意：

- **称重是稀疏事件**，所以体重单独用 30 天的回看窗口（逐日数据只有 7 天），电脑关机几天再开机也不会漏掉期间的称重。重复同步是幂等的。
- **没有佳明智能秤时只有体重**，体脂 / BMI / 肌肉量在接口里全是 `null`（那几项要配合 Index 秤才有）。手动在佳明 App 里填的体重也能读到。

设备数据与手填数据按字段合并：**同一天已经手填过的字段一律不覆盖**，设备值只补空缺。所以佳明的体重不会顶掉你手动记的数，反过来也不会。

### 清空历史、从某天重新开始

数据都在 `data/fitness.db` 里。**先备份**（里面是真实健康数据，`data/` 已在 `.gitignore` 中）：

```bash
mkdir -p data/backups && cp data/fitness.db data/backups/fitness-before-reset.db
```

然后把目标日期之前的记录标成已删除。三类记录和照片要**软删除**（写 `deleted_at`），手机下次同步才会跟着删掉；硬删除的行手机不知道，会一直留在手机上。`goals`（热量目标）和 `user_profile`（身高 / 体重目标）没有日期列，属于设置，会原样保留：

```python
import sqlite3
from datetime import datetime, timezone

CUTOFF = "2026-10-12"   # 保留 >= 这一天
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
conn = sqlite3.connect("data/fitness.db")
for table in ("diet_records", "workout_records", "body_records", "meal_images"):
    conn.execute(f"UPDATE {table} SET deleted_at = ?, updated_at = ? "
                 "WHERE date < ? AND deleted_at IS NULL", (now, now, CUTOFF))
for table in ("daily_reports", "garmin_sync_log"):   # 不参与同步，直接删
    conn.execute(f"DELETE FROM {table} WHERE date < ?", (CUTOFF,))
conn.commit()
conn.close()
```

顺手把 `data/reports/` 下日期早于截止日的 `.md` 删掉，不然日报列表里还挂着一批已经没有记录的旧日报。

**务必再配一行 `GARMIN_SINCE`**：每天早 8 点的自动同步会回看最近 7 天，而且对窗口内每天都无条件写入，不看同步日志。也就是说光删不拦的话，明天旧日期就被手表数据填回来了：

```bash
GARMIN_SINCE=2026-10-12
```

早于这个日期的同步一律跳过（`garmin._days()` 里过滤），顺带也不会给那些日子补空日报。哪天不需要这条限制了，把 `.env` 里那行删掉重启即可。

## 公网访问（可选）

推荐用上面的 Tailscale：地址固定、只有你自己的设备能连，比把服务挂到公网安全。

仍然可以用 Cloudflare 临时隧道把本机服务映射到公网（`start.bat` 会顺手打开）：

```bash
python scripts/tunnel.py
```

它会打印一个 `https://xxx.trycloudflare.com` 地址和带令牌的入口链接。服务默认开启访问令牌校验，令牌在首次启动时自动生成并写入 `.env` 的 `ACCESS_TOKEN`：浏览器用 `地址/?k=令牌` 打开一次后凭 cookie 免输；App 配对时会存下令牌，请求时放在 `Authorization` 头里；不带令牌的请求一律返回 401。临时域名每次重启都会变，所以 App 不建议走这条路。

## 项目结构

```
repo/
├── app/                  FastAPI 后端：API、SQLite 数据层（含同步触发器）、同步协议、营养/解析、识图、LangGraph Agent
├── web/                  前端（React + TypeScript + Vite + Tailwind），电脑浏览器和 Android App 共用
│   ├── src/              界面与本地数据层（IndexedDB）、同步引擎
│   ├── dist/             构建产物，由 FastAPI 托管（已入库，电脑端无需 Node）
│   └── android/          Capacitor 6 Android 工程
├── shared/               前后端共用的业务规则（rules.json）与跨语言契约测试数据
├── tests/                pytest：同步协议、照片定时、契约、既有接口
├── docs/mobile-v2.md     2.0 架构决定与状态
├── scripts/              佳明登录、Cloudflare 隧道
├── .github/workflows/     GitHub Actions：构建 APK 并发布到 Releases
├── build-apk.bat         Windows 本地构建 APK（备用）
├── start.bat             Windows 一键启动
├── run.py                服务入口
└── requirements.txt      Python 依赖
```

## 开发

```bash
pip install -r requirements.txt -r requirements-dev.txt
python -m pytest tests          # 后端
cd web && npm install
npm run dev                     # 前端开发服务器，/api 代理到 127.0.0.1:8000
npm test                        # 前端单元测试（含与 Python 共用的契约用例）
npm run build                   # 构建到 web/dist
```

改热量规则（餐次时段、缺口分档、步数折算等）只改 `shared/rules.json` 一处，Python 和 TypeScript 都从这里读；改完跑 `python -m tests.contract --write` 重新生成契约数据，两边测试都会对照它。

## 参与贡献

1. Fork 本仓库。
2. 新建分支：`git checkout -b feature/xxx`。
3. 修改代码并补充测试。
4. 本地跑通全部测试。
5. 提交 PR 时说明：(a) 动机，(b) 影响范围。

## 许可证

MIT —— 详见 [LICENSE](LICENSE) 文件。

## 联系

在 https://github.com/shunzhe1121/Simple-Fitness-Dashboard/issues 提 Issue。
