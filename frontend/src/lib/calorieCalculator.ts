import {
  isCardioExercise,
  MAX_HEART_RATE_BPM,
  MIN_HEART_RATE_BPM,
  parseCardioLog,
  parseHeartRateInput,
} from './cardioLogParser.ts'
import type { BiologicalSex, FitnessLevel } from '../types/index.ts'

export interface CalorieBodyProfile {
  height_cm?: number | null
  weight_kg?: number | null
  age?: number | null
  biological_sex?: BiologicalSex | null
  fitness_level?: FitnessLevel | null
  training_days_per_week?: number | null
}

export interface CardioCalorieInput {
  durationMinutes: number | null | undefined
  avgHeartRateBpm: number | null | undefined
  profile?: CalorieBodyProfile | null
}

export type CalorieModelTier = 'keytel_vo2max' | 'keytel_standard' | 'keytel_approx'

export type MissingCalorieInput = 'duration' | 'heart_rate' | 'weight'
export type MissingOptionalProfileField = 'height' | 'age' | 'biological_sex'

export type CardioCalorieResult =
  | {
      status: 'ok'
      /** Total (Gross) estimated kilocalories burned for the session. */
      calories: number
      /** Gross burn rate in kcal/min (rounded to 1 decimal). */
      kcalPerMin: number
      model: CalorieModelTier
      isApproximate: boolean
      estimatedVo2Max: number | null
      missingProfileFields: MissingOptionalProfileField[]
    }
  | {
      status: 'incomplete'
      missingInputs: MissingCalorieInput[]
    }

const KJ_PER_KCAL = 4.184
const DEFAULT_APPROX_AGE = 30
const MIN_VO2MAX = 18
const MAX_VO2MAX = 80
const MIN_RMR_KCAL_PER_MIN = 0.7

/**
 * Maps Fatness profile `fitness_level` and `training_days_per_week` onto
 * Jackson et al. (1990) Physical Activity Rating (PA-R, 0-7 scale).
 */
export function derivePhysicalActivityRating(
  fitnessLevel?: FitnessLevel | null,
  trainingDaysPerWeek?: number | null
): number {
  const days =
    typeof trainingDaysPerWeek === 'number' && Number.isFinite(trainingDaysPerWeek)
      ? Math.max(0, Math.min(7, Math.round(trainingDaysPerWeek)))
      : null

  if (fitnessLevel === 'beginner') {
    if (days !== null && days <= 2) return 1
    if (days !== null && days >= 5) return 3
    return 2
  }

  if (fitnessLevel === 'intermediate') {
    if (days !== null && days <= 2) return 3
    if (days !== null && days >= 5) return 5
    return 4
  }

  if (fitnessLevel === 'advanced') {
    if (days !== null && days <= 3) return 5
    if (days !== null && days >= 6) return 7
    return 6
  }

  if (days !== null) {
    if (days <= 1) return 1
    if (days === 2) return 2
    if (days === 3) return 3
    if (days === 4) return 4
    if (days === 5) return 5
    return 6
  }

  return 3
}

/**
 * Computes Body Mass Index (kg / m^2) when both weight and height are valid.
 */
export function calculateBmi(
  weightKg?: number | null,
  heightCm?: number | null
): number | null {
  if (
    typeof weightKg !== 'number' ||
    typeof heightCm !== 'number' ||
    !Number.isFinite(weightKg) ||
    !Number.isFinite(heightCm) ||
    weightKg <= 0 ||
    heightCm <= 0
  ) {
    return null
  }
  const heightM = heightCm / 100
  return weightKg / (heightM * heightM)
}

/**
 * Jackson et al. (1990) Non-Exercise VO2max prediction (mL/kg/min) using BMI.
 * VO2max = 56.363 + 1.921*PAR - 0.381*Age - 0.754*BMI + 10.987*Sex (1=male, 0=female)
 */
