import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildInitialCardioDraft,
  formatCardioLog,
  formatCardioTargetSummary,
  isCardioExercise,
  parseCardioLog,
  parseHeartRateInput,
} from '../src/lib/cardioLogParser.ts'

describe('isCardioExercise & formatCardioTargetSummary', () => {
  it('identifies cardio exercises safely', () => {
    assert.equal(isCardioExercise({ exercise_type: 'cardio' }), true)
    assert.equal(isCardioExercise({ exercise_type: 'CARDIO' }), true)
    assert.equal(isCardioExercise({ exercise_type: 'strength' }), false)
    assert.equal(isCardioExercise({}), false)
    assert.equal(isCardioExercise(null), false)
  })

  it('formats planned cardio target summaries cleanly', () => {
    assert.equal(
      formatCardioTargetSummary({
        target_duration_minutes: 30,
        target_distance_km: 5,
        target_intensity: 'Zone 2',
      }),
      '30 min · 5 km · Zone 2'
    )
    assert.equal(
      formatCardioTargetSummary(
        {
          target_duration_minutes: 30,
          target_distance_km: 5.5,
          target_intensity: 'Zone 2',
        },
        false
      ),
      '30 min · 5.5 km'
    )
    assert.equal(
      formatCardioTargetSummary({
        target_duration_minutes: 20,
        target_distance_km: null,
        target_intensity: null,
      }),
      '20 min'
    )
    assert.equal(formatCardioTargetSummary({}), 'Cardio')
  })
})

describe('parseHeartRateInput', () => {
  it('accepts valid integer bpm values in 30..250 and rejects invalid ones', () => {
    assert.equal(parseHeartRateInput('145'), 145)
    assert.equal(parseHeartRateInput(' 30 '), 30)
    assert.equal(parseHeartRateInput('250'), 250)
    assert.equal(parseHeartRateInput(''), null)
    assert.equal(parseHeartRateInput('29'), null)
    assert.equal(parseHeartRateInput('251'), null)
    assert.equal(parseHeartRateInput('145.5'), null)
    assert.equal(parseHeartRateInput('-120'), null)
    assert.equal(parseHeartRateInput('abc'), null)
  })
})

describe('formatCardioLog & parseCardioLog', () => {
  it('serializes duration, distance, avg heart rate, and intensity cleanly', () => {
    assert.equal(
      formatCardioLog({
        durationMinutes: '30',
        distanceKm: '',
        avgHeartRateBpm: '',
        intensity: '',
      }),
      '30 min'
    )
    assert.equal(
      formatCardioLog({
        durationMinutes: '30',
        distanceKm: '5.2',
        avgHeartRateBpm: '',
        intensity: '',
      }),
      '30 min · 5.2 km'
    )
    assert.equal(
      formatCardioLog({
        durationMinutes: '30',
        distanceKm: '',
        avgHeartRateBpm: '145',
        intensity: '',
      }),
      '30 min · 145 bpm'
    )
    assert.equal(
      formatCardioLog({
        durationMinutes: '25',
        distanceKm: '4',
        avgHeartRateBpm: '152',
        intensity: 'Incline 12, 5 km/h',
      }),
      '25 min · 4 km · 152 bpm | Incline 12, 5 km/h'
    )
    assert.equal(
      formatCardioLog({
        durationMinutes: '20',
        distanceKm: '',
        avgHeartRateBpm: '',
        intensity: 'Zone 2',
      }),
      '20 min | Zone 2'
    )
  })

  it('falls back to planned defaults when inputs are left blank', () => {
    assert.equal(
      formatCardioLog(
        { durationMinutes: '', distanceKm: '', avgHeartRateBpm: '', intensity: '' },
        {
          targetDurationMinutes: 30,
          targetDistanceKm: 5,
          targetIntensity: 'Zone 2',
        }
      ),
      '30 min · 5 km | Zone 2'
    )
    assert.equal(
      formatCardioLog(
        { durationMinutes: '35', distanceKm: '', avgHeartRateBpm: '140', intensity: '' },
        {
          targetDurationMinutes: 30,
          targetDistanceKm: 5,
          targetIntensity: null,
        }
      ),
      '35 min · 5 km · 140 bpm'
    )
  })

  it('ignores out-of-range heart rate values during serialization', () => {
    assert.equal(
      formatCardioLog({
        durationMinutes: '30',
        distanceKm: '',
        avgHeartRateBpm: '999',
        intensity: '',
      }),
      '30 min'
    )
  })

  it('round-trips formatCardioLog -> parseCardioLog losslessly', () => {
    const cases = [
      { durationMinutes: '30', distanceKm: '', avgHeartRateBpm: '', intensity: '' },
      { durationMinutes: '30', distanceKm: '5.25', avgHeartRateBpm: '', intensity: '' },
      { durationMinutes: '30', distanceKm: '', avgHeartRateBpm: '145', intensity: '' },
      {
        durationMinutes: '20',
        distanceKm: '',
        avgHeartRateBpm: '',
        intensity: 'Zone 2, 145 bpm',
      },
      {
        durationMinutes: '45',
        distanceKm: '8.5',
        avgHeartRateBpm: '158',
        intensity: 'Incline 12 · 5 km/h',
      },
      { durationMinutes: '', distanceKm: '10', avgHeartRateBpm: '162', intensity: 'Tempo run' },
    ]

    for (const draft of cases) {
      const serialized = formatCardioLog(draft)
      assert.ok(serialized)
      assert.deepEqual(parseCardioLog(serialized), draft)
    }
  })

  it('hydrates blank draft when actual_log is null', () => {
    assert.deepEqual(buildInitialCardioDraft(null), {
      durationMinutes: '',
      distanceKm: '',
      avgHeartRateBpm: '',
      intensity: '',
    })
  })
})
