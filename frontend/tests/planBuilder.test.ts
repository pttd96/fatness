import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  builderDaysToCreatePayload,
  builderDaysToSavedPlanExercises,
  builderDaysToUpdatePayload,
  computeDayStats,
  computePlanProgress,
  moveBlockAcrossDays,
  moveSingleExerciseToDay,
  planToBuilderDays,
  savedPlanToBuilderDays,
  serializeBuilderDraft,
  type BuilderDay,
} from '../src/lib/planBuilder.ts'
import type { SavedPlanWithExercises, WeeklyPlanWithExercises } from '../src/types/index.ts'

function makeSamplePlan(): WeeklyPlanWithExercises {
  return {
    id: 'plan-1',
    user_id: 'user-1',
    week_start: '2026-12-21',
    split_type: 'upper_lower',
    llm_prompt_used: null,
    llm_raw_response: null,
    status: 'active',
    created_by: 'coach@example.com',
    updated_by: 'coach@example.com',
    created_at: '2026-12-20T00:00:00Z',
    exercises: [
      {
        id: 'pe-1',
        weekly_plan_id: 'plan-1',
        exercise_id: 'ex-bench',
        day_label: 'Upper A',
        day_index: 1,
        exercise_order: 1,
        target_sets: 4,
        target_reps: '6-8',
        target_weight_kg: 85,
        target_duration_minutes: null,
        target_distance_km: null,
        target_intensity: null,
        coaching_notes: 'Pause at chest',
        actual_log: '85x8, 85x8, 85x7',
        logged_at: '2026-12-21T10:00:00Z',
        status: 'completed',
        superset_group: 'SUPERSET_1',
        rest_seconds: 15,
        exercise_name: 'Bench Press',
        exercise_type: 'strength',
        muscle_group: 'chest',
        youtube_url: 'https://youtube.com/watch?v=123',
      },
      {
        id: 'pe-2',
        weekly_plan_id: 'plan-1',
        exercise_id: 'ex-row',
        day_label: 'Upper A',
        day_index: 1,
        exercise_order: 2,
        target_sets: 4,
        target_reps: '8-10',
        target_weight_kg: 70,
        target_duration_minutes: null,
        target_distance_km: null,
        target_intensity: null,
        coaching_notes: 'Strict',
        actual_log: null,
        logged_at: null,
        status: 'active',
        superset_group: 'SUPERSET_1',
        rest_seconds: 90,
        exercise_name: 'Barbell Row',
        exercise_type: 'strength',
        muscle_group: 'back',
        youtube_url: null,
      },
      {
        id: 'pe-3',
        weekly_plan_id: 'plan-1',
        exercise_id: 'ex-run',
        day_label: 'Conditioning',
        day_index: 2,
        exercise_order: 1,
        target_sets: null,
        target_reps: null,
        target_weight_kg: null,
        target_duration_minutes: 30,
        target_distance_km: 5,
        target_intensity: 'Zone 2',
        coaching_notes: 'Easy pace',
        actual_log: '30m, 5.2km, Zone 2',
        logged_at: '2026-12-22T08:30:00Z',
        status: 'completed',
        superset_group: null,
        rest_seconds: null,
        exercise_name: 'Treadmill Run',
        exercise_type: 'cardio',
        muscle_group: null,
        youtube_url: null,
      },
    ],
  }
}

