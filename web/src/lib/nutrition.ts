// BMR, TDEE and the daily targets, on the device. Port of app/nutrition.py (Mifflin-St Jeor),
// so 「按资料重算目标」 and the assistant's compute_goals work without the PC.

import { round1 } from './summary'

export const ACTIVITY_LEVELS: Record<string, { factor: number; label: string }> = {
  sedentary: { factor: 1.2, label: '久坐（几乎不运动）' },
  light: { factor: 1.375, label: '轻度活动（每周 1-3 次）' },
  moderate: { factor: 1.55, label: '中度活动（每周 3-5 次）' },
  active: { factor: 1.725, label: '高强度（每周 6-7 次）' },
  very_active: { factor: 1.9, label: '极高强度（体力工作或双练）' },
}

export const GOAL_TYPES: Record<string, { label: string; calorie_ratio: number; protein_per_kg: number; fat_per_kg: number }> = {
  cut: { label: '减脂', calorie_ratio: 0.8, protein_per_kg: 2.0, fat_per_kg: 0.8 },
  maintain: { label: '维持', calorie_ratio: 1.0, protein_per_kg: 1.6, fat_per_kg: 0.9 },
  bulk: { label: '增肌', calorie_ratio: 1.1, protein_per_kg: 1.8, fat_per_kg: 0.9 },
}

const ACTIVITY_ALIASES: Record<string, string> = {
  久坐: 'sedentary', 不运动: 'sedentary', 轻度: 'light', 偶尔运动: 'light', 中度: 'moderate', 经常运动: 'moderate',
  高强度: 'active', 高度: 'active', 极高: 'very_active', 运动员: 'very_active',
}
const GOAL_ALIASES: Record<string, string> = {
  减脂: 'cut', 减肥: 'cut', 减重: 'cut', 维持: 'maintain', 保持: 'maintain', 增肌: 'bulk', 增重: 'bulk', 增肌增重: 'bulk',
}

export const OPTIONS = {
  activity_levels: Object.entries(ACTIVITY_LEVELS).map(([value, v]) => ({ value, label: v.label })),
  goal_types: Object.entries(GOAL_TYPES).map(([value, v]) => ({ value, label: v.label })),
}

export function normalizeActivity(v?: string | null): string {
  const t = String(v ?? '').trim()
  if (!t) return 'moderate'
  return t in ACTIVITY_LEVELS ? t : (ACTIVITY_ALIASES[t] ?? 'moderate')
}

export function normalizeGoal(v?: string | null): string {
  const t = String(v ?? '').trim()
  if (!t) return 'maintain'
  return t in GOAL_TYPES ? t : (GOAL_ALIASES[t] ?? 'maintain')
}

export function normalizeGender(v?: string | null): 'male' | 'female' {
  const t = String(v ?? '').trim().toLowerCase()
  return ['female', '女', '女性', 'f'].includes(t) ? 'female' : 'male'
}

const r1 = round1 // Python's round(x, 1), so the numbers match the PC exactly

export interface Plan {
  bmr: number
  tdee: number
  daily_calories: number
  protein_g: number
  fat_g: number
  carbs_g: number
  activity_level: string
  goal_type: string
  gender: 'male' | 'female'
  explain: string
}

export function calcPlan(p: { weight: number; height: number; age: number; gender?: string | null; activity_level?: string | null; goal_type?: string | null }): Plan {
  const activityKey = normalizeActivity(p.activity_level)
  const goalKey = normalizeGoal(p.goal_type)
  const gender = normalizeGender(p.gender)
  const activity = ACTIVITY_LEVELS[activityKey]
  const goal = GOAL_TYPES[goalKey]
  const base = 10 * p.weight + 6.25 * p.height - 5 * Math.trunc(p.age)
  const bmr = gender === 'male' ? base + 5 : base - 161
  const tdee = bmr * activity.factor
  const daily = tdee * goal.calorie_ratio
  const protein = p.weight * goal.protein_per_kg
  const fat = p.weight * goal.fat_per_kg
  const carbs = Math.max((daily - protein * 4 - fat * 9) / 4, 0)
  return {
    bmr: r1(bmr),
    tdee: r1(tdee),
    daily_calories: r1(daily),
    protein_g: r1(protein),
    fat_g: r1(fat),
    carbs_g: r1(carbs),
    activity_level: activityKey,
    goal_type: goalKey,
    gender,
    explain:
      `基础代谢 ${bmr.toFixed(0)} 千卡（Mifflin-St Jeor），乘活动系数 ${activity.factor}（${activity.label}）得每日消耗 ${tdee.toFixed(0)} 千卡；` +
      `按${goal.label}目标取 ${Math.round(goal.calorie_ratio * 100)}%，每日摄入建议 ${daily.toFixed(0)} 千卡，` +
      `蛋白质 ${protein.toFixed(0)} g、脂肪 ${fat.toFixed(0)} g、碳水 ${carbs.toFixed(0)} g。`,
  }
}
