import {
  buildDayBlocks,
  moveDayBlock,
  normalizeDayOrder,
  type SupersetExerciseLike,
} from './supersets.ts'
import type {
  CreatePlannedExerciseInput,
  Exercise,
  ExerciseType,
  SavedPlanExerciseInput,
  SavedPlanWithExercises,
  SplitType,
  UpdatePlannedExerciseItem,
  WeeklyPlanWithExercises,
} from '../types/index.ts'

export interface BuilderExercise {
  tempId: string
  /** Existing DB `planned_exercises.id` when editing a persisted plan; omitted for newly added rows. */
  plannedExerciseId?: string
  exerciseId: string
  exerciseName: string
  exerciseType?: ExerciseType
  muscleGroup?: string | null
  targetSets: number
  targetReps: string
  targetWeightKg: number
  targetDurationMinutes?: number | null
  targetDistanceKm?: number | null
  targetIntensity?: string
  coachingNotes: string
  supersetGroup?: string | null
  restSeconds?: number | null
  /** Read-only context from existing plan rows */
  actualLog?: string | null
  loggedAt?: string | null
  status?: 'active' | 'completed'
  updatedBy?: string | null
  youtubeUrl?: string | null
}

export interface BuilderDay {
  dayIndex: number
  dayLabel: string
  exercises: BuilderExercise[]
}

export interface BuilderSupersetAdapter extends SupersetExerciseLike {
  raw: BuilderExercise
}

export interface PlanProgressSummary {
  total: number
  logged: number
  percent: number
  dayCount: number
  lastLoggedAt: string | null
}

export interface DaySummaryStats {
  exerciseCount: number
  totalSets: number
  cardioCount: number
  supersetCount: number
  loggedCount: number
}

const VALID_SPLIT_TYPES: SplitType[] = [
  'push_pull_legs',
  'upper_lower',
  'bro_split',
  'full_body',
  'custom',
]

export function normalizeSplitType(raw: string | null | undefined): SplitType {
  if (raw && VALID_SPLIT_TYPES.includes(raw as SplitType)) {
    return raw as SplitType
  }
  return 'custom'
}

export function getMondayOfCurrentWeek(referenceDate: Date = new Date()): string {
  const d = new Date(referenceDate)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  const monday = new Date(d.setDate(diff))
  const year = monday.getFullYear()
  const month = String(monday.getMonth() + 1).padStart(2, '0')
  const date = String(monday.getDate()).padStart(2, '0')
  return `${year}-${month}-${date}`
}

export function toSupersetAdapters(exercises: BuilderExercise[]): BuilderSupersetAdapter[] {
  return exercises.map((ex, idx) => ({
    id: ex.tempId,
    exercise_order: idx + 1,
    superset_group: ex.supersetGroup ?? null,
    rest_seconds: ex.restSeconds ?? null,
    raw: ex,
  }))
}

export function fromSupersetAdapters(adapters: BuilderSupersetAdapter[]): BuilderExercise[] {
  return adapters.map((a) => ({
    ...a.raw,
    supersetGroup: a.superset_group ?? null,
    restSeconds: a.rest_seconds ?? null,
  }))
}

export function planToBuilderDays(plan: WeeklyPlanWithExercises | null | undefined): BuilderDay[] {
  if (!plan || !plan.exercises || plan.exercises.length === 0) return []

  const sorted = [...plan.exercises].sort((a, b) => {
    if (a.day_index !== b.day_index) return a.day_index - b.day_index
    return (a.exercise_order || 0) - (b.exercise_order || 0)
  })

  const daysMap = new Map<number, BuilderDay>()

  for (const ex of sorted) {
    if (!daysMap.has(ex.day_index)) {
      daysMap.set(ex.day_index, {
        dayIndex: ex.day_index,
        dayLabel: ex.day_label || `Day ${ex.day_index}`,
        exercises: [],
      })
    }

    const day = daysMap.get(ex.day_index)!
    day.exercises.push({
      tempId: ex.id,
      plannedExerciseId: ex.id,
      exerciseId: ex.exercise_id,
      exerciseName: ex.exercise_name,
      exerciseType: ex.exercise_type || 'strength',
      muscleGroup: ex.muscle_group,
      targetSets: ex.target_sets ?? 3,
      targetReps: ex.target_reps ?? '8-10',
      targetWeightKg: ex.target_weight_kg ?? 0,
      targetDurationMinutes: ex.target_duration_minutes ?? null,
      targetDistanceKm: ex.target_distance_km ?? null,
      targetIntensity: ex.target_intensity ?? '',
      coachingNotes: ex.coaching_notes ?? '',
      supersetGroup: ex.superset_group ?? null,
      restSeconds: ex.rest_seconds ?? null,
      actualLog: ex.actual_log ?? null,
      loggedAt: ex.logged_at ?? null,
      status: ex.status,
      updatedBy: ex.updated_by ?? null,
      youtubeUrl: ex.youtube_url ?? null,
    })
  }

  return Array.from(daysMap.values()).sort((a, b) => a.dayIndex - b.dayIndex)
}

