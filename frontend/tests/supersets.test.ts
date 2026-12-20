import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDayBlocks,
  formatRestSeconds,
  linkBlockWithNext,
  moveDayBlock,
  moveMemberInSuperset,
  normalizeDayOrder,
  parseRestSecondsInput,
  ungroupSuperset,
  unlinkExercise,
  updateExerciseRestSeconds,
  type SupersetExerciseLike,
} from '../src/lib/supersets.ts'

interface TestEx extends SupersetExerciseLike {
  name: string
}

function makeEx(
  id: string,
  name: string,
  exercise_order: number,
  superset_group: string | null = null,
  rest_seconds: number | null = null
): TestEx {
  return { id, name, exercise_order, superset_group, rest_seconds }
}

describe('formatRestSeconds & parseRestSecondsInput', () => {
  it('formats rest seconds into readable labels', () => {
    assert.equal(formatRestSeconds(null), null)
    assert.equal(formatRestSeconds(undefined), null)
    assert.equal(formatRestSeconds(-10), null)
    assert.equal(formatRestSeconds(0), 'No rest')
    assert.equal(formatRestSeconds(30), '30s')
    assert.equal(formatRestSeconds(60), '1m')
    assert.equal(formatRestSeconds(90), '1m 30s')
    assert.equal(formatRestSeconds(120), '2m')
  })

  it('parses valid and invalid rest input strings', () => {
    assert.equal(parseRestSecondsInput(''), null)
    assert.equal(parseRestSecondsInput('   '), null)
    assert.equal(parseRestSecondsInput('0'), 0)
    assert.equal(parseRestSecondsInput('45'), 45)
    assert.equal(parseRestSecondsInput('-5'), null)
    assert.equal(parseRestSecondsInput('abc'), null)
  })
})

describe('buildDayBlocks & normalizeDayOrder', () => {
  it('assigns slot numbers 1, 2A/2B, 3 and pulls non-contiguous members together', () => {
    const items = [
      makeEx('1', 'Squat', 1, null, 120),
      makeEx('2', 'Bench Press', 2, 'SUPERSET_aa', 30),
      makeEx('3', 'Calf Raise', 3, null, 60),
      makeEx('4', 'Barbell Row', 4, 'SUPERSET_aa', 90),
    ]

    const blocks = buildDayBlocks(items)
    assert.equal(blocks.length, 3)

    assert.equal(blocks[0].type, 'single')
    assert.equal(blocks[0].slotNumber, 1)
    assert.equal(blocks[0].exercise.name, 'Squat')

    assert.equal(blocks[1].type, 'superset')
    assert.equal(blocks[1].slotNumber, 2)
    if (blocks[1].type === 'superset') {
      assert.equal(blocks[1].exercises.length, 2)
      assert.equal(blocks[1].exercises[0].subLabel, '2A')
      assert.equal(blocks[1].exercises[0].exercise.name, 'Bench Press')
      assert.equal(blocks[1].exercises[1].subLabel, '2B')
      assert.equal(blocks[1].exercises[1].exercise.name, 'Barbell Row')
    }

    assert.equal(blocks[2].type, 'single')
    assert.equal(blocks[2].slotNumber, 3)
    assert.equal(blocks[2].exercise.name, 'Calf Raise')

    const normalized = normalizeDayOrder(items)
    assert.deepEqual(
      normalized.map((e) => [e.name, e.exercise_order, e.superset_group, e.rest_seconds]),
      [
        ['Squat', 1, null, 120],
        ['Bench Press', 2, 'SUPERSET_aa', 30],
        ['Barbell Row', 3, 'SUPERSET_aa', 90],
        ['Calf Raise', 4, null, 60],
      ]
    )
  })

  it('auto-dissolves single-member orphan supersets while preserving rest_seconds', () => {
    const items = [
      makeEx('1', 'Bench Press', 1, 'SUPERSET_orphan', 90),
      makeEx('2', 'Overhead Press', 2, null, 60),
    ]

    const normalized = normalizeDayOrder(items)
    assert.equal(normalized[0].superset_group, null)
    assert.equal(normalized[0].rest_seconds, 90)
  })
})