describe('planBuilder helpers', () => {
  it('converts a persisted plan to BuilderDays and round-trips to update payload preserving IDs', () => {
    const plan = makeSamplePlan()
    const days = planToBuilderDays(plan)

    assert.equal(days.length, 2)
    assert.equal(days[0].dayLabel, 'Upper A')
    assert.equal(days[0].exercises.length, 2)
    assert.equal(days[0].exercises[0].plannedExerciseId, 'pe-1')
    assert.equal(days[0].exercises[0].actualLog, '85x8, 85x8, 85x7')
    assert.equal(days[1].exercises[0].exerciseType, 'cardio')

    // Add a brand-new movement to Day 2 without plannedExerciseId
    days[1].exercises.push({
      tempId: 'new-1',
      exerciseId: 'ex-squat',
      exerciseName: 'Squat',
      exerciseType: 'strength',
      muscleGroup: 'legs',
      targetSets: 3,
      targetReps: '5',
      targetWeightKg: 100,
      coachingNotes: 'Deep',
    })

    const updateItems = builderDaysToUpdatePayload(days)
    assert.equal(updateItems.length, 4)
    assert.equal(updateItems[0].id, 'pe-1')
    assert.equal(updateItems[0].superset_group, 'SUPERSET_1')
    assert.equal(updateItems[0].rest_seconds, 15)
    assert.equal(updateItems[1].id, 'pe-2')
    assert.equal(updateItems[2].id, 'pe-3')
    assert.equal(updateItems[2].target_sets, null)
    assert.equal(updateItems[2].target_duration_minutes, 30)
    assert.equal(updateItems[2].target_distance_km, 5)
    assert.equal(updateItems[3].id, undefined)
    assert.equal(updateItems[3].exercise_id, 'ex-squat')
    assert.equal(updateItems[3].target_duration_minutes, null)
  })

  it('builderDaysToCreatePayload strips IDs and keeps cardio vs strength separation clean', () => {
    const days = planToBuilderDays(makeSamplePlan())
    const createItems = builderDaysToCreatePayload(days)
    assert.equal(createItems.length, 3)
    assert.equal('id' in createItems[0], false)
    assert.equal(createItems[2].target_sets, null)
    assert.equal(createItems[2].target_duration_minutes, 30)
  })

  it('moveBlockAcrossDays moves an entire superset intact to another day', () => {
    const days = planToBuilderDays(makeSamplePlan())
    // Block 0 of Day 1 is SUPERSET_1 (pe-1 + pe-2); move it before block 0 of Day 2
    const nextDays = moveBlockAcrossDays(days, 1, 0, 2, 0)

    assert.equal(nextDays[0].exercises.length, 0)
    assert.equal(nextDays[1].exercises.length, 3)
    assert.deepEqual(
      nextDays[1].exercises.map((e) => e.tempId),
      ['pe-1', 'pe-2', 'pe-3']
    )
    assert.equal(nextDays[1].exercises[0].supersetGroup, 'SUPERSET_1')
    assert.equal(nextDays[1].exercises[1].supersetGroup, 'SUPERSET_1')
    assert.equal(nextDays[1].exercises[2].supersetGroup, null)
  })

  it('moveBlockAcrossDays reorders blocks within the same day', () => {
    const days: BuilderDay[] = [
      {
        dayIndex: 1,
        dayLabel: 'Day 1',
        exercises: [
          { tempId: 'a', exerciseId: '1', exerciseName: 'A', targetSets: 3, targetReps: '10', targetWeightKg: 50, coachingNotes: '' },
          { tempId: 'b', exerciseId: '2', exerciseName: 'B', targetSets: 3, targetReps: '10', targetWeightKg: 50, coachingNotes: '' },
          { tempId: 'c', exerciseId: '3', exerciseName: 'C', targetSets: 3, targetReps: '10', targetWeightKg: 50, coachingNotes: '' },
        ],
      },
    ]

    const nextDays = moveBlockAcrossDays(days, 1, 0, 1, 2)
    assert.deepEqual(
      nextDays[0].exercises.map((e) => e.tempId),
      ['b', 'c', 'a']
    )
  })

  it('moveSingleExerciseToDay unlinks from superset and dissolves orphan superset in source day', () => {
    const days = planToBuilderDays(makeSamplePlan())
    const nextDays = moveSingleExerciseToDay(days, 1, 'pe-1', 2)

    // pe-2 alone in Day 1 should have supersetGroup dissolved to null
    assert.equal(nextDays[0].exercises.length, 1)
    assert.equal(nextDays[0].exercises[0].tempId, 'pe-2')
    assert.equal(nextDays[0].exercises[0].supersetGroup, null)

    // pe-1 appended to Day 2 with supersetGroup null and restSeconds preserved
    assert.equal(nextDays[1].exercises.length, 2)
    assert.equal(nextDays[1].exercises[1].tempId, 'pe-1')
    assert.equal(nextDays[1].exercises[1].supersetGroup, null)
    assert.equal(nextDays[1].exercises[1].restSeconds, 15)
  })

  it('computePlanProgress calculates totals, percentage, dayCount, and latest logged timestamp', () => {
    const summary = computePlanProgress(makeSamplePlan())
    assert.deepEqual(summary, {
      total: 3,
      logged: 2,
      percent: 67,
      dayCount: 2,
      lastLoggedAt: '2026-12-22T08:30:00Z',
    })

    const empty = computePlanProgress(null)
    assert.deepEqual(empty, {
      total: 0,
      logged: 0,
      percent: 0,
      dayCount: 0,
      lastLoggedAt: null,
    })
  })

  it('computeDayStats counts exercises, strength sets, cardio, supersets, and logged rows accurately', () => {
    const days = planToBuilderDays(makeSamplePlan())
    assert.deepEqual(computeDayStats(days[0]), {
      exerciseCount: 2,
      totalSets: 8,
      cardioCount: 0,
      supersetCount: 1,
      loggedCount: 1,
    })
    assert.deepEqual(computeDayStats(days[1]), {
      exerciseCount: 1,
      totalSets: 0,
      cardioCount: 1,
      supersetCount: 0,
      loggedCount: 1,
    })
  })

  it('serializeBuilderDraft changes when any editable target changes and stays stable otherwise', () => {
    const days = planToBuilderDays(makeSamplePlan())
    const snap1 = serializeBuilderDraft('2026-12-21', 'upper_lower', days)
    const snap2 = serializeBuilderDraft('2026-12-21', 'upper_lower', planToBuilderDays(makeSamplePlan()))
    assert.equal(snap1, snap2)

    days[0].exercises[0].targetWeightKg = 90
    const snap3 = serializeBuilderDraft('2026-12-21', 'upper_lower', days)
    assert.notEqual(snap1, snap3)
  })

  it('builderDaysToSavedPlanExercises strips logs/IDs and savedPlanToBuilderDays hydrates fresh rows', () => {
    const activeDays = planToBuilderDays(makeSamplePlan())
    const savedPayload = builderDaysToSavedPlanExercises(activeDays)

    assert.equal(savedPayload.length, 3)
    assert.equal('id' in savedPayload[0], false)
    assert.equal('actual_log' in savedPayload[0], false)
    assert.equal(savedPayload[0].superset_group, 'SUPERSET_1')
    assert.equal(savedPayload[0].rest_seconds, 15)
    assert.equal(savedPayload[2].target_sets, null)
    assert.equal(savedPayload[2].target_duration_minutes, 30)
    assert.equal(savedPayload[2].target_intensity, 'Zone 2')

    const savedPlan: SavedPlanWithExercises = {
      id: 'sp-1',
      user_id: 'user-1',
      name: 'Saved Upper/Lower',
      description: 'Reusable collection routine',
      split_type: 'upper_lower',
      visibility: 'private',
      share_slug: null,
      forked_from_id: null,
      metadata: {},
      created_at: '2026-12-22T00:00:00Z',
      updated_at: '2026-12-22T00:00:00Z',
      exercises: savedPayload.map((item, idx) => ({
        id: `spe-${idx + 1}`,
        saved_plan_id: 'sp-1',
        exercise_id: item.exercise_id,
        day_label: item.day_label,
        day_index: item.day_index,
        exercise_order: item.exercise_order,
        target_sets: item.target_sets ?? null,
        target_reps: item.target_reps ?? null,
        target_weight_kg: item.target_weight_kg ?? null,
        target_duration_minutes: item.target_duration_minutes ?? null,
        target_distance_km: item.target_distance_km ?? null,
        target_intensity: item.target_intensity ?? null,
        coaching_notes: item.coaching_notes ?? null,
        superset_group: item.superset_group ?? null,
        rest_seconds: item.rest_seconds ?? null,
        exercise_name: idx === 2 ? 'Treadmill Run' : idx === 1 ? 'Barbell Row' : 'Bench Press',
        exercise_type: idx === 2 ? 'cardio' : 'strength',
        muscle_group: idx === 2 ? null : idx === 1 ? 'back' : 'chest',
        youtube_url: null,
      })),
    }

    const hydrated = savedPlanToBuilderDays(savedPlan)
    assert.equal(hydrated.length, 2)
    assert.equal(hydrated[0].exercises[0].plannedExerciseId, undefined)
    assert.equal(hydrated[0].exercises[0].actualLog, undefined)
    assert.equal(hydrated[0].exercises[0].loggedAt, undefined)
    assert.equal(hydrated[0].exercises[0].supersetGroup, 'SUPERSET_1')
    assert.equal(hydrated[1].exercises[0].exerciseType, 'cardio')
    assert.equal(hydrated[1].exercises[0].targetDurationMinutes, 30)
  })
})
