// The assistant, on the phone. A port of app/agent (graph.py + tools.py): the model reads and writes
// the phone's own copy of the data through tools, so it works without the PC; the changes reach
// the PC with the next sync. On the PC page the server's assistant is used instead.

import { AiError, chatCompletion, llmReady, getAiSettings, replyText, type ToolCall } from './ai'
import { todayStr, weekday } from './dates'
import { kvGet, kvSet, remove, save } from './db'
import { parseFreeText } from './freetext'
import { calcPlan, normalizeActivity, normalizeGoal, normalizeGender, ACTIVITY_LEVELS, GOAL_TYPES } from './nutrition'
import { KIND_LABEL, dayData, describe, findByShortId, getGoals, getProfile, latestWeight, listRecords, rangeStats, resolveDate, type AnyRow } from './records'
import { go } from './router'
import type { BodyRow, DietRow, GoalsRow, ProfileRow, RecordKind, WorkoutRow } from './types'

export interface ChatMsg {
  role: 'user' | 'assistant'
  content: string
}
export interface PendingDelete {
  id: string
  summary: string
  kind: RecordKind
  uids: string[]
}
export interface ChatResult {
  reply: string
  pending: PendingDelete[]
  dataChanged: boolean
}

const HISTORY = 'agent_history'
const PENDING = 'agent_pending'
const MAX_STEPS = 8

export const loadHistory = () => kvGet<ChatMsg[]>(HISTORY, [])
export const loadPending = () => kvGet<PendingDelete[]>(PENDING, [])
export async function clearHistory() {
  await kvSet(HISTORY, [])
}

// ---------------------------------------------------------------- tools

type Args = Record<string, unknown>
const KINDS = ['diet', 'workout', 'body']
const ok = (message: string, extra: Args = {}) => JSON.stringify({ ok: true, message, ...extra })
const fail = (error: string) => JSON.stringify({ ok: false, error })
const s = (v: unknown) => (v == null || v === '' ? null : String(v))
const f = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
const kindOf = (v: unknown): RecordKind | null => (KINDS.includes(String(v)) ? (String(v) as RecordKind) : null)
const day = (v: unknown) => resolveDate(s(v)) ?? todayStr()

const opt = (type: string, description: string, extra: Args = {}) => ({ type, description, ...extra })
const DATE = opt('string', '日期，支持 今天/昨天/YYYY-MM-DD，留空按今天')