export function estimateVo2MaxJackson(params: {
  weightKg: number
  heightCm: number
  age: number
  biologicalSex: BiologicalSex
  fitnessLevel?: FitnessLevel | null
  trainingDaysPerWeek?: number | null
}): number {
  const bmi = params.weightKg / Math.pow(params.heightCm / 100, 2)
  const par = derivePhysicalActivityRating(params.fitnessLevel, params.trainingDaysPerWeek)
  const sexBit = params.biologicalSex === 'male' ? 1 : 0
  const raw =
    56.363 +
    1.921 * par -
    0.381 * params.age -
    0.754 * bmi +
    10.987 * sexBit
  return Math.max(MIN_VO2MAX, Math.min(MAX_VO2MAX, raw))
}

/**
 * Mifflin-St Jeor resting metabolic rate expressed in kcal/min.
 * Used as a physiological lower bound so low heart rates never produce 0/negative burn.
 */
export function calculateMifflinStJeorRmrPerMin(params: {
  weightKg: number
  heightCm?: number | null
  age: number
  biologicalSex: BiologicalSex
}): number {
  if (
    typeof params.heightCm === 'number' &&
    Number.isFinite(params.heightCm) &&
    params.heightCm > 0
  ) {
    const sexOffset = params.biologicalSex === 'male' ? 5 : -161
    const rmrPerDay =
      10 * params.weightKg + 6.25 * params.heightCm - 5 * params.age + sexOffset
    return Math.max(MIN_RMR_KCAL_PER_MIN, rmrPerDay / 1440)
  }
  // 1 MET fallback (~3.5 mL O2/kg/min * 5 kcal/L = 0.0175 kcal/kg/min)
  return Math.max(MIN_RMR_KCAL_PER_MIN, 0.0175 * params.weightKg)
}

function keytelWithVo2MaxKcalPerMin(params: {
  hr: number
  weightKg: number
  age: number
  vo2Max: number
  biologicalSex: BiologicalSex
  heightCm: number
}): number {
  const kjPerMin =
    params.biologicalSex === 'male'
      ? -95.7735 +
        0.634 * params.hr +
        0.404 * params.vo2Max +
        0.394 * params.weightKg +
        0.271 * params.age
      : -59.3954 +
        0.45 * params.hr +
        0.38 * params.vo2Max +
        0.103 * params.weightKg +
        0.274 * params.age

  const floor = calculateMifflinStJeorRmrPerMin({
    weightKg: params.weightKg,
    heightCm: params.heightCm,
    age: params.age,
    biologicalSex: params.biologicalSex,
  })
  return Math.max(kjPerMin / KJ_PER_KCAL, floor)
}

function keytelStandardKcalPerMin(params: {
  hr: number
  weightKg: number
  age: number
  biologicalSex: BiologicalSex
  heightCm?: number | null
}): number {
  const kjPerMin =
    params.biologicalSex === 'male'
      ? -55.0969 +
        0.6309 * params.hr +
        0.1988 * params.weightKg +
        0.2017 * params.age
      : -20.4022 +
        0.4472 * params.hr -
        0.1263 * params.weightKg +
        0.074 * params.age

  const floor = calculateMifflinStJeorRmrPerMin({
    weightKg: params.weightKg,
    heightCm: params.heightCm,
    age: params.age,
    biologicalSex: params.biologicalSex,
  })
  return Math.max(kjPerMin / KJ_PER_KCAL, floor)
}

/**
 * Estimates Total (Gross) calories burned during steady-state cardio using
 * Keytel et al. (2005) + Jackson et al. (1990) Non-Exercise VO2max when full
 * profile metrics are provided, with graceful fallbacks when optional profile
 * fields (height, age, biological sex) are omitted.
 */