export function builderDaysToCreatePayload(days: BuilderDay[]): CreatePlannedExerciseInput[] {
  const formattedExercises: CreatePlannedExerciseInput[] = []

  days.forEach((day) => {
    const normalized = fromSupersetAdapters(normalizeDayOrder(toSupersetAdapters(day.exercises)))
    normalized.forEach((ex, orderIdx) => {
      const isCardio = ex.exerciseType === 'cardio'
      formattedExercises.push({
        exercise_id: ex.exerciseId,
        day_label: day.dayLabel.trim() || `Day ${day.dayIndex}`,
        day_index: day.dayIndex,
        exercise_order: orderIdx + 1,
        target_sets: isCardio ? null : ex.targetSets,
        target_reps: isCardio ? null : ex.targetReps,
        target_weight_kg: isCardio ? null : ex.targetWeightKg,
        target_duration_minutes: isCardio ? (ex.targetDurationMinutes ?? null) : null,
        target_distance_km: isCardio ? (ex.targetDistanceKm ?? null) : null,
        target_intensity: isCardio ? ex.targetIntensity?.trim() || null : null,
        coaching_notes: ex.coachingNotes,
        superset_group: ex.supersetGroup ?? null,
        rest_seconds: ex.restSeconds ?? null,
      })
    })
  })

  return formattedExercises
}

export function builderDaysToUpdatePayload(days: BuilderDay[]): UpdatePlannedExerciseItem[] {
  const formattedExercises: UpdatePlannedExerciseItem[] = []

  days.forEach((day) => {
    const normalized = fromSupersetAdapters(normalizeDayOrder(toSupersetAdapters(day.exercises)))
    normalized.forEach((ex, orderIdx) => {
      const isCardio = ex.exerciseType === 'cardio'
      formattedExercises.push({
        ...(ex.plannedExerciseId ? { id: ex.plannedExerciseId } : {}),
        exercise_id: ex.exerciseId,
        day_label: day.dayLabel.trim() || `Day ${day.dayIndex}`,
        day_index: day.dayIndex,
        exercise_order: orderIdx + 1,
        target_sets: isCardio ? null : ex.targetSets,
        target_reps: isCardio ? null : ex.targetReps,
        target_weight_kg: isCardio ? null : ex.targetWeightKg,
        target_duration_minutes: isCardio ? (ex.targetDurationMinutes ?? null) : null,
        target_distance_km: isCardio ? (ex.targetDistanceKm ?? null) : null,
        target_intensity: isCardio ? ex.targetIntensity?.trim() || null : null,
        coaching_notes: ex.coachingNotes,
        superset_group: ex.supersetGroup ?? null,
        rest_seconds: ex.restSeconds ?? null,
      })
    })
  })

  return formattedExercises
}

/**
 * Converts a SavedPlanWithExercises into fresh BuilderDays with brand-new tempIds
 * and zero plannedExerciseId / actualLog / loggedAt fields so active plan logs
 * can never leak or collide when applying a saved template.
 */
