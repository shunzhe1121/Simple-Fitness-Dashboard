// The AI features that run on the phone: free text, goals, the assistant and the report.
import 'fake-indexeddb/auto'
import type { BodyRow, DietRow, ProfileRow } from './types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const replies: unknown[] = []
const sent: Record<string, unknown>[] = []
vi.mock('./ai', async (orig) => {
  const real = await orig<typeof import('./ai')>()
  return {
    ...real,
    getAiSettings: async () => ({ values: { LLM_API_KEY: 'k', LLM_BASE_URL: 'https://x/v1', LLM_MODEL: 'm', VISION_API_KEY: '', VISION_BASE_URL: '', VISION_MODEL: '' }, updated_at: '', dirty: false }),
    chatCompletion: async (_kind: string, body: Record<string, unknown>) => {
      sent.push(JSON.parse(JSON.stringify(body)))
      const next = replies.shift()
      if (!next) throw new Error('no reply queued')
      return next
    },
  }
})
vi.mock('./router', () => ({ go: vi.fn() }))

const { db, save } = await import('./db')
const { chat, loadPending, resolvePending, loadHistory } = await import('./agent')
const { parseFreeText, recordsFromJson } = await import('./freetext')
const { calcPlan } = await import('./nutrition')
const { generateReport, mdToHtml } = await import('./report')
const { todayStr } = await import('./dates')

const say = (content: string) => ({ choices: [{ message: { content } }] })
const call = (name: string, args: unknown, id = name) => ({ choices: [{ message: { content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] })

beforeEach(async () => {
  replies.length = 0
  sent.length = 0
  await Promise.all(db.tables.map((t) => t.clear()))
})

describe('goals on the device', () => {
  it('matches app/nutrition.calc_plan', () => {
    const p = calcPlan({ weight: 75, height: 178, age: 30, gender: '男', activity_level: 'moderate', goal_type: 'cut' })
    expect(p).toMatchObject({ bmr: 1717.5, tdee: 2662.1, daily_calories: 2129.7, protein_g: 150, fat_g: 60, carbs_g: 247.4, gender: 'male' })
    const q = calcPlan({ weight: 60, height: 165, age: 28, gender: 'female', activity_level: 'light', goal_type: 'bulk' })
    expect(q).toMatchObject({ bmr: 1330.2, tdee: 1829.1, daily_calories: 2012, protein_g: 108, fat_g: 54, carbs_g: 273.5 })
  })
})

describe('free text', () => {
  it('reads a template by rules without calling the model', async () => {
    const r = await parseFreeText('###\n食物: 米饭\n分量: 150g\n卡路里: 174\n###', '2026-12-08')
    expect(r.tier).toBe('local')
    expect(r.diet[0]).toMatchObject({ food_name: '米饭', calories: 174, date: '2026-12-08' })
    expect(sent).toHaveLength(0)
  })

  it('sends other text to the model once and drops total rows', async () => {
    replies.push(say('```json\n{"diet":[{"food_name":"牛肉面","amount":"一碗","calories":"约550"},{"food_name":"合计","calories":550}]}\n```'))
    const r = await parseFreeText('中午一碗牛肉面', '2026-12-08')
    expect(r.diet).toEqual([expect.objectContaining({ food_name: '牛肉面', calories: 550, source: 'llm' })])
    await parseFreeText('中午一碗牛肉面', '2026-12-08')
    expect(sent).toHaveLength(1)
    expect(recordsFromJson('不是 JSON', '2026-12-08')).toBeNull()
  })
})

describe('assistant on the phone', () => {
  it('records through a tool, then answers', async () => {
    replies.push(call('record_diet', { records: [{ food_name: '鸡蛋', amount: '2个', calories: 140, protein: 12 }] }), say('记下了：鸡蛋 140 kcal'))
    const r = await chat('早上两个鸡蛋')
    expect(r.reply).toBe('记下了：鸡蛋 140 kcal')
    expect(r.dataChanged).toBe(true)
    const rows = await db.diet.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ food_name: '鸡蛋', calories: 140, date: todayStr(), dirty: 1 })
    // the tool result went back to the model
    expect((sent[1].messages as { role: string }[]).some((m) => m.role === 'tool')).toBe(true)
    expect(await loadHistory()).toHaveLength(2)
  })

  it('asks again when the model claims a write it did not make', async () => {
    replies.push(say('已记录训练'), call('record_workout', { category: '胸', duration_min: 40 }), say('已记录：胸 40 分钟'))
    const r = await chat('练胸 40 分钟')
    expect(r.reply).toBe('已记录：胸 40 分钟')
    expect(await db.workout.count()).toBe(1)
  })

  it('deletes only after the card is confirmed', async () => {
    await save<DietRow>('diet', { date: todayStr(), food_name: '可乐', calories: 140 })
    replies.push(call('request_delete', { record_type: 'diet', keyword: '可乐' }), say('准备删除可乐，请确认'))
    const r = await chat('把今天的可乐删了')
    expect(r.pending).toHaveLength(1)
    expect((await db.diet.toArray()).filter((x) => !x.deleted_at)).toHaveLength(1)
    await resolvePending(r.pending[0].id, true)
    expect((await db.diet.toArray()).filter((x) => !x.deleted_at)).toHaveLength(0)
    expect(await loadPending()).toHaveLength(0)
  })

  it('computes goals from the profile and the latest weigh-in', async () => {
    await save<ProfileRow>('settings', { uid: 'profile', height: 178, birth_year: new Date().getFullYear() - 30, gender: 'male', activity_level: 'moderate', goal_type: 'cut' })
    await save<BodyRow>('body', { date: todayStr(), weight: 75 })
    replies.push(call('compute_goals', {}), say('每日 2130 千卡'))
    await chat('帮我算目标')
    expect(await db.settings.get('goals')).toMatchObject({ tdee: 2662.1, daily_calories: 2129.7, protein_g: 150 })
  })
})

describe('daily report on the phone', () => {
  it('writes the day into the prompt and keeps the report locally', async () => {
    await save<DietRow>('diet', { date: '2026-12-08', food_name: '燕麦', calories: 300 })
    replies.push(say('## 总览\n- 不错\n\n## 明日建议\n- **多喝水**'))
    const r = await generateReport('2026-12-08')
    const prompt = (sent[0].messages as { content: string }[])[0].content
    expect(prompt).toContain('燕麦')
    expect(prompt).not.toContain('{daily_json}')
    expect(r.content).toContain('总览')
    expect(mdToHtml(r.content)).toContain('<h2>总览</h2>')
    expect(mdToHtml('<script>x</script>')).not.toContain('<script>')
  })
})