const TOOLS = [
  {
    name: 'record_diet',
    description: '记录饮食。适用于用户口语描述吃了什么，例如「中午两个鸡蛋一碗粥」。用户没给营养数据时，按常见食物成分、按实际分量估算热量和三大宏量。一次可以传多条。粘贴的大段文本改用 parse_pasted_text。',
    parameters: {
      type: 'object',
      properties: {
        records: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              food_name: opt('string', '食物名称'),
              amount: opt('string', '分量，保留单位，例如 150g、一碗'),
              calories: opt('number', '该分量的总热量，千卡'),
              protein: opt('number', '蛋白质克数'),
              fat: opt('number', '脂肪克数'),
              carbs: opt('number', '碳水克数'),
              meal_type: opt('string', '餐次，取 早餐/午餐/晚餐/加餐 之一'),
              date: DATE,
            },
            required: ['food_name'],
          },
        },
      },
      required: ['records'],
    },
  },
  {
    name: 'record_workout',
    description: '记录一次训练，如「今天练胸 40 分钟消耗 300 卡」。用户没说消耗就不填 calories，不要编。',
    parameters: { type: 'object', properties: { category: opt('string', '部位或类型，如 胸、背、腿、有氧'), duration_min: opt('number', '时长，分钟'), calories: opt('number', '消耗千卡'), date: DATE, note: opt('string', '备注') }, required: ['category'] },
  },
  {
    name: 'record_body',
    description: '记录身体数据，如「我今天体重 73kg」。体重、体脂、腰围至少给一个。',
    parameters: { type: 'object', properties: { weight: opt('number', '体重 kg'), body_fat: opt('number', '体脂率百分数'), waist: opt('number', '腰围 cm'), date: DATE } },
  },
  {
    name: 'parse_pasted_text',
    description: '解析用户粘贴的一段饮食文本并入库（豆包识图输出、自己整理的菜单等）。带 ### 的模板按规则读、不花 token，其余才交给模型。把原文整段传进来，不要自己拆。',
    parameters: { type: 'object', properties: { text: opt('string', '原文'), date: DATE }, required: ['text'] },
  },
  {
    name: 'query_records',
    description: '查询记录明细，回答「我昨天吃了什么」「上周练了几次」。每条前面方括号里是它的 id，修改和删除时用。',
    parameters: { type: 'object', properties: { record_type: opt('string', 'diet / workout / body', { enum: KINDS }), date: opt('string', '查单日'), date_from: opt('string', '区间起始'), date_to: opt('string', '区间结束'), limit: opt('integer', '最多条数，默认 30') }, required: ['record_type'] },
  },
  { name: 'daily_summary', description: '某一天的汇总：摄入、训练、体重、目标、热量缺口和还能吃多少。', parameters: { type: 'object', properties: { date: DATE } } },
  {
    name: 'range_stats',
    description: '一段时间的统计：均值、训练天数、体重变化、与目标的差距。回答「这周怎么样」时用。',
    parameters: { type: 'object', properties: { days: opt('integer', '最近几天，例如 7'), date_from: opt('string', '起始日期'), date_to: opt('string', '结束日期') } },
  },
  {
    name: 'modify_record',
    description: '修改一条已有记录。id 不确定时先用 query_records 查。',
    parameters: { type: 'object', properties: { record_type: opt('string', 'diet / workout / body', { enum: KINDS }), record_id: opt('string', '记录 id（方括号里那串）'), fields: opt('object', '要改的字段和新值，例如 {"calories": 600}') }, required: ['record_type', 'record_id', 'fields'] },
  },
  {
    name: 'request_delete',
    description: '请求删除记录。不会真删：列出候选条目，在界面上生成确认卡片，用户点确认才删。调用后告诉用户准备删哪几条即可，不要反复调用。',
    parameters: { type: 'object', properties: { record_type: opt('string', 'diet / workout / body', { enum: KINDS }), record_ids: opt('array', '记录 id 列表', { items: { type: 'string' } }), date: opt('string', '按日期筛选'), keyword: opt('string', '按食物名或训练部位筛选') }, required: ['record_type'] },
  },
  { name: 'get_profile_and_goals', description: '读取个人资料和当前目标。', parameters: { type: 'object', properties: {} } },
  {
    name: 'save_profile',
    description: '保存个人资料。',
    parameters: { type: 'object', properties: { height: opt('number', '身高 cm'), birth_year: opt('integer', '出生年份'), age: opt('integer', '年龄，会换算成出生年份'), gender: opt('string', '男 或 女'), activity_level: opt('string', '久坐/轻度/中度/高强度/极高'), goal_type: opt('string', '减脂/维持/增肌') } },
  },
  {
    name: 'compute_goals',
    description: '按身体数据推算 BMR、TDEE 和每日摄入目标并保存。没传的参数从资料和最近体重补齐；缺什么会告诉你，去问用户，别假设。',
    parameters: { type: 'object', properties: { weight: opt('number', 'kg'), height: opt('number', 'cm'), age: opt('integer', '年龄'), gender: opt('string', '男/女'), activity_level: opt('string', '活动水平'), goal_type: opt('string', '减脂/维持/增肌'), target_weight: opt('number', '目标体重 kg'), workout_days_per_week: opt('integer', '每周训练天数') } },
  },
  {
    name: 'navigate_ui',
    description: '切换 App 页面。用户说「打开/去/看 某页面」时调用。today=今日，log=记录，trends=趋势与统计，me=我的（目标、设置）。',
    parameters: { type: 'object', properties: { view: opt('string', '页面', { enum: ['today', 'log', 'trends', 'me'] }) }, required: ['view'] },
  },
].map((t) => ({ type: 'function', function: t }))

