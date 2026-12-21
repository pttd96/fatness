import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateBmi,
  calculateMifflinStJeorRmrPerMin,
  derivePhysicalActivityRating,
  estimateCardioCalories,
  estimateCardioCaloriesFromLog,
  estimateVo2MaxJackson,
  sumPlanCardioCalories,
} from '../src/lib/calorieCalculator.ts'

describe('derivePhysicalActivityRating & BMI/VO2max helpers', () => {
  it('maps fitness level and training days onto Jackson 0-7 PA-R scale', () => {
    assert.equal(derivePhysicalActivityRating('beginner', 2), 1)
    assert.equal(derivePhysicalActivityRating('beginner', 3), 2)
    assert.equal(derivePhysicalActivityRating('beginner', 5), 3)
    assert.equal(derivePhysicalActivityRating('intermediate', 2), 3)
    assert.equal(derivePhysicalActivityRating('intermediate', 4), 4)
    assert.equal(derivePhysicalActivityRating('intermediate', 6), 5)
    assert.equal(derivePhysicalActivityRating('advanced', 3), 5)
    assert.equal(derivePhysicalActivityRating('advanced', 5), 6)
    assert.equal(derivePhysicalActivityRating('advanced', 7), 7)
    assert.equal(derivePhysicalActivityRating(null, null), 3)
  })

  it('calculates BMI and clamps Jackson VO2max to physiological bounds', () => {
    const bmi = calculateBmi(75, 178)
    assert.ok(bmi !== null)
    assert.ok(Math.abs(bmi - 23.67) < 0.05)

    const maleVo2 = estimateVo2MaxJackson({
      weightKg: 75,
      heightCm: 178,
      age: 30,
      biologicalSex: 'male',
      fitnessLevel: 'intermediate',
      trainingDaysPerWeek: 4,
    })
    assert.ok(Math.abs(maleVo2 - 45.76) < 0.1)

    // Extreme outlier gets clamped safely
    const clampedLow = estimateVo2MaxJackson({
      weightKg: 200,
      heightCm: 150,
      age: 90,
      biologicalSex: 'female',
      fitnessLevel: 'beginner',
      trainingDaysPerWeek: 1,
    })
    assert.equal(clampedLow, 18)
  })
})

