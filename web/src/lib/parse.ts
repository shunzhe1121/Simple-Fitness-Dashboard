// Reads the recognition model's ### blocks into foods, on the device, without the PC.
// Mirrors the diet part of app/parser.py (which still reads pasted text on the server); both are
// checked against shared/contract/parse.json, so change them together and regenerate the fixture.

export interface ParsedFood {
  meal_type: string | null
  food_name: string
  amount: string | null
  calories: number | null
  protein: number | null
  fat: number | null
  carbs: number | null
}

const ALIASES: Record<string, string> = {
  类型: '_type', 分类: '_type', type: '_type',
  日期: 'date', date: 'date',
  备注: 'note', 说明: 'note', note: 'note',
  餐次: 'meal_type', 餐: 'meal_type', meal: 'meal_type',
  食物: 'food_name', 食品: 'food_name', 名称: 'food_name', 菜名: 'food_name', food: 'food_name', name: 'food_name',
  分量: 'amount', 份量: 'amount', 数量: 'amount', 克数: 'amount', amount: 'amount', portion: 'amount',
  卡路里: 'calories', 热量: 'calories', 能量: 'calories', 千卡: 'calories', calories: 'calories', kcal: 'calories',
  蛋白质: 'protein', 蛋白: 'protein', protein: 'protein',
  脂肪: 'fat', fat: 'fat',
  碳水: 'carbs', 碳水化合物: 'carbs', carbs: 'carbs', carbohydrate: 'carbs',
  部位: 'category', 训练部位: 'category', category: 'category',
  项目: '_exercise', 动作: '_exercise', 运动: '_exercise', exercise: '_exercise',
  时长: 'duration_min', 时间: 'duration_min', 分钟: 'duration_min', duration: 'duration_min',
  体重: 'weight', weight: 'weight', 体脂: 'body_fat', 体脂率: 'body_fat', body_fat: 'body_fat', 腰围: 'waist', waist: 'waist',
}

const MEAL_ALIASES: Record<string, string> = {
  早餐: '早餐', 早: '早餐', 早饭: '早餐', breakfast: '早餐',
  午餐: '午餐', 中餐: '午餐', 午: '午餐', 午饭: '午餐', lunch: '午餐',
  晚餐: '晚餐', 晚: '晚餐', 晚饭: '晚餐', dinner: '晚餐',
  加餐: '加餐', 零食: '加餐', 夜宵: '加餐', snack: '加餐',
}

const EMPTY = new Set(['', '-', '--', '无', '未知', '不详', '不确定', 'n/a', 'na', 'null', 'none', '待补充'])

const KEY_VALUE = /^\s*([^:：]{1,20})[:：]\s*(.*)$/
const SUMMARY_WHOLE = /^(合计|共计|总计|汇总|小结|小计|全天|一天|一日|总量|总和|total)$/i
const SUMMARY_TAIL = /(合计|共计|总计|汇总|小结|小计)$/i
const SUMMARY_HEAD = /^(合计|共计|总计|汇总|小结|小计)/i
const AMOUNT_HINT = /\d+\s*(g|kg|ml|克|千克|毫升|个|只|片|块|碗|杯|根|颗|勺)/

/** "Total" rows would double the day's calories; real food names may still contain 合计. */
function isSummary(name: string): boolean {
  const text = name.trim()
  if (SUMMARY_WHOLE.test(text)) return true
  if (SUMMARY_HEAD.test(text) && [...text].length <= 10) return true
  if (!SUMMARY_TAIL.test(text)) return false
  const head = text.replace(SUMMARY_TAIL, '')
  return head.length > 0 && [...head].length <= 8 && !AMOUNT_HINT.test(text)
}

function toNumber(value: string | undefined): number | null {
  if (value == null) return null
  const m = value.trim().replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

function stripChars(s: string, chars: string): string {
  let a = 0
  let b = s.length
  while (a < b && chars.includes(s[a])) a++
  while (b > a && chars.includes(s[b - 1])) b--
  return s.slice(a, b)
}

function clean(text: string): string {
  return (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/^```[a-zA-Z]*\s*|\s*```$/gm, '')
    .trim()
}

function blocks(text: string): string[] {
  const parts = (text.includes('###') ? text.split(/#{3,}/) : text.split(/\n\s*\n/)).map((b) => b.trim()).filter(Boolean)
  return parts.length ? parts : text.trim() ? [text.trim()] : []
}

function fieldsOf(block: string): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const line of block.split('\n')) {
    const m = line.match(KEY_VALUE)
    if (!m) continue
    const rawKey = stripChars(m[1].trim(), '-*·•').trim()
    const rawValue = m[2].trim()
    const key = ALIASES[rawKey] ?? ALIASES[rawKey.toLowerCase()]
    if (!key || EMPTY.has(rawValue.toLowerCase())) continue
    fields[key] = rawValue
  }
  return fields
}

function isDiet(f: Record<string, string>): boolean {
  const declared = (f._type ?? '').trim()
  if (declared) {
    if (['饮食', '食物', '餐', 'diet', 'food'].some((w) => declared.includes(w))) return true
    if (['训练', '运动', '健身', 'workout', '身体', '体重', '体测', 'body'].some((w) => declared.includes(w))) return false
  }
  return Boolean(f.food_name)
}

/** Foods in the model's reply, in order. Blocks that are not food, or are "total" rows, are left out. */
export function parseFoods(text: string): ParsedFood[] {
  const out: ParsedFood[] = []
  for (const block of blocks(clean(text))) {
    const f = fieldsOf(block)
    if (!isDiet(f) || !f.food_name || isSummary(f.food_name)) continue
    const meal = (f.meal_type ?? '').trim()
    out.push({
      meal_type: MEAL_ALIASES[meal] ?? MEAL_ALIASES[meal.toLowerCase()] ?? (meal || null),
      food_name: f.food_name,
      amount: f.amount ?? null,
      calories: toNumber(f.calories),
      protein: toNumber(f.protein),
      fat: toNumber(f.fat),
      carbs: toNumber(f.carbs),
    })
  }
  return out
}