export function estimateCardioCalories(input: CardioCalorieInput): CardioCalorieResult {
  const missingInputs: MissingCalorieInput[] = []

  const duration =
    typeof input.durationMinutes === 'number' &&
    Number.isFinite(input.durationMinutes) &&
    input.durationMinutes > 0
      ? input.durationMinutes
      : null
  if (duration === null) missingInputs.push('duration')

  const hr =
    typeof input.avgHeartRateBpm === 'number' &&
    Number.isFinite(input.avgHeartRateBpm) &&
    input.avgHeartRateBpm >= MIN_HEART_RATE_BPM &&
    input.avgHeartRateBpm <= MAX_HEART_RATE_BPM
      ? input.avgHeartRateBpm
      : null
  if (hr === null) missingInputs.push('heart_rate')

  const weightKg =
    typeof input.profile?.weight_kg === 'number' &&
    Number.isFinite(input.profile.weight_kg) &&
    input.profile.weight_kg > 0
      ? input.profile.weight_kg
      : null
  if (weightKg === null) missingInputs.push('weight')

  if (missingInputs.length > 0 || duration === null || hr === null || weightKg === null) {
    return { status: 'incomplete', missingInputs }
  }

  const heightCm =
    typeof input.profile?.height_cm === 'number' &&
    Number.isFinite(input.profile.height_cm) &&
    input.profile.height_cm > 0
      ? input.profile.height_cm
      : null

  const age =
    typeof input.profile?.age === 'number' &&
    Number.isFinite(input.profile.age) &&
    input.profile.age > 0
      ? input.profile.age
      : null

  const biologicalSex: BiologicalSex | null =
    input.profile?.biological_sex === 'male' || input.profile?.biological_sex === 'female'
      ? input.profile.biological_sex
      : null

  const missingProfileFields: MissingOptionalProfileField[] = []
  if (heightCm === null) missingProfileFields.push('height')
  if (age === null) missingProfileFields.push('age')
  if (biologicalSex === null) missingProfileFields.push('biological_sex')

  const effectiveAge = age ?? DEFAULT_APPROX_AGE

  // Tier 1: Full Keytel (2005) with Jackson (1990) VO2max (R^2 ~ 0.833)
  if (heightCm !== null && age !== null && biologicalSex !== null) {
    const vo2Max = estimateVo2MaxJackson({
      weightKg,
      heightCm,
      age,
      biologicalSex,
      fitnessLevel: input.profile?.fitness_level,
      trainingDaysPerWeek: input.profile?.training_days_per_week,
    })
    const rawKcalPerMin = keytelWithVo2MaxKcalPerMin({
      hr,
      weightKg,
      age,
      vo2Max,
      biologicalSex,
      heightCm,
    })
    return {
      status: 'ok',
      calories: Math.round(rawKcalPerMin * duration),
      kcalPerMin: Math.round(rawKcalPerMin * 10) / 10,
      model: 'keytel_vo2max',
      isApproximate: false,
      estimatedVo2Max: Math.round(vo2Max * 10) / 10,
      missingProfileFields: [],
    }
  }

  // Tier 2: Standard Keytel (2005) without VO2max (R^2 ~ 0.734)
  if (age !== null && biologicalSex !== null) {
    const rawKcalPerMin = keytelStandardKcalPerMin({
      hr,
      weightKg,
      age,
      biologicalSex,
    })
    return {
      status: 'ok',
      calories: Math.round(rawKcalPerMin * duration),
      kcalPerMin: Math.round(rawKcalPerMin * 10) / 10,
      model: 'keytel_standard',
      isApproximate: false,
      estimatedVo2Max: null,
      missingProfileFields,
    }
  }

  // Tier 3: Approximate Keytel (missing age and/or biological_sex)
  const evaluateForSex = (sex: BiologicalSex): { rate: number; vo2: number | null } => {
    if (heightCm !== null) {
      const vo2 = estimateVo2MaxJackson({
        weightKg,
        heightCm,
        age: effectiveAge,
        biologicalSex: sex,
        fitnessLevel: input.profile?.fitness_level,
        trainingDaysPerWeek: input.profile?.training_days_per_week,
      })
      return {
        rate: keytelWithVo2MaxKcalPerMin({
          hr,
          weightKg,
          age: effectiveAge,
          vo2Max: vo2,
          biologicalSex: sex,
          heightCm,
        }),
        vo2,
      }
    }
    return {
      rate: keytelStandardKcalPerMin({
        hr,
        weightKg,
        age: effectiveAge,
        biologicalSex: sex,
      }),
      vo2: null,
    }
  }

  let rawKcalPerMin: number
  let estimatedVo2Max: number | null = null

  if (biologicalSex !== null) {
    const res = evaluateForSex(biologicalSex)
    rawKcalPerMin = res.rate
    estimatedVo2Max = res.vo2 !== null ? Math.round(res.vo2 * 10) / 10 : null
  } else {
    const maleRes = evaluateForSex('male')
    const femaleRes = evaluateForSex('female')
    rawKcalPerMin = (maleRes.rate + femaleRes.rate) / 2
    estimatedVo2Max =
      maleRes.vo2 !== null && femaleRes.vo2 !== null
        ? Math.round(((maleRes.vo2 + femaleRes.vo2) / 2) * 10) / 10
        : null
  }

  return {
    status: 'ok',
    calories: Math.round(rawKcalPerMin * duration),
    kcalPerMin: Math.round(rawKcalPerMin * 10) / 10,
    model: 'keytel_approx',
    isApproximate: true,
    estimatedVo2Max,
    missingProfileFields,
  }
}