describe('superset linking, unlinking, ungrouping & reordering', () => {
  it('links two solo exercises, extends to a triset, and unlinks cleanly while preserving rest_seconds', () => {
    const initial = [
      makeEx('1', 'Bench Press', 1, null, 90),
      makeEx('2', 'Barbell Row', 2, null, 60),
      makeEx('3', 'Lateral Raise', 3, null, 45),
    ]

    // Link block 0 + 1 -> superset
    const linked2 = linkBlockWithNext(initial, 0)
    const groupId = linked2[0].superset_group
    assert.ok(groupId && groupId.startsWith('SUPERSET_'))
    assert.equal(linked2[1].superset_group, groupId)
    assert.equal(linked2[2].superset_group, null)

    // Extend superset (block 0) with block 1 (Lateral Raise) -> 3-exercise superset
    const linked3 = linkBlockWithNext(linked2, 0)
    assert.equal(linked3[0].superset_group, groupId)
    assert.equal(linked3[1].superset_group, groupId)
    assert.equal(linked3[2].superset_group, groupId)

    // Unlink middle exercise (Barbell Row) -> placed right after the superset, remaining 2 stay grouped
    const afterUnlink = unlinkExercise(linked3, '2')
    assert.deepEqual(
      afterUnlink.map((e) => [e.id, e.exercise_order, e.superset_group, e.rest_seconds]),
      [
        ['1', 1, groupId, 90],
        ['3', 2, groupId, 45],
        ['2', 3, null, 60],
      ]
    )

    // Unlink another -> only 1 remains so it auto-dissolves while keeping rest_seconds
    const dissolved = unlinkExercise(afterUnlink, '1')
    assert.deepEqual(
      dissolved.map((e) => [e.id, e.superset_group, e.rest_seconds]),
      [
        ['3', null, 45],
        ['1', null, 90],
        ['2', null, 60],
      ]
    )
  })

  it('ungroups a superset while keeping rest_seconds intact', () => {
    const items = [
      makeEx('1', 'Curl', 1, 'SUPERSET_arms', 15),
      makeEx('2', 'Pushdown', 2, 'SUPERSET_arms', 75),
    ]
    const ungrouped = ungroupSuperset(items, 'SUPERSET_arms')
    assert.deepEqual(
      ungrouped.map((e) => [e.id, e.superset_group, e.rest_seconds]),
      [
        ['1', null, 15],
        ['2', null, 75],
      ]
    )
  })

  it('moves an entire superset block without splitting it', () => {
    const items = [
      makeEx('1', 'Squat', 1, null, 120),
      makeEx('2', 'Curl', 2, 'SUPERSET_arms', 0),
      makeEx('3', 'Pushdown', 3, 'SUPERSET_arms', 60),
      makeEx('4', 'Calf Raise', 4, null, 45),
    ]

    // Move superset (block 1) to block 0 (top of day)
    const moved = moveDayBlock(items, 1, 0)
    assert.deepEqual(
      moved.map((e) => [e.id, e.exercise_order, e.superset_group]),
      [
        ['2', 1, 'SUPERSET_arms'],
        ['3', 2, 'SUPERSET_arms'],
        ['1', 3, null],
        ['4', 4, null],
      ]
    )
  })

  it('reorders members inside a superset and keeps connector & round rest anchored to slots', () => {
    const items = [
      makeEx('1', 'Curl', 1, 'SUPERSET_arms', 30),
      makeEx('2', 'Pushdown', 2, 'SUPERSET_arms', 90),
    ]

    const swapped = moveMemberInSuperset(items, 'SUPERSET_arms', 0, 1)
    assert.deepEqual(
      swapped.map((e) => [e.id, e.exercise_order, e.rest_seconds]),
      [
        ['2', 1, 30], // connector rest stays on slot 0 -> 1
        ['1', 2, 90], // round rest stays on final slot
      ]
    )
  })

  it('updates rest_seconds on both solo and superset exercises', () => {
    const items = [
      makeEx('1', 'Squat', 1, null, null),
      makeEx('2', 'Curl', 2, 'SUPERSET_arms', null),
      makeEx('3', 'Pushdown', 3, 'SUPERSET_arms', null),
    ]

    const withSoloRest = updateExerciseRestSeconds(items, '1', 120)
    assert.equal(withSoloRest[0].rest_seconds, 120)

    const withConnectorRest = updateExerciseRestSeconds(withSoloRest, '2', 0)
    assert.equal(withConnectorRest[1].rest_seconds, 0)

    const cleared = updateExerciseRestSeconds(withConnectorRest, '1', null)
    assert.equal(cleared[0].rest_seconds, null)
  })
})