const MUTATING = new Set(['record_diet', 'record_workout', 'record_body', 'parse_pasted_text', 'modify_record', 'save_profile', 'compute_goals'])

async function profileView() {
  const p = await getProfile()
  const age = p.birth_year ? new Date().getFullYear() - p.birth_year : null
  return { 身高: p.height ?? null, 年龄: age, 性别: p.gender ?? null, 活动水平: p.activity_level ? (ACTIVITY_LEVELS[p.activity_level]?.label ?? p.activity_level) : null, 目标类型: p.goal_type ? (GOAL_TYPES[p.goal_type]?.label ?? p.goal_type) : null, 最近体重: await latestWeight() }
}

function missingOf(p: Record<string, unknown>) {
  return (['身高', '年龄', '性别', '最近体重'] as const).filter((k) => !p[k]).map((k) => (k === '最近体重' ? '体重' : k))
}

async function runTool(name: string, a: Args, pending: PendingDelete[]): Promise<string> {
  switch (name) {
    case 'record_diet': {
      const items = Array.isArray(a.records) ? (a.records as Args[]) : []
      if (!items.length) return fail('records 为空')
      const saved: DietRow[] = []
      for (const r of items) {
        if (!s(r.food_name)) continue
        saved.push(await save<DietRow>('diet', { date: day(r.date), food_name: String(r.food_name), amount: s(r.amount), calories: f(r.calories), protein: f(r.protein), fat: f(r.fat), carbs: f(r.carbs), meal_type: s(r.meal_type), source: 'estimate' } as DietRow))
      }
      const total = saved.reduce((x, r) => x + (r.calories ?? 0), 0)
      return ok(`已记录 ${saved.length} 条饮食，合计约 ${total.toFixed(0)} 千卡`, { records: saved.map((r) => describe('diet', r)) })
    }
    case 'record_workout': {
      if (!s(a.category)) return fail('缺少训练部位')
      const r = await save<WorkoutRow>('workout', { date: day(a.date), category: String(a.category), duration_min: f(a.duration_min), calories: f(a.calories), note: s(a.note), source: 'manual' } as WorkoutRow)
      return ok('已记录训练：' + describe('workout', r))
    }
    case 'record_body': {
      const fields = { weight: f(a.weight), body_fat: f(a.body_fat), waist: f(a.waist) }
      if (Object.values(fields).every((v) => v == null)) return fail('体重、体脂、腰围至少要给一个')
      const r = await save<BodyRow>('body', { date: day(a.date), ...fields, source: 'manual' } as BodyRow)
      return ok('已记录身体数据：' + describe('body', r))
    }
    case 'parse_pasted_text': {
      const date = day(a.date)
      const res = await parseFreeText(String(a.text ?? ''), date)
      const lines: string[] = []
      for (const d of res.diet) lines.push(describe('diet', await save<DietRow>('diet', { ...d, date, source: d.source ?? 'llm' } as DietRow)))
      for (const w of res.workout) lines.push(describe('workout', await save<WorkoutRow>('workout', { ...w, date } as WorkoutRow)))
      for (const b of res.body) lines.push(describe('body', await save<BodyRow>('body', { ...b, date } as BodyRow)))
      if (!lines.length) return fail('没能从这段文本里解析出记录')
      const total = res.diet.reduce((x, r) => x + (r.calories ?? 0), 0)
      return ok(`已入库 ${lines.length} 条，饮食合计约 ${total.toFixed(0)} 千卡`, { records: lines, tier: res.tier })
    }
    case 'query_records': {
      const kind = kindOf(a.record_type)
      if (!kind) return fail('record_type 只能是 diet / workout / body')
      const rows = await listRecords(kind, { date: a.date ? resolveDate(s(a.date)) : null, from: a.date_from ? resolveDate(s(a.date_from)) : null, to: a.date_to ? resolveDate(s(a.date_to)) : null, limit: f(a.limit) ?? 30 })
      return ok(rows.length ? `查到 ${rows.length} 条记录` : '这个范围内没有记录', { records: rows.map((r) => describe(kind, r)) })
    }
    case 'daily_summary': {
      const d = await dayData(day(a.date))
      const sm = d.summary
      return ok('单日汇总', {
        summary: {
          date: d.date,
          摄入千卡: Math.round(sm.diet_total.calories),
          蛋白质: Math.round(sm.diet_total.protein),
          脂肪: Math.round(sm.diet_total.fat),
          碳水: Math.round(sm.diet_total.carbs),
          饮食条数: d.diet.length,
          训练分钟: sm.workout_total.duration_min,
          训练消耗千卡: sm.workout_total.calories,
          训练条数: d.workout.length,
          体重: sm.body?.weight ?? null,
          可吃目标千卡: sm.target_calories,
          还能吃: sm.remaining,
          热量缺口: sm.deficit,
          缺口档位: sm.deficit_band?.label ?? null,
          目标蛋白质: d.goals.protein_g ?? null,
        },
      })
    }
    case 'range_stats': {
      const to = a.date_to ? (resolveDate(s(a.date_to)) ?? todayStr()) : todayStr()
      const days = f(a.days)
      const from = days ? addDaysSafe(to, -(days - 1)) : a.date_from ? (resolveDate(s(a.date_from)) ?? addDaysSafe(to, -6)) : addDaysSafe(to, -6)
      return ok(`${from} 到 ${to} 的统计`, await rangeStats(from, to))
    }
    case 'modify_record': {
      const kind = kindOf(a.record_type)
      if (!kind) return fail('record_type 只能是 diet / workout / body')
      const row = await findByShortId(kind, String(a.record_id ?? ''))
      if (!row) return fail('没找到这条记录，先用 query_records 查 id')
      const fields = (a.fields && typeof a.fields === 'object' ? a.fields : {}) as Args
      const allowed = kind === 'diet' ? ['food_name', 'amount', 'calories', 'protein', 'fat', 'carbs', 'meal_type', 'date', 'note'] : kind === 'workout' ? ['category', 'duration_min', 'calories', 'date', 'note'] : ['weight', 'body_fat', 'waist', 'date', 'note']
      const patch: Args = {}
      for (const [k, v] of Object.entries(fields)) {
        if (!allowed.includes(k)) continue
        patch[k] = k === 'date' ? day(v) : ['food_name', 'amount', 'meal_type', 'category', 'note'].includes(k) ? s(v) : f(v)
      }
      if (!Object.keys(patch).length) return fail('没有可修改的字段')
      const updated = await save<AnyRow>(kind, { ...row, ...patch })
      return ok('已更新：' + describe(kind, updated))
    }
    case 'request_delete': {
      const kind = kindOf(a.record_type)
      if (!kind) return fail('record_type 只能是 diet / workout / body')
      let rows: AnyRow[] = []
      if (Array.isArray(a.record_ids) && a.record_ids.length) {
        for (const id of a.record_ids) {
          const r = await findByShortId(kind, String(id))
          if (r) rows.push(r)
        }
      } else {
        rows = await listRecords(kind, { date: day(a.date), limit: 100 })
        const kw = s(a.keyword)
        if (kw) rows = rows.filter((r) => String(kind === 'diet' ? (r as DietRow).food_name : kind === 'workout' ? (r as WorkoutRow).category : '').includes(kw))
      }
      if (!rows.length) return fail('没找到符合条件的记录，确认一下日期或关键词')
      const summary = `准备删除 ${rows.length} 条${KIND_LABEL[kind]}记录：` + rows.map((r) => describe(kind, r).replace(/^\[\w+\] /, '')).join('；')
      pending.push({ id: crypto.randomUUID?.() ?? String(Date.now()), summary, kind, uids: rows.map((r) => r.uid) })
      return ok(`准备删除 ${rows.length} 条${KIND_LABEL[kind]}记录，已生成确认卡片，等用户点确认才会删`, { records: rows.map((r) => describe(kind, r)) })
    }
    case 'get_profile_and_goals': {
      const profile = await profileView()
      const missing = missingOf(profile)
      return ok('当前资料与目标', { profile, goals: await getGoals(), missing: missing.length ? missing : null })
    }
    case 'save_profile': {
      const patch: Partial<ProfileRow> = {}
      if (f(a.height)) patch.height = f(a.height)
      if (f(a.birth_year)) patch.birth_year = f(a.birth_year)
      else if (f(a.age)) patch.birth_year = new Date().getFullYear() - Math.trunc(f(a.age) as number)
      if (s(a.gender)) patch.gender = normalizeGender(s(a.gender))
      if (s(a.activity_level)) patch.activity_level = normalizeActivity(s(a.activity_level))
      if (s(a.goal_type)) patch.goal_type = normalizeGoal(s(a.goal_type))
      if (!Object.keys(patch).length) return fail('没有需要保存的资料字段')
      const current = await getProfile()
      await save<ProfileRow>('settings', { ...current, ...patch, uid: 'profile' } as ProfileRow)
      return ok('个人资料已更新', { profile: await profileView() })
    }
    case 'compute_goals': {
      const p = await getProfile()
      const weight = f(a.weight) ?? (await latestWeight())
      const height = f(a.height) ?? p.height ?? null
      const age = f(a.age) ?? (p.birth_year ? new Date().getFullYear() - p.birth_year : null)
      const gender = s(a.gender) ?? p.gender ?? null
      const missing = [!weight && '体重', !height && '身高', !age && '年龄', !gender && '性别'].filter(Boolean)
      if (missing.length) return fail('缺少这些信息，先问用户：' + missing.join('、'))
      const plan = calcPlan({ weight: weight!, height: height!, age: age!, gender, activity_level: s(a.activity_level) ?? p.activity_level, goal_type: s(a.goal_type) ?? p.goal_type })
      await save<ProfileRow>('settings', { ...p, uid: 'profile', height, gender: plan.gender, activity_level: plan.activity_level, goal_type: plan.goal_type, birth_year: p.birth_year ?? new Date().getFullYear() - Math.trunc(age!) } as ProfileRow)
      const goals = await getGoals()
      await save<GoalsRow>('settings', {
        ...goals,
        uid: 'goals',
        bmr: plan.bmr,
        tdee: plan.tdee,
        daily_calories: plan.daily_calories,
        protein_g: plan.protein_g,
        fat_g: plan.fat_g,
        carbs_g: plan.carbs_g,
        target_weight: f(a.target_weight) ?? goals.target_weight ?? null,
        workout_days_per_week: f(a.workout_days_per_week) ?? goals.workout_days_per_week ?? null,
      } as GoalsRow)
      return ok(plan.explain, { plan })
    }
    case 'navigate_ui': {
      const view = String(a.view ?? '')
      if (!['today', 'log', 'trends', 'me'].includes(view)) return fail('未知页面')
      go(view as 'today')
      return ok('已切换页面')
    }
  }
  return fail(`没有 ${name} 这个工具`)
}