describe('estimateCardioCalories tiers & edge cases', () => {
  it('uses Tier 1 (Keytel + Jackson VO2max) for complete male profile', () => {
    const result = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 145,
      profile: {
        height_cm: 178,
        weight_kg: 75,
        age: 30,
        biological_sex: 'male',
        fitness_level: 'intermediate',
        training_days_per_week: 4,
      },
    })

    assert.equal(result.status, 'ok')
    assert.equal(result.model, 'keytel_vo2max')
    assert.equal(result.isApproximate, false)
    assert.deepEqual(result.missingProfileFields, [])
    // Hand-verified: ~52.33 kJ/min -> 12.51 kcal/min -> ~375 kcal in 30 min
    assert.ok(Math.abs(result.calories - 375) <= 2)
    assert.ok(result.estimatedVo2Max !== null && Math.abs(result.estimatedVo2Max - 45.8) <= 0.1)
  })

  it('uses Tier 1 (Keytel + Jackson VO2max) for complete female profile', () => {
    const result = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 145,
      profile: {
        height_cm: 165,
        weight_kg: 60,
        age: 28,
        biological_sex: 'female',
        fitness_level: 'intermediate',
        training_days_per_week: 4,
      },
    })

    assert.equal(result.status, 'ok')
    assert.equal(result.model, 'keytel_vo2max')
    assert.equal(result.isApproximate, false)
    // Hand-verified: ~33.67 kJ/min -> 8.05 kcal/min -> ~241 kcal in 30 min
    assert.ok(Math.abs(result.calories - 241) <= 2)
  })

  it('falls back to Tier 2 (Keytel standard) when height is omitted', () => {
    const result = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 145,
      profile: {
        weight_kg: 75,
        age: 30,
        biological_sex: 'male',
      },
    })

    assert.equal(result.status, 'ok')
    assert.equal(result.model, 'keytel_standard')
    assert.equal(result.isApproximate, false)
    assert.deepEqual(result.missingProfileFields, ['height'])
    // Hand-verified: 57.34 kJ/min -> 13.71 kcal/min -> ~411 kcal
    assert.ok(Math.abs(result.calories - 411) <= 2)
  })

  it('falls back to Tier 3 (Keytel approx) when age or sex is missing', () => {
    const result = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 145,
      profile: {
        height_cm: 175,
        weight_kg: 70,
        age: null,
        biological_sex: null,
      },
    })

    assert.equal(result.status, 'ok')
    assert.equal(result.model, 'keytel_approx')
    assert.equal(result.isApproximate, true)
    assert.deepEqual(result.missingProfileFields, ['age', 'biological_sex'])
    assert.ok(result.calories > 200 && result.calories < 450)
  })

  it('applies Mifflin-St Jeor RMR floor at very low heart rates', () => {
    const profile = {
      height_cm: 178,
      weight_kg: 75,
      age: 30,
      biological_sex: 'male' as const,
      fitness_level: 'intermediate' as const,
      training_days_per_week: 4,
    }
    const rmrPerMin = calculateMifflinStJeorRmrPerMin({
      weightKg: 75,
      heightCm: 178,
      age: 30,
      biologicalSex: 'male',
    })

    const result = estimateCardioCalories({
      durationMinutes: 60,
      avgHeartRateBpm: 50,
      profile,
    })

    assert.equal(result.status, 'ok')
    assert.equal(result.calories, Math.round(rmrPerMin * 60))
    assert.ok(result.calories > 60)
  })

  it('returns incomplete status when duration, HR, or weight is missing', () => {
    const missingWeight = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 145,
      profile: { height_cm: 178 },
    })
    assert.equal(missingWeight.status, 'incomplete')
    assert.deepEqual(missingWeight.missingInputs, ['weight'])

    const missingHr = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: null,
      profile: { weight_kg: 75 },
    })
    assert.equal(missingHr.status, 'incomplete')
    assert.deepEqual(missingHr.missingInputs, ['heart_rate'])

    const outOfRangeHr = estimateCardioCalories({
      durationMinutes: 30,
      avgHeartRateBpm: 290,
      profile: { weight_kg: 75 },
    })
    assert.equal(outOfRangeHr.status, 'incomplete')
    assert.deepEqual(outOfRangeHr.missingInputs, ['heart_rate'])
  })
})

describe('estimateCardioCaloriesFromLog & sumPlanCardioCalories', () => {
  const maleProfile = {
    height_cm: 178,
    weight_kg: 75,
    age: 30,
    biological_sex: 'male' as const,
    fitness_level: 'intermediate' as const,
    training_days_per_week: 4,
  }

  it('parses cardio actual_log and computes calories', () => {
    const res = estimateCardioCaloriesFromLog(
      '30 min · 5 km · 145 bpm | Zone 2',
      maleProfile
    )
    assert.equal(res.status, 'ok')
    assert.ok(Math.abs(res.calories - 375) <= 2)

    const noHr = estimateCardioCaloriesFromLog('30 min · 5 km', maleProfile)
    assert.equal(noHr.status, 'incomplete')
    assert.deepEqual(noHr.missingInputs, ['heart_rate'])
  })

  it('sums only completed cardio exercises with valid HR logs across a weekly plan', () => {
    const total = sumPlanCardioCalories(
      [
        {
          exercise_type: 'strength',
          status: 'completed',
          actual_log: '3x10x80',
        },
        {
          exercise_type: 'cardio',
          status: 'completed',
          actual_log: '30 min · 145 bpm',
        },
        {
          exercise_type: 'cardio',
          status: 'active',
          actual_log: '30 min · 145 bpm',
        },
        {
          exercise_type: 'cardio',
          status: 'completed',
          actual_log: '20 min · 5 km', // no HR
        },
        {
          exercise_type: 'cardio',
          status: 'completed',
          actual_log: '145 bpm',
          target_duration_minutes: 30,
        },
      ],
      maleProfile
    )

    // Two valid 30-min @ 145 bpm sessions (~375 each)
    assert.ok(Math.abs(total - 750) <= 4)
  })
})
