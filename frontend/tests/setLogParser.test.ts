import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildInitialSetRows,
  formatSetLog,
  normalizeNumberToken,
  parseSetLog,
  resolveDefaultReps,
  resolveDefaultWeight,
  type PlannedDefaults,
  type SetRowDraft,
} from '../src/lib/setLogParser.ts'

describe('resolveDefaultReps & resolveDefaultWeight', () => {
  it('extracts lower bound from rep ranges and single numbers', () => {
    assert.equal(resolveDefaultReps('8-10'), 8)
    assert.equal(resolveDefaultReps('12-15'), 12)
    assert.equal(resolveDefaultReps('10'), 10)
    assert.equal(resolveDefaultReps(' 6 '), 6)
    assert.equal(resolveDefaultReps(null), 10)
    assert.equal(resolveDefaultReps('AMRAP'), 10)
  })

  it('resolves non-negative planned weight with 0 fallback', () => {
    assert.equal(resolveDefaultWeight(50), 50)
    assert.equal(resolveDefaultWeight(82.5), 82.5)
    assert.equal(resolveDefaultWeight(0), 0)
    assert.equal(resolveDefaultWeight(null), 0)
    assert.equal(resolveDefaultWeight(-5), 0)
  })

  it('normalizes trailing decimal zeros', () => {
    assert.equal(normalizeNumberToken(50.0), '50')
    assert.equal(normalizeNumberToken(82.5), '82.5')
    assert.equal(normalizeNumberToken(12.25), '12.25')
  })
})

describe('formatSetLog', () => {
  const baseDefaults: PlannedDefaults = {
    targetSets: 3,
    targetReps: '10',
    targetWeightKg: 50,
  }

  it('formats uniform sets cleanly as "<sets>x<reps>x<weight>"', () => {
    const rows: SetRowDraft[] = [
      { reps: '10', weightKg: '50' },
      { reps: '10', weightKg: '50' },
      { reps: '10', weightKg: '50' },
    ]
    assert.equal(formatSetLog(rows, baseDefaults), '3x10x50')
  })

  it('formats varying reps and weights as "<sets>x<r1-r2-r3>x<w1-w2-w3>"', () => {
    const rows: SetRowDraft[] = [
      { reps: '10', weightKg: '50' },
      { reps: '8', weightKg: '40' },
      { reps: '6', weightKg: '35' },
    ]
    assert.equal(formatSetLog(rows, baseDefaults), '3x10-8-6x50-40-35')
  })

  it('compresses only the uniform dimension when mixed', () => {
    const varyingRepsUniformWeight: SetRowDraft[] = [
      { reps: '10', weightKg: '50' },
      { reps: '8', weightKg: '50' },
      { reps: '6', weightKg: '50' },
    ]
    assert.equal(formatSetLog(varyingRepsUniformWeight, baseDefaults), '3x10-8-6x50')

    const uniformRepsVaryingWeight: SetRowDraft[] = [
      { reps: '10', weightKg: '50' },
      { reps: '10', weightKg: '55' },
      { reps: '10', weightKg: '60' },
    ]
    assert.equal(formatSetLog(uniformRepsVaryingWeight, baseDefaults), '3x10x50-55-60')
  })

  it('presumes planned targets when inputs are left blank', () => {
    const untouched: SetRowDraft[] = [
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
    ]
    assert.equal(formatSetLog(untouched, baseDefaults), '3x10x50')

    const rangeDefaults: PlannedDefaults = {
      targetSets: 3,
      targetReps: '8-10',
      targetWeightKg: 80,
    }
    assert.equal(formatSetLog(untouched, rangeDefaults), '3x8x80')
  })

  it('handles extra sets added and sets removed', () => {
    const fourSets: SetRowDraft[] = [
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '8', weightKg: '45' },
    ]
    assert.equal(formatSetLog(fourSets, baseDefaults), '4x10-10-10-8x50-50-50-45')

    const twoSets: SetRowDraft[] = [
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
    ]
    assert.equal(formatSetLog(twoSets, baseDefaults), '2x10x50')
  })

  it('supports decimal weights and bodyweight (0kg)', () => {
    const decimalRows: SetRowDraft[] = [
      { reps: '8', weightKg: '80.0' },
      { reps: '8', weightKg: '82.5' },
    ]
    assert.equal(formatSetLog(decimalRows, baseDefaults), '2x8x80-82.5')

    const bwDefaults: PlannedDefaults = {
      targetSets: 3,
      targetReps: '12',
      targetWeightKg: null,
    }
    assert.equal(
      formatSetLog(
        [
          { reps: '', weightKg: '' },
          { reps: '', weightKg: '' },
          { reps: '', weightKg: '' },
        ],
        bwDefaults
      ),
      '3x12x0'
    )
  })
})

