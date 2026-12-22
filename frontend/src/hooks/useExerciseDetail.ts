import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { MOCK_EXERCISES } from '../lib/mockData'
import type { Exercise } from '../types'

export interface UseExerciseDetailResult {
  exercise: Partial<Exercise> | null
  hasFullRecord: boolean
  loading: boolean
  error: string | null
  refetch: () => void
}

/**
 * Fetches fresh exercise details via `GET /exercises/{id}` while optionally
 * displaying an `initialExercise` snapshot immediately for zero-flicker modal opens.
 */
export function useExerciseDetail(
  exerciseId: string | null | undefined,
  initialExercise?: Partial<Exercise> | null
): UseExerciseDetailResult {
  const initialRef = useRef<Partial<Exercise> | null>(initialExercise ?? null)
  initialRef.current = initialExercise ?? null

  const [exercise, setExercise] = useState<Partial<Exercise> | null>(
    exerciseId ? initialExercise ?? null : null
  )
  const [hasFullRecord, setHasFullRecord] = useState(false)
  const [loading, setLoading] = useState(Boolean(exerciseId))
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const refetch = useCallback(() => {
    setReloadToken((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!exerciseId) {
      setExercise(null)
      setHasFullRecord(false)
      setLoading(false)
      setError(null)
      return
    }

    let cancelled = false
    const seed = initialRef.current
    setExercise(seed ?? null)
    setHasFullRecord(false)
    setLoading(true)
    setError(null)

    async function load() {
      try {
        const fetched = await api.exercises.get(exerciseId!)
        if (!cancelled) {
          setExercise(fetched)
          setHasFullRecord(true)
          setError(null)
        }
      } catch (err: any) {
        if (cancelled) return

        // Graceful fallback when running with mock catalog data
        const mockMatch = MOCK_EXERCISES.find((item) => item.id === exerciseId)
        if (mockMatch) {
          setExercise(mockMatch)
          setHasFullRecord(true)
          setError(null)
        } else {
          setError(err?.message || 'Unable to load exercise details.')
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    load()

    return () => {
      cancelled = true
    }
  }, [exerciseId, reloadToken])

  return {
    exercise,
    hasFullRecord,
    loading,
    error,
    refetch,
  }
}
