export type ExerciseType = 'strength' | 'cardio'

export type MuscleGroup = 'chest' | 'back' | 'shoulders' | 'legs' | 'arms' | 'core' | 'full_body'

export type SplitType = 'bro_split' | 'upper_lower' | 'push_pull_legs' | 'full_body' | 'custom'

export type FitnessLevel = 'beginner' | 'intermediate' | 'advanced'

export type Goal = 'strength' | 'hypertrophy' | 'endurance' | 'general'

export type UserRole = 'CLIENT' | 'COACH'

export type BiologicalSex = 'male' | 'female'

export interface UserProfile {
  id: string
  user_id: string
  email?: string | null
  role: UserRole
  display_name: string | null
  fitness_level: FitnessLevel | null
  goal: Goal | null
  split_type: SplitType | null
  training_days_per_week: number | null
  height_cm?: number | null
  weight_kg?: number | null
  age?: number | null
  biological_sex?: BiologicalSex | null
  coach_by?: string | null
  preferences: Record<string, any>
  created_at: string
  updated_at: string
}

export interface Exercise {
  id: string
  name: string
  exercise_type: ExerciseType
  muscle_group: MuscleGroup | null
  description: string | null
  notes: string | null
  youtube_url: string | null
  metadata: Record<string, any>
  created_at: string
}

export interface PlannedExerciseWithDetails {
  id: string
  weekly_plan_id: string
  exercise_id: string
  day_label: string
  day_index: number
  exercise_order: number
  target_sets: number | null
  target_reps: string | null
  target_weight_kg: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes: string | null
  actual_log: string | null
  logged_at: string | null
  status: 'active' | 'completed'
  created_by?: string | null
  updated_by?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
  exercise_name: string
  exercise_type?: ExerciseType
  muscle_group: string | null
  youtube_url: string | null
}

export interface WeeklyPlan {
  id: string
  user_id: string
  week_start: string
  split_type: string
  llm_prompt_used: string | null
  llm_raw_response: string | null
  status: 'generated' | 'active' | 'completed'
  created_by?: string | null
  updated_by?: string | null
  saved_plan_id?: string | null
  created_at: string
}

export interface WeeklyPlanWithExercises {
  id: string
  user_id: string
  week_start: string
  split_type: string
  llm_prompt_used: string | null
  llm_raw_response: string | null
  status: 'generated' | 'active' | 'completed'
  created_by?: string | null
  updated_by?: string | null
  saved_plan_id?: string | null
  created_at: string
  exercises: PlannedExerciseWithDetails[]
}

export interface PlanSummary {
  id: string
  week_start: string
  split_type: string
  status: string
  created_at: string
}

export interface CreatePlannedExerciseInput {
  exercise_id: string
  day_label: string
  day_index: number
  exercise_order: number
  target_sets?: number | null
  target_reps?: string | null
  target_weight_kg?: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes?: string | null
  actual_log?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface CreatePlanRequest {
  week_start: string
  split_type: string
  name?: string
  description?: string | null
  saved_plan_id?: string | null
  exercises: CreatePlannedExerciseInput[]
}

export interface UpdatePlannedExerciseItem {
  id?: string
  exercise_id: string
  day_label: string
  day_index: number
  exercise_order: number
  target_sets?: number | null
  target_reps?: string | null
  target_weight_kg?: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface UpdatePlanRequest {
  week_start: string
  split_type: string
  saved_plan_id?: string | null
  exercises: UpdatePlannedExerciseItem[]
}

export interface ClientLookupResponse {
  client_id: string
  email: string | null
  display_name: string | null
  fitness_level: FitnessLevel | null
  goal: Goal | null
  split_type: SplitType | null
  training_days_per_week: number | null
  height_cm?: number | null
  weight_kg?: number | null
  age?: number | null
  biological_sex?: BiologicalSex | null
  coach_by?: string | null
  active_plan: WeeklyPlanWithExercises | null
}

export interface UpdatePlannedExerciseTargets {
  target_sets?: number | null
  target_reps?: string | null
  target_weight_kg?: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface AddExerciseToDayRequest {
  exercise_id: string
  day_index: number
  day_label: string
  target_sets?: number | null
  target_reps?: string | null
  target_weight_kg?: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface ExerciseOrderItem {
  id: string
  exercise_order: number
  day_index?: number
  day_label?: string
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface ReorderExercisesRequest {
  items: ExerciseOrderItem[]
}

export interface RolloverPlanRequest {
  new_week_start?: string
}

export type NotificationType =
  | 'plan_completed'
  | 'plan_created'
  | 'plan_updated'
  | 'plan_replaced'
  | 'plan_shared'
  | 'exercise_completed'

export interface Notification {
  id: string
  recipient_email: string
  sender_email: string
  sender_name?: string | null
  type: NotificationType
  title: string
  message: string
  link_url: string | null
  is_read: boolean
  created_at: string
}

export interface LogExercisePayload {
  actual_log?: string | null
  status?: 'active' | 'completed'
}

export interface BatchLogExerciseItem {
  planned_exercise_id: string
  status: 'active' | 'completed'
  actual_log: string | null
}

export interface BatchLogExercisesRequest {
  items: BatchLogExerciseItem[]
}

export interface NotificationListResponse {
  notifications: Notification[]
  unread_count: number
}

export type SavedPlanVisibility = 'private' | 'unlisted' | 'public'

export interface SavedPlanSummary {
  id: string
  name: string
  description: string | null
  split_type: string
  visibility: SavedPlanVisibility
  share_slug: string | null
  forked_from_id: string | null
  created_by: string | null
  created_by_name?: string | null
  day_count: number
  exercise_count: number
  created_at: string
  updated_at: string
}

export interface SavedPlanListResponse {
  items: SavedPlanSummary[]
  count: number
  limit: number
}

export interface SavedPlanExerciseWithDetails {
  id: string
  saved_plan_id: string
  exercise_id: string
  day_label: string
  day_index: number
  exercise_order: number
  target_sets: number | null
  target_reps: string | null
  target_weight_kg: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes: string | null
  superset_group?: string | null
  rest_seconds?: number | null
  exercise_name: string
  exercise_type?: ExerciseType
  muscle_group: string | null
  youtube_url: string | null
}

export interface SavedPlanWithExercises {
  id: string
  user_id: string
  name: string
  description: string | null
  split_type: string
  visibility: SavedPlanVisibility
  share_slug: string | null
  forked_from_id: string | null
  created_by: string | null
  created_by_name?: string | null
  metadata: Record<string, any>
  created_at: string
  updated_at: string
  exercises: SavedPlanExerciseWithDetails[]
}

export interface ShareSavedPlanRequest {
  recipient_email: string
}

export interface ShareSavedPlanResponse {
  shared_plan_id: string
  recipient_email: string
  recipient_name?: string | null
  plan_name: string
}

export interface SavedPlanExerciseInput {
  exercise_id: string
  day_label: string
  day_index: number
  exercise_order: number
  target_sets?: number | null
  target_reps?: string | null
  target_weight_kg?: number | null
  target_duration_minutes?: number | null
  target_distance_km?: number | null
  target_intensity?: string | null
  coaching_notes?: string | null
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface SavePlanRequest {
  name: string
  description?: string | null
  split_type: string
  exercises: SavedPlanExerciseInput[]
  metadata?: Record<string, any>
}