describe('parseSetLog', () => {
  it('parses uniform compact string', () => {
    assert.deepEqual(parseSetLog('3x10x50'), [
      { reps: 10, weightKg: 50 },
      { reps: 10, weightKg: 50 },
      { reps: 10, weightKg: 50 },
    ])
  })

  it('parses varying reps and weights', () => {
    assert.deepEqual(parseSetLog('3x10-8-6x50-40-35'), [
      { reps: 10, weightKg: 50 },
      { reps: 8, weightKg: 40 },
      { reps: 6, weightKg: 35 },
    ])
  })

  it('parses mixed uniform/varying, decimals, single set, and uppercase X', () => {
    assert.deepEqual(parseSetLog('3x10-8-6x50'), [
      { reps: 10, weightKg: 50 },
      { reps: 8, weightKg: 50 },
      { reps: 6, weightKg: 50 },
    ])
    assert.deepEqual(parseSetLog('2X8X80-82.5'), [
      { reps: 8, weightKg: 80 },
      { reps: 8, weightKg: 82.5 },
    ])
    assert.deepEqual(parseSetLog('1x5x100'), [{ reps: 5, weightKg: 100 }])
    assert.deepEqual(parseSetLog('3x12x0'), [
      { reps: 12, weightKg: 0 },
      { reps: 12, weightKg: 0 },
      { reps: 12, weightKg: 0 },
    ])
  })

  it('round-trips formatSetLog -> parseSetLog accurately', () => {
    const defaults: PlannedDefaults = { targetSets: 3, targetReps: '10', targetWeightKg: 50 }
    const rows: SetRowDraft[] = [
      { reps: '12', weightKg: '42.5' },
      { reps: '10', weightKg: '45' },
      { reps: '8', weightKg: '47.5' },
    ]
    const formatted = formatSetLog(rows, defaults)
    assert.equal(formatted, '3x12-10-8x42.5-45-47.5')
    assert.deepEqual(parseSetLog(formatted), [
      { reps: 12, weightKg: 42.5 },
      { reps: 10, weightKg: 45 },
      { reps: 8, weightKg: 47.5 },
    ])
  })

  it('returns null for malformed or legacy free-text logs', () => {
    assert.equal(parseSetLog(null), null)
    assert.equal(parseSetLog(undefined), null)
    assert.equal(parseSetLog(''), null)
    assert.equal(parseSetLog('   '), null)
    assert.equal(parseSetLog('3x10'), null)
    assert.equal(parseSetLog('0x10x50'), null)
    assert.equal(parseSetLog('3x10-8x50'), null)
    assert.equal(parseSetLog('3x10x50-40'), null)
    assert.equal(parseSetLog('-3x10x50'), null)
    assert.equal(parseSetLog('3x10.5x50'), null)
    assert.equal(parseSetLog('4x8 @ 82.5kg, felt easy'), null)
    assert.equal(parseSetLog('Set 1: 10x80kg, Set 2: 9x80kg'), null)
  })
})

describe('buildInitialSetRows', () => {
  const defaults: PlannedDefaults = {
    targetSets: 4,
    targetReps: '8-10',
    targetWeightKg: 80,
  }

  it('hydrates draft rows when actual_log is valid compact format', () => {
    assert.deepEqual(buildInitialSetRows('3x10-8-6x50-40-35', defaults), [
      { reps: '10', weightKg: '50' },
      { reps: '8', weightKg: '40' },
      { reps: '6', weightKg: '35' },
    ])
  })

  it('generates target_sets blank draft rows when actual_log is null or legacy text', () => {
    assert.deepEqual(buildInitialSetRows(null, defaults), [
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
    ])
    assert.deepEqual(buildInitialSetRows('4x8 @ 82.5kg, felt easy', defaults), [
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
      { reps: '', weightKg: '' },
    ])
  })
})