export function savedPlanToBuilderDays(
  savedPlan: SavedPlanWithExercises | null | undefined
): BuilderDay[] {
  if (!savedPlan || !savedPlan.exercises || savedPlan.exercises.length === 0) return []

  const sorted = [...savedPlan.exercises].sort((a, b) => {
    if (a.day_index !== b.day_index) return a.day_index - b.day_index
    return (a.exercise_order || 0) - (b.exercise_order || 0)
  })

  const daysMap = new Map<number, BuilderDay>()
  const nonce = Date.now().toString(36)

  sorted.forEach((ex, idx) => {
    if (!daysMap.has(ex.day_index)) {
      daysMap.set(ex.day_index, {
        dayIndex: ex.day_index,
        dayLabel: ex.day_label || `Day ${ex.day_index}`,
        exercises: [],
      })
    }

    const day = daysMap.get(ex.day_index)!
    day.exercises.push({
      tempId: `saved-${ex.day_index}-${idx}-${nonce}`,
      exerciseId: ex.exercise_id,
      exerciseName: ex.exercise_name,
      exerciseType: ex.exercise_type || 'strength',
      muscleGroup: ex.muscle_group,
      targetSets: ex.target_sets ?? 3,
      targetReps: ex.target_reps ?? '8-10',
      targetWeightKg: ex.target_weight_kg ?? 0,
      targetDurationMinutes: ex.target_duration_minutes ?? null,
      targetDistanceKm: ex.target_distance_km ?? null,
      targetIntensity: ex.target_intensity ?? '',
      coachingNotes: ex.coaching_notes ?? '',
      supersetGroup: ex.superset_group ?? null,
      restSeconds: ex.rest_seconds ?? null,
      youtubeUrl: ex.youtube_url ?? null,
    })
  })

  return Array.from(daysMap.values()).sort((a, b) => a.dayIndex - b.dayIndex)
}

/**
 * Converts current BuilderDays into log-free SavedPlanExerciseInput items
 * ready for `POST /saved-plans` or `PUT /saved-plans/:id`.
 */
export function builderDaysToSavedPlanExercises(days: BuilderDay[]): SavedPlanExerciseInput[] {
  const formatted: SavedPlanExerciseInput[] = []

  days.forEach((day) => {
    const normalized = fromSupersetAdapters(normalizeDayOrder(toSupersetAdapters(day.exercises)))
    normalized.forEach((ex, orderIdx) => {
      const isCardio = ex.exerciseType === 'cardio'
      formatted.push({
        exercise_id: ex.exerciseId,
        day_label: day.dayLabel.trim() || `Day ${day.dayIndex}`,
        day_index: day.dayIndex,
        exercise_order: orderIdx + 1,
        target_sets: isCardio ? null : ex.targetSets,
        target_reps: isCardio ? null : ex.targetReps,
        target_weight_kg: isCardio ? null : ex.targetWeightKg,
        target_duration_minutes: isCardio ? (ex.targetDurationMinutes ?? null) : null,
        target_distance_km: isCardio ? (ex.targetDistanceKm ?? null) : null,
        target_intensity: isCardio ? ex.targetIntensity?.trim() || null : null,
        coaching_notes: ex.coachingNotes.trim() || null,
        superset_group: ex.supersetGroup ?? null,
        rest_seconds: ex.restSeconds ?? null,
      })
    })
  })

  return formatted
}

/**
 * Moves a block (solo movement OR whole superset) within the same day or across different days.
 * Supersets stay intact and contiguous; both affected days have their orders normalized.
 */