/**
 * Convenience helper to compute calories directly from a saved cardio `actual_log` string.
 */
export function estimateCardioCaloriesFromLog(
  actualLog: string | null | undefined,
  profile?: CalorieBodyProfile | null,
  fallbackDurationMinutes?: number | null
): CardioCalorieResult {
  const parsed = parseCardioLog(actualLog)
  if (!parsed) {
    return { status: 'incomplete', missingInputs: ['duration', 'heart_rate'] }
  }

  const parsedDur = parsed.durationMinutes
    ? Number.parseFloat(parsed.durationMinutes)
    : null
  const durationMinutes =
    parsedDur !== null && Number.isFinite(parsedDur) && parsedDur > 0
      ? parsedDur
      : fallbackDurationMinutes && fallbackDurationMinutes > 0
      ? fallbackDurationMinutes
      : null

  const avgHeartRateBpm = parseHeartRateInput(parsed.avgHeartRateBpm)

  return estimateCardioCalories({
    durationMinutes,
    avgHeartRateBpm,
    profile,
  })
}

/**
 * Formats a human-readable tooltip explaining how the calorie estimate was calculated.
 */
export function formatCalorieTooltip(result: Extract<CardioCalorieResult, { status: 'ok' }>): string {
  const modelLabel =
    result.model === 'keytel_vo2max'
      ? 'Keytel (2005) + Jackson VO₂max'
      : result.model === 'keytel_standard'
      ? 'Keytel (2005) standard'
      : 'Keytel (2005) approximate'

  const base = `Est. Total (Gross) burn: ~${result.calories} kcal (${result.kcalPerMin} kcal/min) via ${modelLabel}. Best suited for steady-state cardio.`

  if (result.missingProfileFields.length === 0) {
    return base
  }

  const labels = result.missingProfileFields.map((f) =>
    f === 'biological_sex' ? 'biological sex' : f
  )
  return `${base} Add ${labels.join(', ')} in Settings for higher accuracy.`
}

/**
 * Sums estimated calories burned across all completed cardio exercises in a plan.
 */
export function sumPlanCardioCalories(
  exercises: Array<{
    exercise_type?: string | null
    status?: string | null
    logged_at?: string | null
    actual_log?: string | null
    target_duration_minutes?: number | null
  }> | null | undefined,
  profile?: CalorieBodyProfile | null
): number {
  if (!exercises || exercises.length === 0) return 0

  let total = 0
  for (const ex of exercises) {
    if (!isCardioExercise(ex)) continue
    const isCompleted = ex.status === 'completed' || Boolean(ex.logged_at)
    if (!isCompleted || !ex.actual_log) continue

    const res = estimateCardioCaloriesFromLog(
      ex.actual_log,
      profile,
      ex.target_duration_minutes
    )
    if (res.status === 'ok') {
      total += res.calories
    }
  }
  return total
}
