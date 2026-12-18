export interface ParsedSet {
  reps: number
  weightKg: number
}

export interface SetRowDraft {
  reps: string
  weightKg: string
}

export interface PlannedDefaults {
  targetSets: number | null
  targetReps: string | null
  targetWeightKg: number | null
}

/**
 * Extracts a clean positive integer rep count from planned target_reps.
 * For ranges such as "8-10", resolves to the lower bound (8) so it never
 * collides with the "-" per-set separator in the compact log string.
 */
export function resolveDefaultReps(targetReps: string | null | undefined): number {
  if (!targetReps) return 10
  const match = targetReps.trim().match(/\d+/)
  if (!match) return 10
  const parsed = Number.parseInt(match[0], 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10
}

/**
 * Resolves the planned target weight (non-negative number; 0 for bodyweight/null).
 */
export function resolveDefaultWeight(targetWeightKg: number | null | undefined): number {
  if (targetWeightKg == null || !Number.isFinite(targetWeightKg) || targetWeightKg < 0) {
    return 0
  }
  return targetWeightKg
}

/**
 * Formats a numeric value without unnecessary trailing decimal zeros (e.g. 50.0 -> "50", 82.5 -> "82.5").
 */
export function normalizeNumberToken(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0'
  // Round to 4 decimals to eliminate floating-point noise while keeping fractional plates like 1.25/2.5
  const rounded = Math.round(value * 10000) / 10000
  return String(rounded)
}

/**
 * Serializes UI set rows into compact format "<sets>x<reps>x<weights>".
 * - Blank inputs fall back to the exercise's planned defaults.
 * - Uniform reps across all sets compress to a single token (e.g. "10").
 * - Varying reps join with "-" (e.g. "10-8-6").
 * - Same compression applies to weights (e.g. "50" vs "50-40-35").
 */
export function formatSetLog(rows: SetRowDraft[], defaults: PlannedDefaults): string {
  const defaultReps = resolveDefaultReps(defaults.targetReps)
  const defaultWeight = resolveDefaultWeight(defaults.targetWeightKg)

  const effectiveRows: SetRowDraft[] =
    rows.length > 0
      ? rows
      : Array.from({ length: Math.max(1, defaults.targetSets ?? 3) }, () => ({
          reps: '',
          weightKg: '',
        }))

  const resolvedReps: string[] = []
  const resolvedWeights: string[] = []

  for (const row of effectiveRows) {
    const rawReps = row.reps.trim()
    let repsNum = defaultReps
    if (rawReps !== '') {
      const parsed = Number.parseInt(rawReps, 10)
      if (Number.isFinite(parsed) && parsed >= 0) {
        repsNum = parsed
      }
    }
    resolvedReps.push(String(repsNum))

    const rawWeight = row.weightKg.trim()
    let weightNum = defaultWeight
    if (rawWeight !== '') {
      const parsed = Number.parseFloat(rawWeight)
      if (Number.isFinite(parsed) && parsed >= 0) {
        weightNum = parsed
      }
    }
    resolvedWeights.push(normalizeNumberToken(weightNum))
  }

  const allSameReps = resolvedReps.every((r) => r === resolvedReps[0])
  const allSameWeights = resolvedWeights.every((w) => w === resolvedWeights[0])

  const repsPart = allSameReps ? resolvedReps[0] : resolvedReps.join('-')
  const weightsPart = allSameWeights ? resolvedWeights[0] : resolvedWeights.join('-')

  return `${effectiveRows.length}x${repsPart}x${weightsPart}`
}

const NON_NEGATIVE_INT_RE = /^\d+$/
const NON_NEGATIVE_NUM_RE = /^\d+(?:\.\d+)?$/

/**
 * Parses compact format "<sets>x<reps>x<weights>" into an array of ParsedSet entries.
 * Returns null if the string is empty, malformed, or a legacy free-text remark.
 */
export function parseSetLog(raw: string | null | undefined): ParsedSet[] | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  const parts = trimmed.split(/[xX]/)
  if (parts.length !== 3) return null

  const [setsStr, repsStr, weightsStr] = parts.map((p) => p.trim())
  if (!setsStr || !repsStr || !weightsStr) return null
  if (!NON_NEGATIVE_INT_RE.test(setsStr)) return null

  const numSets = Number.parseInt(setsStr, 10)
  if (!Number.isFinite(numSets) || numSets < 1) return null

  const repTokens = repsStr.split('-')
  if (repTokens.length !== 1 && repTokens.length !== numSets) return null

  const parsedReps: number[] = []
  for (const token of repTokens) {
    if (!NON_NEGATIVE_INT_RE.test(token)) return null
    parsedReps.push(Number.parseInt(token, 10))
  }

  const weightTokens = weightsStr.split('-')
  if (weightTokens.length !== 1 && weightTokens.length !== numSets) return null

  const parsedWeights: number[] = []
  for (const token of weightTokens) {
    if (!NON_NEGATIVE_NUM_RE.test(token)) return null
    const val = Number.parseFloat(token)
    if (!Number.isFinite(val)) return null
    parsedWeights.push(val)
  }

  const result: ParsedSet[] = []
  for (let i = 0; i < numSets; i++) {
    result.push({
      reps: parsedReps.length === 1 ? parsedReps[0] : parsedReps[i],
      weightKg: parsedWeights.length === 1 ? parsedWeights[0] : parsedWeights[i],
    })
  }

  return result
}

/**
 * Hydrates initial UI draft rows from a saved compact actual_log if valid,
 * or generates blank rows matching target_sets so planned placeholders show.
 */
export function buildInitialSetRows(
  actualLog: string | null | undefined,
  defaults: PlannedDefaults
): SetRowDraft[] {
  const parsed = parseSetLog(actualLog)
  if (parsed && parsed.length > 0) {
    return parsed.map((s) => ({
      reps: String(s.reps),
      weightKg: normalizeNumberToken(s.weightKg),
    }))
  }

  const count = Math.max(1, defaults.targetSets ?? 3)
  return Array.from({ length: count }, () => ({
    reps: '',
    weightKg: '',
  }))
}