export function moveBlockAcrossDays(
  days: BuilderDay[],
  sourceDayIndex: number,
  sourceBlockIndex: number,
  targetDayIndex: number,
  targetBlockPosition: number
): BuilderDay[] {
  const sourceDay = days.find((d) => d.dayIndex === sourceDayIndex)
  const targetDay = days.find((d) => d.dayIndex === targetDayIndex)
  if (!sourceDay || !targetDay) return days

  if (sourceDayIndex === targetDayIndex) {
    const adapters = toSupersetAdapters(sourceDay.exercises)
    const blocks = buildDayBlocks(adapters)
    if (sourceBlockIndex < 0 || sourceBlockIndex >= blocks.length) return days
    const clampedTarget = Math.max(0, Math.min(targetBlockPosition, blocks.length - 1))
    if (clampedTarget === sourceBlockIndex) return days

    const reordered = fromSupersetAdapters(moveDayBlock(adapters, sourceBlockIndex, clampedTarget))
    return days.map((d) => (d.dayIndex === sourceDayIndex ? { ...d, exercises: reordered } : d))
  }

  const sourceAdapters = toSupersetAdapters(sourceDay.exercises)
  const sourceBlocks = buildDayBlocks(sourceAdapters)
  const movingBlock = sourceBlocks[sourceBlockIndex]
  if (!movingBlock) return days

  const movingIds = new Set(
    movingBlock.type === 'single'
      ? [movingBlock.exercise.id]
      : movingBlock.exercises.map((m) => m.exercise.id)
  )

  const movingAdapters: BuilderSupersetAdapter[] =
    movingBlock.type === 'single'
      ? [{ ...movingBlock.exercise, superset_group: null }]
      : movingBlock.exercises.map((m) => ({
          ...m.exercise,
          superset_group: movingBlock.groupId,
        }))

  const sourceRemaining = fromSupersetAdapters(
    normalizeDayOrder(sourceAdapters.filter((a) => !movingIds.has(a.id)))
  )

  const destAdapters = toSupersetAdapters(targetDay.exercises)
  const destBlocks = buildDayBlocks(destAdapters)
  const clampedPos = Math.max(0, Math.min(targetBlockPosition, destBlocks.length))
  const destFlattened: BuilderSupersetAdapter[] = []

  destBlocks.forEach((b, idx) => {
    if (idx === clampedPos) {
      destFlattened.push(...movingAdapters)
    }
    if (b.type === 'single') destFlattened.push(b.exercise)
    else b.exercises.forEach((m) => destFlattened.push(m.exercise))
  })
  if (clampedPos >= destBlocks.length) {
    destFlattened.push(...movingAdapters)
  }

  const destUpdated = fromSupersetAdapters(normalizeDayOrder(destFlattened))

  return days.map((d) => {
    if (d.dayIndex === sourceDayIndex) return { ...d, exercises: sourceRemaining }
    if (d.dayIndex === targetDayIndex) return { ...d, exercises: destUpdated }
    return d
  })
}

/**
 * Moves a single exercise to a different day (unlinks from any superset while preserving restSeconds).
 */
export function moveSingleExerciseToDay(
  days: BuilderDay[],
  sourceDayIndex: number,
  tempId: string,
  targetDayIndex: number
): BuilderDay[] {
  if (sourceDayIndex === targetDayIndex) return days
  const sourceDay = days.find((d) => d.dayIndex === sourceDayIndex)
  const targetDay = days.find((d) => d.dayIndex === targetDayIndex)
  if (!sourceDay || !targetDay) return days

  const movingEx = sourceDay.exercises.find((e) => e.tempId === tempId)
  if (!movingEx) return days

  const sourceRemaining = fromSupersetAdapters(
    normalizeDayOrder(toSupersetAdapters(sourceDay.exercises.filter((e) => e.tempId !== tempId)))
  )
  const destUpdated = fromSupersetAdapters(
    normalizeDayOrder(
      toSupersetAdapters([
        ...targetDay.exercises,
        { ...movingEx, supersetGroup: null },
      ])
    )
  )

  return days.map((d) => {
    if (d.dayIndex === sourceDayIndex) return { ...d, exercises: sourceRemaining }
    if (d.dayIndex === targetDayIndex) return { ...d, exercises: destUpdated }
    return d
  })
}

export function computePlanProgress(
  plan: WeeklyPlanWithExercises | null | undefined
): PlanProgressSummary {
  if (!plan || !plan.exercises || plan.exercises.length === 0) {
    return { total: 0, logged: 0, percent: 0, dayCount: 0, lastLoggedAt: null }
  }

  const total = plan.exercises.length
  let logged = 0
  let lastLoggedAt: string | null = null
  const dayIndices = new Set<number>()

  for (const ex of plan.exercises) {
    dayIndices.add(ex.day_index)
    if (ex.status === 'completed' || Boolean(ex.logged_at)) {
      logged++
    }
    if (ex.logged_at) {
      if (!lastLoggedAt || new Date(ex.logged_at).getTime() > new Date(lastLoggedAt).getTime()) {
        lastLoggedAt = ex.logged_at
      }
    }
  }

  return {
    total,
    logged,
    percent: Math.round((logged / total) * 100),
    dayCount: dayIndices.size,
    lastLoggedAt,
  }
}

