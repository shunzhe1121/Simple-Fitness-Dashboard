// Row shapes shared by the local store, the sync engine and the screens.
// Field names match the server's SQLite columns so rows travel through sync unchanged.

export interface SyncMeta {
  uid: string
  updated_at: string // UTC ISO with ms; later wins on conflict
  deleted_at?: string | null
  created_at?: string | null
  rev?: number | null
  /** 1 = changed locally, not yet pushed. Local-only. */
  dirty?: 0 | 1
}

export interface DietRow extends SyncMeta {
  date: string
  meal_type?: string | null
  food_name: string
  amount?: string | null
  calories?: number | null
  protein?: number | null
  fat?: number | null
  carbs?: number | null
  source?: string | null
  note?: string | null
  photo_uid?: string | null
}

export interface WorkoutRow extends SyncMeta {
  date: string
  category: string
  duration_min?: number | null
  calories?: number | null
  distance_km?: number | null
  avg_hr?: number | null
  source?: string | null
  note?: string | null
}

export interface BodyRow extends SyncMeta {
  date: string
  weight?: number | null
  body_fat?: number | null
  waist?: number | null
  sleep_hours?: number | null
  deep_sleep_min?: number | null
  rem_sleep_min?: number | null
  sleep_score?: number | null
  resting_hr?: number | null
  stress_avg?: number | null
  steps?: number | null
  calories_burned?: number | null
  source?: string | null
  note?: string | null
}

export type PhotoStatus = 'pending' | 'analyzed' | 'failed' | 'imported'

export interface PhotoRow extends SyncMeta {
  date: string
  taken_at?: string | null // local time 'YYYY-MM-DDTHH:MM:SS'
  meal_type?: string | null
  original?: string | null
  status: PhotoStatus
  result_text?: string | null
  error?: string | null
  /** The device that added the photo; only it sends the photo for recognition. */
  origin?: string | null
  /** Size + content hash of the original file, to refuse the same picture twice. */
  fingerprint?: string | null
  /** Local-only: 1 while the PC does not have the image yet. */
  upload?: 0 | 1
  /** Local-only: compressed image (kept until recorded and uploaded), and a small preview kept for offline viewing. */
  blob?: Blob | null
  thumb?: Blob | null
}

export interface ProfileRow extends SyncMeta {
  uid: 'profile'
  height?: number | null
  birth_year?: number | null
  gender?: string | null
  activity_level?: string | null
  goal_type?: string | null
}

export interface GoalsRow extends SyncMeta {
  uid: 'goals'
  bmr?: number | null
  tdee?: number | null
  daily_calories?: number | null
  protein_g?: number | null
  fat_g?: number | null
  carbs_g?: number | null
  target_weight?: number | null
  workout_days_per_week?: number | null
}

export type RecordKind = 'diet' | 'workout' | 'body'
export type SyncKind = RecordKind | 'meal_photo' | 'profile' | 'goals'

/** A food the parser or the recogniser proposes, before it becomes a DietRow. */
export interface DietDraft {
  /** Set for items recognised from a photo: derived from the photo, so recording it twice overwrites instead of duplicating. */
  uid?: string
  date: string
  meal_type?: string | null
  food_name: string
  amount?: string | null
  calories?: number | null
  protein?: number | null
  fat?: number | null
  carbs?: number | null
  source?: string | null
  photo_uid?: string | null
}