function addDaysSafe(d: string, n: number) {
  const x = new Date(`${d}T00:00:00`)
  x.setDate(x.getDate() + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

// ---------------------------------------------------------------- loop

async function systemPrompt(): Promise<string> {
  const today = todayStr()
  const profile = await profileView()
  const goals = await getGoals()
  const profileText = Object.entries(profile).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ') || '尚未填写'
  const goalsText =
    [
      ['每日热量', goals.daily_calories],
      ['蛋白质', goals.protein_g],
      ['脂肪', goals.fat_g],
      ['碳水', goals.carbs_g],
      ['目标体重', goals.target_weight],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ') || '尚未设定'
  const missing = missingOf(profile)
  return `你是「健身记录」App 里的助手。你能直接读写这台手机上的记录、修改条目、切换页面。

今天是 ${today}（${weekday(today)}）。
用户资料：${profileText}
当前目标：${goalsText}
档案状态：${missing.length ? '缺 ' + missing.join('、') : '完整'}

铁律：回复里凡是说「已记录 / 已保存 / 已修改 / 已计算」等，都必须真的调过对应工具；没调工具就不要写这类确认句。

工作准则：
1. 档案缺项、而用户没在说具体的记录或查询时，引导补齐身高、体重、年龄、性别、活动水平、目标。身高等用 save_profile，体重用 record_body。档案补齐的那一轮紧接着调 compute_goals，把算出的目标写进回复。档案完整就不要再追问。
2. 粘贴来的一段饮食文本（豆包识图输出、菜单）一律调 parse_pasted_text 并整段传入。口语描述吃了什么调 record_diet，营养按实际分量估算。训练调 record_workout，体重体脂调 record_body。每条新指令都要重新调工具。
3. 日期：用户不说就是今天，date 留空；「昨天」「3-15」原样传。
4. 删除一律调 request_delete，它会生成确认卡片；调完告诉用户准备删哪几条、等他点确认。
5. 用户说打开/去/看某页面时调 navigate_ui。
6. 分析前先用 daily_summary / range_stats 拿真实数据，再下结论。
7. 简体中文，简洁直接。记录成功一句话确认关键数字。不确定就问。`
}

const ACTION_CLAIM = /已(记录|保存|设置|修改|删除|计算|入库|写入|添加|更新)|已(经)?(帮您|为您|给你)?(记|存|写|算|改|加)/

interface Msg {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

/** One turn with the assistant. History and pending deletions are kept on this device. */
export async function chat(message: string): Promise<ChatResult> {
  const text = message.trim()
  if (!text) throw new AiError('消息内容为空')
  const { values } = await getAiSettings()
  if (!llmReady(values)) throw new AiError('还没配置 AI 模型：在「我的 → AI 与手表设置」里填 API Key、接口地址和模型')

  const history = (await loadHistory()).slice(-20)
  const msgs: Msg[] = [{ role: 'system', content: await systemPrompt() }, ...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }]
  const pending: PendingDelete[] = []
  let dataChanged = false
  let reply = ''
  let nudged = false

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await chatCompletion('llm', { temperature: 0.3, messages: msgs, tools: TOOLS, tool_choice: 'auto' })
    const m = res.choices?.[0]?.message
    const calls = m?.tool_calls ?? []
    const content = replyText(m?.content)
    if (!calls.length) {
      reply = content.trim()
      // The model said it did something but called nothing: ask once more, as the server does
      if (!nudged && !dataChanged && ACTION_CLAIM.test(reply)) {
        nudged = true
        msgs.push({ role: 'assistant', content: reply }, { role: 'user', content: '[系统检测] 你刚才声称已经执行了操作，但没有调用任何工具，数据并没有写入。请立即调用对应工具完成写入，不要只给文字确认。' })
        continue
      }
      break
    }
    msgs.push({ role: 'assistant', content: content || null, tool_calls: calls })
    for (const call of calls) {
      let args: Args = {}
      try {
        args = JSON.parse(call.function.arguments || '{}')
      } catch {
        /* the tool reports the missing fields */
      }
      let out: string
      try {
        out = await runTool(call.function.name, args, pending)
        if (MUTATING.has(call.function.name) && JSON.parse(out).ok) dataChanged = true
      } catch (e) {
        out = fail((e as Error).message)
      }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: out })
    }
  }

  reply ||= pending.length ? '请在下面的卡片里确认。' : '（这一轮没有文字回复）'
  await kvSet(HISTORY, [...(await loadHistory()), { role: 'user', content: text }, { role: 'assistant', content: reply }].slice(-60))
  if (pending.length) await kvSet(PENDING, [...pending, ...(await loadPending())])
  return { reply, pending, dataChanged }
}

/** Confirm or cancel a deletion the assistant proposed. */
export async function resolvePending(id: string, confirm: boolean): Promise<void> {
  const all = await loadPending()
  const p = all.find((x) => x.id === id)
  if (p && confirm) for (const uid of p.uids) await remove(p.kind, uid)
  await kvSet(PENDING, all.filter((x) => x.id !== id))
}
