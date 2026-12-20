export interface SupersetExerciseLike {
  id: string
  exercise_order?: number
  superset_group?: string | null
  rest_seconds?: number | null
}

export interface SupersetMemberBlock<T extends SupersetExerciseLike> {
  exercise: T
  subLabel: string
  memberIndex: number
  flatIndex: number
}

export type DayBlock<T extends SupersetExerciseLike> =
  | {
      type: 'single'
      slotNumber: number
      blockIndex: number
      exercise: T
      flatIndex: number
    }
  | {
      type: 'superset'
      slotNumber: number
      blockIndex: number
      groupId: string
      exercises: SupersetMemberBlock<T>[]
    }

function cleanGroupId(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function generateSupersetGroupId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `SUPERSET_${crypto.randomUUID().slice(0, 8)}`
  }
  const randomPart = Math.random().toString(36).slice(2, 10)
  return `SUPERSET_${randomPart}`
}

export function parseRestSecondsInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

export function formatRestSeconds(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return null
  }
  const rounded = Math.round(seconds)
  if (rounded === 0) return 'No rest'
  if (rounded < 60) return `${rounded}s`
  const mins = Math.floor(rounded / 60)
  const rem = rounded % 60
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`
}

function sortByExerciseOrder<T extends SupersetExerciseLike>(exercises: T[]): T[] {
  return exercises
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const orderDiff = (a.item.exercise_order ?? a.idx + 1) - (b.item.exercise_order ?? b.idx + 1)
      return orderDiff !== 0 ? orderDiff : a.idx - b.idx
    })
    .map(({ item }) => item)
}

function memberLetter(index: number): string {
  // 0 -> A, 1 -> B, ..., 25 -> Z, 26 -> AA
  let n = index
  let label = ''
  do {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return label
}

/**
 * Groups a day's exercises into ordered visual blocks (`single` or `superset`).
 * - Always respects `exercise_order ASC`.
 * - Non-contiguous items sharing the same `superset_group` are defensively pulled
 *   together at the first occurrence's slot so a superset never splits visually.
 * - Any `superset_group` with fewer than 2 members is rendered as a normal solo exercise.
 * - Assigns clear slot labels (`1`, `2A`, `2B`, `3`).
 */
export function buildDayBlocks<T extends SupersetExerciseLike>(exercises: T[]): DayBlock<T>[] {
  const sorted = sortByExerciseOrder(exercises)

  const groupMembers = new Map<string, T[]>()
  for (const ex of sorted) {
    const gid = cleanGroupId(ex.superset_group)
    if (!gid) continue
    const list = groupMembers.get(gid) || []
    list.push(ex)
    groupMembers.set(gid, list)
  }

  const emittedGroups = new Set<string>()
  const blocks: DayBlock<T>[] = []
  let slotNumber = 1
  let flatIndex = 0

  for (const ex of sorted) {
    const gid = cleanGroupId(ex.superset_group)
    if (gid && (groupMembers.get(gid)?.length ?? 0) >= 2) {
      if (emittedGroups.has(gid)) continue
      emittedGroups.add(gid)
      const members = groupMembers.get(gid)!
      const blockIndex = blocks.length
      const memberBlocks: SupersetMemberBlock<T>[] = members.map((member, memberIndex) => ({
        exercise: member,
        subLabel: `${slotNumber}${memberLetter(memberIndex)}`,
        memberIndex,
        flatIndex: flatIndex++,
      }))
      blocks.push({
        type: 'superset',
        slotNumber,
        blockIndex,
        groupId: gid,
        exercises: memberBlocks,
      })
      slotNumber++
    } else {
      const blockIndex = blocks.length
      blocks.push({
        type: 'single',
        slotNumber,
        blockIndex,
        exercise: ex,
        flatIndex: flatIndex++,
      })
      slotNumber++
    }
  }

  return blocks
}

/**
 * Normalizes a day's exercise list so that:
 * - Superset members are strictly contiguous in `exercise_order`
 * - Orphan (<2 member) superset groups have `superset_group` cleared to `null`
 *   while preserving `rest_seconds` (since solo exercises also support rest time)
 * - `exercise_order` is sequentially re-indexed from 1..N
 */
export function normalizeDayOrder<T extends SupersetExerciseLike>(exercises: T[]): T[] {
  const blocks = buildDayBlocks(exercises)
  const flattened: T[] = []
  let order = 1

  for (const block of blocks) {
    if (block.type === 'single') {
      flattened.push({
        ...block.exercise,
        exercise_order: order++,
        superset_group: null,
      })
    } else {
      for (const m of block.exercises) {
        flattened.push({
          ...m.exercise,
          exercise_order: order++,
          superset_group: block.groupId,
        })
      }
    }
  }

  return flattened
}

/**
 * Links block at `blockIndex` with the immediately following block (`blockIndex + 1`):
 * - solo + solo -> creates a new SUPERSET_<id>
 * - superset + solo -> adds solo to the superset
 * - solo + superset -> adds solo to the superset (preserving order)
 * - superset + superset -> merges both into the first superset's group ID
 */
export function linkBlockWithNext<T extends SupersetExerciseLike>(
  exercises: T[],
  blockIndex: number
): T[] {
  const blocks = buildDayBlocks(exercises)
  if (blockIndex < 0 || blockIndex >= blocks.length - 1) {
    return normalizeDayOrder(exercises)
  }

  const current = blocks[blockIndex]
  const next = blocks[blockIndex + 1]

  const targetGroupId =
    current.type === 'superset'
      ? current.groupId
      : next.type === 'superset'
      ? next.groupId
      : generateSupersetGroupId()

  const idsToLink = new Set<string>()
  if (current.type === 'single') {
    idsToLink.add(current.exercise.id)
  } else {
    current.exercises.forEach((m) => idsToLink.add(m.exercise.id))
  }
  if (next.type === 'single') {
    idsToLink.add(next.exercise.id)
  } else {
    next.exercises.forEach((m) => idsToLink.add(m.exercise.id))
  }

  const normalized = normalizeDayOrder(exercises).map((ex) =>
    idsToLink.has(ex.id) ? { ...ex, superset_group: targetGroupId } : ex
  )

  return normalizeDayOrder(normalized)
}

/**
 * Removes a single exercise from its superset, placing it immediately after
 * its former superset block so remaining members stay contiguous.
 * Preserves `rest_seconds` and auto-dissolves the superset if <2 members remain.
 */
export function unlinkExercise<T extends SupersetExerciseLike>(
  exercises: T[],
  exerciseId: string
): T[] {
  const blocks = buildDayBlocks(exercises)
  const rebuilt: T[] = []

  for (const block of blocks) {
    if (block.type === 'single') {
      rebuilt.push(block.exercise)
    } else {
      const targetMember = block.exercises.find((m) => m.exercise.id === exerciseId)
      if (!targetMember) {
        block.exercises.forEach((m) => rebuilt.push(m.exercise))
      } else {
        const remaining = block.exercises
          .filter((m) => m.exercise.id !== exerciseId)
          .map((m) => m.exercise)
        const dissolveRemaining = remaining.length < 2
        for (const rem of remaining) {
          rebuilt.push({
            ...rem,
            superset_group: dissolveRemaining ? null : block.groupId,
          })
        }
        rebuilt.push({
          ...targetMember.exercise,
          superset_group: null,
        })
      }
    }
  }

  return rebuilt.map((ex, idx) => ({
    ...ex,
    exercise_order: idx + 1,
  }))
}

/**
 * Dissolves an entire superset into solo exercises in place, preserving `rest_seconds`.
 */
export function ungroupSuperset<T extends SupersetExerciseLike>(
  exercises: T[],
  groupId: string
): T[] {
  const updated = normalizeDayOrder(exercises).map((ex) =>
    cleanGroupId(ex.superset_group) === groupId ? { ...ex, superset_group: null } : ex
  )
  return normalizeDayOrder(updated)
}

/**
 * Moves an entire block (solo exercise OR whole superset) from `fromBlockIndex` to `toBlockIndex`.
 * Never splits a superset in half.
 */
export function moveDayBlock<T extends SupersetExerciseLike>(
  exercises: T[],
  fromBlockIndex: number,
  toBlockIndex: number
): T[] {
  const blocks = buildDayBlocks(exercises)
  if (
    fromBlockIndex < 0 ||
    fromBlockIndex >= blocks.length ||
    toBlockIndex < 0 ||
    toBlockIndex >= blocks.length ||
    fromBlockIndex === toBlockIndex
  ) {
    return normalizeDayOrder(exercises)
  }

  const reorderedBlocks = blocks.slice()
  const [moved] = reorderedBlocks.splice(fromBlockIndex, 1)
  reorderedBlocks.splice(toBlockIndex, 0, moved)

  const flattened: T[] = []
  let order = 1
  for (const block of reorderedBlocks) {
    if (block.type === 'single') {
      flattened.push({
        ...block.exercise,
        exercise_order: order++,
        superset_group: null,
      })
    } else {
      for (const m of block.exercises) {
        flattened.push({
          ...m.exercise,
          exercise_order: order++,
          superset_group: block.groupId,
        })
      }
    }
  }

  return flattened
}

/**
 * Reorders members inside a superset (e.g. swapping 2A <-> 2B) while keeping
 * positional `rest_seconds` anchored to the connector & round-end slots so
 * between-exercise connector rest isn't lost on swap.
 */
export function moveMemberInSuperset<T extends SupersetExerciseLike>(
  exercises: T[],
  groupId: string,
  fromMemberIdx: number,
  toMemberIdx: number
): T[] {
  const blocks = buildDayBlocks(exercises)
  const flattened: T[] = []
  let order = 1

  for (const block of blocks) {
    if (block.type === 'single') {
      flattened.push({
        ...block.exercise,
        exercise_order: order++,
        superset_group: null,
      })
      continue
    }

    if (block.groupId !== groupId) {
      for (const m of block.exercises) {
        flattened.push({
          ...m.exercise,
          exercise_order: order++,
          superset_group: block.groupId,
        })
      }
      continue
    }

    const members = block.exercises.map((m) => m.exercise)
    if (
      fromMemberIdx < 0 ||
      fromMemberIdx >= members.length ||
      toMemberIdx < 0 ||
      toMemberIdx >= members.length ||
      fromMemberIdx === toMemberIdx
    ) {
      for (const member of members) {
        flattened.push({
          ...member,
          exercise_order: order++,
          superset_group: block.groupId,
        })
      }
      continue
    }

    // Preserve positional rest_seconds (connector slots + round-end slot)
    const slotRests = members.map((m) => m.rest_seconds ?? null)
    const reordered = members.slice()
    const [moved] = reordered.splice(fromMemberIdx, 1)
    reordered.splice(toMemberIdx, 0, moved)

    reordered.forEach((member, idx) => {
      flattened.push({
        ...member,
        exercise_order: order++,
        superset_group: block.groupId,
        rest_seconds: slotRests[idx],
      })
    })
  }

  return flattened
}

/**
 * Updates `rest_seconds` on any exercise (solo or superset member).
 */
export function updateExerciseRestSeconds<T extends SupersetExerciseLike>(
  exercises: T[],
  exerciseId: string,
  restSeconds: number | null
): T[] {
  const sanitized =
    restSeconds === null || !Number.isFinite(restSeconds) || restSeconds < 0
      ? null
      : Math.round(restSeconds)

  return normalizeDayOrder(
    exercises.map((ex) => (ex.id === exerciseId ? { ...ex, rest_seconds: sanitized } : ex))
  )
}