export function computeDayStats(day: BuilderDay): DaySummaryStats {
  const blocks = buildDayBlocks(toSupersetAdapters(day.exercises))
  const supersetCount = blocks.filter((b) => b.type === 'superset').length

  let totalSets = 0
  let cardioCount = 0
  let loggedCount = 0

  for (const ex of day.exercises) {
    if (ex.exerciseType === 'cardio') {
      cardioCount++
    } else {
      totalSets += Number.isFinite(ex.targetSets) ? Math.max(0, ex.targetSets) : 0
    }
    if (ex.status === 'completed' || Boolean(ex.loggedAt)) {
      loggedCount++
    }
  }

  return {
    exerciseCount: day.exercises.length,
    totalSets,
    cardioCount,
    supersetCount,
    loggedCount,
  }
}

/**
 * Produces a stable canonical snapshot of editable plan draft fields so the UI
 * can reliably detect unsaved changes (`isDirty`).
 */
export function serializeBuilderDraft(
  weekStart: string,
  splitType: SplitType,
  days: BuilderDay[]
): string {
  return JSON.stringify({
    weekStart,
    splitType,
    days: days.map((d) => ({
      dayIndex: d.dayIndex,
      dayLabel: d.dayLabel,
      exercises: d.exercises.map((ex) => ({
        id: ex.plannedExerciseId ?? null,
        exerciseId: ex.exerciseId,
        exerciseType: ex.exerciseType ?? 'strength',
        targetSets: ex.targetSets,
        targetReps: ex.targetReps,
        targetWeightKg: ex.targetWeightKg,
        targetDurationMinutes: ex.targetDurationMinutes ?? null,
        targetDistanceKm: ex.targetDistanceKm ?? null,
        targetIntensity: ex.targetIntensity ?? '',
        coachingNotes: ex.coachingNotes,
        supersetGroup: ex.supersetGroup ?? null,
        restSeconds: ex.restSeconds ?? null,
      })),
    })),
  })
}

