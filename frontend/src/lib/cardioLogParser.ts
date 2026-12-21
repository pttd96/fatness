import { normalizeNumberToken } from './setLogParser.ts'

export interface CardioLogDraft {
  durationMinutes: string
  distanceKm: string
  avgHeartRateBpm: string
  intensity: string
}

export const MIN_HEART_RATE_BPM = 30
export const MAX_HEART_RATE_BPM = 250

export interface CardioPlannedDefaults {
  targetDurationMinutes?: number | null
  targetDistanceKm?: number | null
  targetIntensity?: string | null
}

export function isCardioExercise(
  ex: { exercise_type?: string | null } | null | undefined
): boolean {
  return ex?.exercise_type?.toLowerCase() === 'cardio'
}

export function parsePositiveIntInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  return parsed
}

export function parseNonNegativeDecimalInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number.parseFloat(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

export function parseHeartRateInput(raw: string | null | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_HEART_RATE_BPM ||
    parsed > MAX_HEART_RATE_BPM
  ) {
    return null
  }
  return parsed
}

/**
 * Formats planned cardio targets for compact display on Dashboard / Workout headers.
 * Examples:
 * - { duration: 30, distance: 5 } -> "30 min · 5 km"
 * - { duration: 20 } -> "20 min"
 * - { duration: 30, intensity: "Zone 2" } -> "30 min · Zone 2"
 */
export function formatCardioTargetSummary(
  targets: {
    target_duration_minutes?: number | null
    target_distance_km?: number | null
    target_intensity?: string | null
  },
  includeIntensity = true
): string {
  const parts: string[] = []
  if (targets.target_duration_minutes && targets.target_duration_minutes > 0) {
    parts.push(`${targets.target_duration_minutes} min`)
  }
  if (
    targets.target_distance_km !== null &&
    targets.target_distance_km !== undefined &&
    targets.target_distance_km > 0
  ) {
    parts.push(`${normalizeNumberToken(targets.target_distance_km)} km`)
  }
  if (includeIntensity && targets.target_intensity?.trim()) {
    parts.push(targets.target_intensity.trim())
  }
  return parts.length > 0 ? parts.join(' · ') : 'Cardio'
}

/**
 * Serializes cardio log inputs into compact, human-readable format:
 * - "30 min"
 * - "30 min · 5 km"
 * - "30 min · 145 bpm"
 * - "30 min · 5 km · 145 bpm"
 * - "30 min | Zone 2"
 * - "30 min · 5 km · 145 bpm | Incline 12, 5 km/h"
 * Blank duration/distance/intensity inputs fall back to planned defaults ("Blank = as planned").
 * Heart rate is an actual measurement and is only included when explicitly entered.
 */
export function formatCardioLog(
  draft: CardioLogDraft,
  defaults: CardioPlannedDefaults = {}
): string | null {
  const durInput = draft.durationMinutes.trim()
  let resolvedDuration: number | null = null
  if (durInput !== '') {
    const parsed = Number.parseFloat(durInput)
    if (Number.isFinite(parsed) && parsed > 0) {
      resolvedDuration = parsed
    }
  } else if (defaults.targetDurationMinutes && defaults.targetDurationMinutes > 0) {
    resolvedDuration = defaults.targetDurationMinutes
  }

  const distInput = draft.distanceKm.trim()
  let resolvedDistance: number | null = null
  if (distInput !== '') {
    const parsed = Number.parseFloat(distInput)
    if (Number.isFinite(parsed) && parsed >= 0) {
      resolvedDistance = parsed
    }
  } else if (
    defaults.targetDistanceKm !== null &&
    defaults.targetDistanceKm !== undefined &&
    defaults.targetDistanceKm > 0
  ) {
    resolvedDistance = defaults.targetDistanceKm
  }

  const resolvedHr = parseHeartRateInput(draft.avgHeartRateBpm)

  const intensityInput = draft.intensity.trim()
  const resolvedIntensity =
    intensityInput !== '' ? intensityInput : defaults.targetIntensity?.trim() || ''

  const metricParts: string[] = []
  if (resolvedDuration !== null) {
    metricParts.push(`${normalizeNumberToken(resolvedDuration)} min`)
  }
  if (resolvedDistance !== null) {
    metricParts.push(`${normalizeNumberToken(resolvedDistance)} km`)
  }
  if (resolvedHr !== null) {
    metricParts.push(`${resolvedHr} bpm`)
  }

  if (metricParts.length > 0 && resolvedIntensity) {
    return `${metricParts.join(' · ')} | ${resolvedIntensity}`
  }
  if (metricParts.length > 0) {
    return metricParts.join(' · ')
  }
  if (resolvedIntensity) {
    return resolvedIntensity
  }
  return null
}

/**
 * Parses a saved cardio `actual_log` back into structured form fields.
 */
export function parseCardioLog(raw: string | null | undefined): CardioLogDraft | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  const pipeIdx = trimmed.indexOf('|')
  const metricsSide = pipeIdx >= 0 ? trimmed.slice(0, pipeIdx).trim() : trimmed
  const intensitySide = pipeIdx >= 0 ? trimmed.slice(pipeIdx + 1).trim() : ''

  let durationMinutes = ''
  let distanceKm = ''
  let avgHeartRateBpm = ''
  let matchedAnyMetric = false

  const segments = metricsSide
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const seg of segments) {
    const minMatch = seg.match(/^(\d+(?:\.\d+)?)\s*min$/i)
    if (minMatch) {
      durationMinutes = normalizeNumberToken(Number.parseFloat(minMatch[1]))
      matchedAnyMetric = true
      continue
    }
    const kmMatch = seg.match(/^(\d+(?:\.\d+)?)\s*km$/i)
    if (kmMatch) {
      distanceKm = normalizeNumberToken(Number.parseFloat(kmMatch[1]))
      matchedAnyMetric = true
      continue
    }
    const bpmMatch = seg.match(/^(\d+)\s*bpm$/i)
    if (bpmMatch) {
      const parsedHr = parseHeartRateInput(bpmMatch[1])
      if (parsedHr !== null) {
        avgHeartRateBpm = String(parsedHr)
        matchedAnyMetric = true
      }
      continue
    }
  }

  if (matchedAnyMetric) {
    return {
      durationMinutes,
      distanceKm,
      avgHeartRateBpm,
      intensity: intensitySide,
    }
  }

  // Intensity/notes-only log (e.g. "Zone 2")
  if (pipeIdx < 0) {
    return {
      durationMinutes: '',
      distanceKm: '',
      avgHeartRateBpm: '',
      intensity: trimmed,
    }
  }

  return null
}

/**
 * Hydrates initial Workout UI inputs from a saved cardio actual_log,
 * or returns blank inputs so planned target placeholders show.
 */
export function buildInitialCardioDraft(actualLog: string | null | undefined): CardioLogDraft {
  const parsed = parseCardioLog(actualLog)
  if (parsed) return parsed
  return {
    durationMinutes: '',
    distanceKm: '',
    avgHeartRateBpm: '',
    intensity: '',
  }
}