export const SPLIT_TEMPLATES: Record<SplitType, BuilderDay[]> = {
  push_pull_legs: [
    {
      dayIndex: 1,
      dayLabel: 'Push Day (Chest / Shoulders / Triceps)',
      exercises: [
        { tempId: '1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '8-10', targetWeightKg: 80, coachingNotes: 'RPE 8' },
        { tempId: '1-2', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 3, targetReps: '8', targetWeightKg: 50, coachingNotes: 'Strict press' },
        { tempId: '1-3', exerciseId: 'e4', exerciseName: 'Lateral Raise', muscleGroup: 'shoulders', targetSets: 4, targetReps: '12-15', targetWeightKg: 12, coachingNotes: 'Lead with elbows' },
        { tempId: '1-4', exerciseId: 'e9', exerciseName: 'Tricep Pushdown', muscleGroup: 'arms', targetSets: 3, targetReps: '12', targetWeightKg: 30, coachingNotes: 'Full lockout' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Pull Day (Back / Biceps)',
      exercises: [
        { tempId: '2-1', exerciseId: 'e8', exerciseName: 'Pull-Ups', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 0, coachingNotes: 'Chest to bar' },
        { tempId: '2-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 70, coachingNotes: 'Pull to sternum' },
        { tempId: '2-3', exerciseId: 'e10', exerciseName: 'Barbell Curl', muscleGroup: 'arms', targetSets: 3, targetReps: '10-12', targetWeightKg: 35, coachingNotes: 'No hip swing' },
      ],
    },
    {
      dayIndex: 3,
      dayLabel: 'Leg Day (Quads / Hamstrings / Calves)',
      exercises: [
        { tempId: '3-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 4, targetReps: '6-8', targetWeightKg: 110, coachingNotes: 'Deep knee bend' },
        { tempId: '3-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 4, targetReps: '8-10', targetWeightKg: 90, coachingNotes: 'Hamstring stretch' },
      ],
    },
  ],
  upper_lower: [
    {
      dayIndex: 1,
      dayLabel: 'Upper Body A',
      exercises: [
        { tempId: 'u1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '6-8', targetWeightKg: 85, coachingNotes: 'Heavy focus' },
        { tempId: 'u1-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8', targetWeightKg: 75, coachingNotes: 'Strict form' },
        { tempId: 'u1-3', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 3, targetReps: '8', targetWeightKg: 50, coachingNotes: 'Explosive drive' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Lower Body A',
      exercises: [
        { tempId: 'l1-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 4, targetReps: '6-8', targetWeightKg: 115, coachingNotes: 'Power out of the hole' },
        { tempId: 'l1-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 3, targetReps: '8-10', targetWeightKg: 95, coachingNotes: 'Hinge back' },
      ],
    },
  ],
  bro_split: [
    {
      dayIndex: 1,
      dayLabel: 'Chest Day',
      exercises: [
        { tempId: 'b1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '8', targetWeightKg: 85, coachingNotes: 'Primary compound' },
        { tempId: 'b1-2', exerciseId: 'e2', exerciseName: 'Incline Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '10', targetWeightKg: 30, coachingNotes: 'Upper chest squeeze' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Back Day',
      exercises: [
        { tempId: 'b2-1', exerciseId: 'e8', exerciseName: 'Pull-Ups', muscleGroup: 'back', targetSets: 4, targetReps: '10', targetWeightKg: 0, coachingNotes: 'Wide grip' },
        { tempId: 'b2-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 75, coachingNotes: 'Thick back focus' },
      ],
    },
    {
      dayIndex: 3,
      dayLabel: 'Shoulder Day',
      exercises: [
        { tempId: 'b3-1', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 4, targetReps: '8', targetWeightKg: 52.5, coachingNotes: 'Lockout hard' },
        { tempId: 'b3-2', exerciseId: 'e4', exerciseName: 'Lateral Raise', muscleGroup: 'shoulders', targetSets: 5, targetReps: '15', targetWeightKg: 12, coachingNotes: 'Burnout sets' },
      ],
    },
    {
      dayIndex: 4,
      dayLabel: 'Leg Day',
      exercises: [
        { tempId: 'b4-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 5, targetReps: '5', targetWeightKg: 120, coachingNotes: 'Strength work' },
        { tempId: 'b4-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 4, targetReps: '10', targetWeightKg: 90, coachingNotes: 'Posterior chain' },
      ],
    },
    {
      dayIndex: 5,
      dayLabel: 'Arms Day',
      exercises: [
        { tempId: 'b5-1', exerciseId: 'e10', exerciseName: 'Barbell Curl', muscleGroup: 'arms', targetSets: 4, targetReps: '10', targetWeightKg: 35, coachingNotes: 'Peak contraction' },
        { tempId: 'b5-2', exerciseId: 'e9', exerciseName: 'Tricep Pushdown', muscleGroup: 'arms', targetSets: 4, targetReps: '12', targetWeightKg: 32.5, coachingNotes: 'Deep stretch' },
      ],
    },
  ],
  full_body: [
    {
      dayIndex: 1,
      dayLabel: 'Full Body Day 1',
      exercises: [
        { tempId: 'fb1-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 3, targetReps: '6-8', targetWeightKg: 110, coachingNotes: 'Heavy legs' },
        { tempId: 'fb1-2', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 3, targetReps: '8', targetWeightKg: 80, coachingNotes: 'Horizontal push' },
        { tempId: 'fb1-3', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 3, targetReps: '8', targetWeightKg: 70, coachingNotes: 'Horizontal pull' },
      ],
    },
  ],
  custom: [],
}

function cleanNormalize(s: string): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]/g, '')
}

function cleanWithoutEquipment(s: string): string {
  if (!s) return ''
  return cleanNormalize(s.replace(/\b(barbell|dumbbell|cable|machine|smith)\b/gi, ''))
}

export function findSmartMatch(
  targetName: string,
  muscleGroup: string | null | undefined,
  catalog: Exercise[]
): Exercise | null {
  if (!catalog || catalog.length === 0 || !targetName) return null
  const tLower = targetName.toLowerCase().trim()

  const exact = catalog.find((c) => c.name.toLowerCase().trim() === tLower)
  if (exact) return exact

  const cleanTarget = cleanNormalize(targetName)
  if (!cleanTarget) return null

  const cleanedExact = catalog.find((c) => cleanNormalize(c.name) === cleanTarget)
  if (cleanedExact) return cleanedExact

  const targetNoEquip = cleanWithoutEquipment(targetName)
  if (targetNoEquip) {
    const equipExact = catalog.find((c) => {
      const itemNoEquip = cleanWithoutEquipment(c.name)
      if (!itemNoEquip) return false
      if (itemNoEquip === targetNoEquip) {
        return !muscleGroup || c.muscle_group === muscleGroup
      }
      return false
    })
    if (equipExact) return equipExact
  }

  const candidates = catalog.filter((item) => {
    const cleanItem = cleanNormalize(item.name)
    if (!cleanItem) return false
    return cleanItem.includes(cleanTarget) || cleanTarget.includes(cleanItem)
  })

  if (candidates.length > 0) {
    if (muscleGroup) {
      const sameMuscle = candidates.find((c) => c.muscle_group === muscleGroup)
      if (sameMuscle) return sameMuscle
    }
    return candidates[0]
  }

  const tWords = targetName
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['barbell', 'dumbbell', 'cable', 'machine', 'smith'].includes(w))

  if (tWords.length > 0) {
    let best: Exercise | null = null
    let bestScore = -1

    for (const item of catalog) {
      const iWords = item.name
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2)

      let matchCount = 0
      for (const tw of tWords) {
        if (iWords.includes(tw)) matchCount++
      }

      if (matchCount > 0) {
        let score = (matchCount / Math.max(tWords.length, iWords.length)) * 10
        if (muscleGroup && item.muscle_group === muscleGroup) {
          score += 5
        }
        if (score > bestScore) {
          bestScore = score
          best = item
        }
      }
    }

    if (best && bestScore > 0) return best
  }

  return null
}

export function mapTemplateDays(templateDays: BuilderDay[], catalog: Exercise[]): BuilderDay[] {
  if (!catalog || catalog.length === 0) return templateDays

  return templateDays.map((d) => {
    const usedInDay = new Set<string>()

    return {
      ...d,
      exercises: d.exercises.map((ex) => {
        const matched = findSmartMatch(ex.exerciseName, ex.muscleGroup, catalog)
        if (matched) {
          usedInDay.add(matched.id)
          return {
            ...ex,
            exerciseId: matched.id,
            exerciseName: matched.name,
            exerciseType: matched.exercise_type || 'strength',
            muscleGroup: matched.muscle_group,
          }
        }

        let candidates = ex.muscleGroup
          ? catalog.filter(
              (c) => (c.muscle_group || '').toLowerCase() === ex.muscleGroup?.toLowerCase()
            )
          : []

        if (candidates.length === 0 && d.dayLabel) {
          const lowerDay = d.dayLabel.toLowerCase()
          candidates = catalog.filter((c) => {
            const mg = (c.muscle_group || '').toLowerCase()
            if (!mg) return false
            if (lowerDay.includes(mg)) return true
            if (lowerDay.includes('push') && ['chest', 'shoulders', 'arms'].includes(mg)) return true
            if (lowerDay.includes('pull') && ['back', 'arms'].includes(mg)) return true
            if (lowerDay.includes('leg') && mg === 'legs') return true
            if (lowerDay.includes('upper') && ['chest', 'back', 'shoulders', 'arms'].includes(mg)) return true
            if (lowerDay.includes('lower') && mg === 'legs') return true
            return false
          })
        }

        const pool = candidates.length > 0 ? candidates : catalog
        const unusedPool = pool.filter((c) => !usedInDay.has(c.id))
        const selectionPool = unusedPool.length > 0 ? unusedPool : pool
        const randomIndex = Math.floor(Math.random() * selectionPool.length)
        const randomExercise = selectionPool[randomIndex]

        if (randomExercise) {
          usedInDay.add(randomExercise.id)
          return {
            ...ex,
            exerciseId: randomExercise.id,
            exerciseName: randomExercise.name,
            exerciseType: randomExercise.exercise_type || 'strength',
            muscleGroup: randomExercise.muscle_group,
          }
        }

        return ex
      }),
    }
  })
}
