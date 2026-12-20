import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Dumbbell,
  Layers,
  Link2,
  Plus,
  Search,
  Trash2,
  Unlink,
  Users,
  Wand2,
} from 'lucide-react'
import { api } from '../lib/api'
import { ExerciseCombobox } from '../components/ExerciseCombobox'
import { SupersetConnector } from '../components/SupersetConnector'
import {
  buildDayBlocks,
  linkBlockWithNext,
  moveDayBlock,
  moveMemberInSuperset,
  normalizeDayOrder,
  parseRestSecondsInput,
  ungroupSuperset,
  unlinkExercise,
  updateExerciseRestSeconds,
  type SupersetExerciseLike,
} from '../lib/supersets'
import { MOCK_EXERCISES } from '../lib/mockData'
import type {
  ClientLookupResponse,
  CreatePlannedExerciseInput,
  Exercise,
  ExerciseType,
  SplitType,
} from '../types'
import {
  parseNonNegativeDecimalInput,
  parsePositiveIntInput,
} from '../lib/cardioLogParser'
import { useAuth } from '../hooks/useAuth'

interface BuilderExercise {
  tempId: string
  exerciseId: string
  exerciseName: string
  exerciseType?: ExerciseType
  muscleGroup?: string | null
  targetSets: number
  targetReps: string
  targetWeightKg: number
  targetDurationMinutes?: number | null
  targetDistanceKm?: number | null
  targetIntensity?: string
  coachingNotes: string
  supersetGroup?: string | null
  restSeconds?: number | null
}

interface BuilderDay {
  dayIndex: number
  dayLabel: string
  exercises: BuilderExercise[]
}

interface BuilderSupersetAdapter extends SupersetExerciseLike {
  raw: BuilderExercise
}

function toSupersetAdapters(exercises: BuilderExercise[]): BuilderSupersetAdapter[] {
  return exercises.map((ex, idx) => ({
    id: ex.tempId,
    exercise_order: idx + 1,
    superset_group: ex.supersetGroup ?? null,
    rest_seconds: ex.restSeconds ?? null,
    raw: ex,
  }))
}

function fromSupersetAdapters(adapters: BuilderSupersetAdapter[]): BuilderExercise[] {
  return adapters.map((a) => ({
    ...a.raw,
    supersetGroup: a.superset_group ?? null,
    restSeconds: a.rest_seconds ?? null,
  }))
}

const SPLIT_TEMPLATES: Record<SplitType, BuilderDay[]> = {
  push_pull_legs: [
    {
      dayIndex: 1,
      dayLabel: 'Push Day (Chest / Shoulders / Triceps)',
      exercises: [
        { tempId: '1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '8-10', targetWeightKg: 80, coachingNotes: 'RPE 8' },
        { tempId: '1-2', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 3, targetReps: '8', targetWeightKg: 50, coachingNotes: 'Strict press' },
        { tempId: '1-3', exerciseId: 'e4', exerciseName: 'Lateral Raise', muscleGroup: 'shoulders', targetSets: 4, targetReps: '12-15', targetWeightKg: 12, coachingNotes: 'Lead with elbows' },
        { tempId: '1-4', exerciseId: 'e9', exerciseName: 'Tricep Pushdown', muscleGroup: 'arms', targetSets: 3, targetReps: '12', targetWeightKg: 30, coachingNotes: 'Full lockout' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Pull Day (Back / Biceps)',
      exercises: [
        { tempId: '2-1', exerciseId: 'e8', exerciseName: 'Pull-Ups', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 0, coachingNotes: 'Chest to bar' },
        { tempId: '2-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 70, coachingNotes: 'Pull to sternum' },
        { tempId: '2-3', exerciseId: 'e10', exerciseName: 'Barbell Curl', muscleGroup: 'arms', targetSets: 3, targetReps: '10-12', targetWeightKg: 35, coachingNotes: 'No hip swing' },
      ],
    },
    {
      dayIndex: 3,
      dayLabel: 'Leg Day (Quads / Hamstrings / Calves)',
      exercises: [
        { tempId: '3-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 4, targetReps: '6-8', targetWeightKg: 110, coachingNotes: 'Deep knee bend' },
        { tempId: '3-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 4, targetReps: '8-10', targetWeightKg: 90, coachingNotes: 'Hamstring stretch' },
      ],
    },
  ],
  upper_lower: [
    {
      dayIndex: 1,
      dayLabel: 'Upper Body A',
      exercises: [
        { tempId: 'u1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '6-8', targetWeightKg: 85, coachingNotes: 'Heavy focus' },
        { tempId: 'u1-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8', targetWeightKg: 75, coachingNotes: 'Strict form' },
        { tempId: 'u1-3', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 3, targetReps: '8', targetWeightKg: 50, coachingNotes: 'Explosive drive' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Lower Body A',
      exercises: [
        { tempId: 'l1-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 4, targetReps: '6-8', targetWeightKg: 115, coachingNotes: 'Power out of the hole' },
        { tempId: 'l1-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 3, targetReps: '8-10', targetWeightKg: 95, coachingNotes: 'Hinge back' },
      ],
    },
  ],
  bro_split: [
    {
      dayIndex: 1,
      dayLabel: 'Chest Day',
      exercises: [
        { tempId: 'b1-1', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '8', targetWeightKg: 85, coachingNotes: 'Primary compound' },
        { tempId: 'b1-2', exerciseId: 'e2', exerciseName: 'Incline Bench Press', muscleGroup: 'chest', targetSets: 4, targetReps: '10', targetWeightKg: 30, coachingNotes: 'Upper chest squeeze' },
      ],
    },
    {
      dayIndex: 2,
      dayLabel: 'Back Day',
      exercises: [
        { tempId: 'b2-1', exerciseId: 'e8', exerciseName: 'Pull-Ups', muscleGroup: 'back', targetSets: 4, targetReps: '10', targetWeightKg: 0, coachingNotes: 'Wide grip' },
        { tempId: 'b2-2', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 4, targetReps: '8-10', targetWeightKg: 75, coachingNotes: 'Thick back focus' },
      ],
    },
    {
      dayIndex: 3,
      dayLabel: 'Shoulder Day',
      exercises: [
        { tempId: 'b3-1', exerciseId: 'e3', exerciseName: 'Overhead Press', muscleGroup: 'shoulders', targetSets: 4, targetReps: '8', targetWeightKg: 52.5, coachingNotes: 'Lockout hard' },
        { tempId: 'b3-2', exerciseId: 'e4', exerciseName: 'Lateral Raise', muscleGroup: 'shoulders', targetSets: 5, targetReps: '15', targetWeightKg: 12, coachingNotes: 'Burnout sets' },
      ],
    },
    {
      dayIndex: 4,
      dayLabel: 'Leg Day',
      exercises: [
        { tempId: 'b4-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 5, targetReps: '5', targetWeightKg: 120, coachingNotes: 'Strength work' },
        { tempId: 'b4-2', exerciseId: 'e6', exerciseName: 'Romanian Deadlift', muscleGroup: 'legs', targetSets: 4, targetReps: '10', targetWeightKg: 90, coachingNotes: 'Posterior chain' },
      ],
    },
    {
      dayIndex: 5,
      dayLabel: 'Arms Day',
      exercises: [
        { tempId: 'b5-1', exerciseId: 'e10', exerciseName: 'Barbell Curl', muscleGroup: 'arms', targetSets: 4, targetReps: '10', targetWeightKg: 35, coachingNotes: 'Peak contraction' },
        { tempId: 'b5-2', exerciseId: 'e9', exerciseName: 'Tricep Pushdown', muscleGroup: 'arms', targetSets: 4, targetReps: '12', targetWeightKg: 32.5, coachingNotes: 'Deep stretch' },
      ],
    },
  ],
  full_body: [
    {
      dayIndex: 1,
      dayLabel: 'Full Body Day 1',
      exercises: [
        { tempId: 'fb1-1', exerciseId: 'e5', exerciseName: 'Squat', muscleGroup: 'legs', targetSets: 3, targetReps: '6-8', targetWeightKg: 110, coachingNotes: 'Heavy legs' },
        { tempId: 'fb1-2', exerciseId: 'e1', exerciseName: 'Bench Press', muscleGroup: 'chest', targetSets: 3, targetReps: '8', targetWeightKg: 80, coachingNotes: 'Horizontal push' },
        { tempId: 'fb1-3', exerciseId: 'e7', exerciseName: 'Barbell Row', muscleGroup: 'back', targetSets: 3, targetReps: '8', targetWeightKg: 70, coachingNotes: 'Horizontal pull' },
      ],
    },
  ],
  custom: [],
}

export function PlanBuilder() {
  const navigate = useNavigate()
  const { isCoach } = useAuth()

  const [splitType, setSplitType] = useState<SplitType>('push_pull_legs')
  const [weekStart, setWeekStart] = useState(() => {
    const d = new Date()
    const day = d.getDay()
    const diff = d.getDate() - day + (day === 0 ? -6 : 1)
    const monday = new Date(d.setDate(diff))
    return monday.toISOString().split('T')[0]
  })

  const [days, setDays] = useState<BuilderDay[]>(SPLIT_TEMPLATES.push_pull_legs)
  const [exercisesList, setExercisesList] = useState<Exercise[]>(MOCK_EXERCISES)
  const [saving, setSaving] = useState(false)

  // Coach Assignment State
  const [assignTarget, setAssignTarget] = useState<'myself' | 'client'>('myself')
  const [coachClients, setCoachClients] = useState<ClientLookupResponse[]>([])
  const [selectedClient, setSelectedClient] = useState<ClientLookupResponse | null>(null)
  const [clientSearchEmail, setClientSearchEmail] = useState('')
  const [searchingClient, setSearchingClient] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [showConfirmModal, setShowConfirmModal] = useState(false)

  // Fetch coach clients roster on mount
  useEffect(() => {
    if (isCoach) {
      api.coach
        .listClients()
        .then((clients) => {
          setCoachClients(clients || [])
        })
        .catch((err) => {
          console.error('Failed to load coach clients:', err)
        })
    }
  }, [isCoach])

  const handleSelectClient = (clientId: string) => {
    setSearchError(null)
    const found = coachClients.find((c) => c.client_id === clientId)
    if (found) {
      setSelectedClient(found)
      setClientSearchEmail(found.email || '')
    } else {
      setSelectedClient(null)
    }
  }

  const handleLookupClient = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const email = clientSearchEmail.trim()
    if (!email) return
    setSearchingClient(true)
    setSearchError(null)
    try {
      const data = await api.coach.lookupClient(email)
      setSelectedClient(data)
    } catch (err: any) {
      setSearchError(err.message || 'Client not found')
      setSelectedClient(null)
    } finally {
      setSearchingClient(false)
    }
  }

  const cleanNormalize = (s: string): string => {
    if (!s) return ''
    return s
      .toLowerCase()
      .replace(/\([^)]*\)/g, '') // remove parenthetical expressions like (OHP), (RDL)
      .replace(/[^a-z0-9]/g, '') // remove special characters, spaces, punctuation
  }

  const cleanWithoutEquipment = (s: string): string => {
    if (!s) return ''
    return cleanNormalize(
      s.replace(/\b(barbell|dumbbell|cable|machine|smith)\b/gi, '')
    )
  }

  const findSmartMatch = (
    targetName: string,
    muscleGroup: string | null | undefined,
    catalog: Exercise[]
  ): Exercise | null => {
    if (!catalog || catalog.length === 0 || !targetName) return null
    const tLower = targetName.toLowerCase().trim()

    // 1. Raw exact name match (case-insensitive)
    const exact = catalog.find((c) => c.name.toLowerCase().trim() === tLower)
    if (exact) return exact

    const cleanTarget = cleanNormalize(targetName)
    if (!cleanTarget) return null

    // 2. Cleaned exact match (user logic: lower case, remove special characters, trim all spaces, plus strip parentheses)
    const cleanedExact = catalog.find((c) => cleanNormalize(c.name) === cleanTarget)
    if (cleanedExact) return cleanedExact

    // 3. Equipment-agnostic exact match (e.g. "Bench Press" vs "Barbell Bench Press")
    const targetNoEquip = cleanWithoutEquipment(targetName)
    if (targetNoEquip) {
      const equipExact = catalog.find((c) => {
        const itemNoEquip = cleanWithoutEquipment(c.name)
        if (!itemNoEquip) return false
        if (itemNoEquip === targetNoEquip) {
          return !muscleGroup || c.muscle_group === muscleGroup
        }
        return false
      })
      if (equipExact) return equipExact
    }

    // 4. Substring containment with muscle group priority
    const candidates = catalog.filter((item) => {
      const cleanItem = cleanNormalize(item.name)
      if (!cleanItem) return false
      return cleanItem.includes(cleanTarget) || cleanTarget.includes(cleanItem)
    })

    if (candidates.length > 0) {
      if (muscleGroup) {
        const sameMuscle = candidates.find((c) => c.muscle_group === muscleGroup)
        if (sameMuscle) return sameMuscle
      }
      return candidates[0]
    }

    // 5. Token overlap fallback with muscle group bonus
    const tWords = targetName
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !['barbell', 'dumbbell', 'cable', 'machine', 'smith'].includes(w))

    if (tWords.length > 0) {
      let best: Exercise | null = null
      let bestScore = -1

      for (const item of catalog) {
        const iWords = item.name
          .toLowerCase()
          .replace(/[^a-z0-9 ]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 2)

        let matchCount = 0
        for (const tw of tWords) {
          if (iWords.includes(tw)) matchCount++
        }

        if (matchCount > 0) {
          let score = (matchCount / Math.max(tWords.length, iWords.length)) * 10
          if (muscleGroup && item.muscle_group === muscleGroup) {
            score += 5 // Strong bonus for matching muscle group
          }
          if (score > bestScore) {
            bestScore = score
            best = item
          }
        }
      }

      if (best && bestScore > 0) return best
    }

    return null
  }

  const mapTemplateDays = (templateDays: BuilderDay[], catalog: Exercise[]): BuilderDay[] => {
    if (!catalog || catalog.length === 0) return templateDays

    return templateDays.map((d) => {
      // Track exercise IDs already used in this day to avoid duplicate movements where possible
      const usedInDay = new Set<string>()

      return {
        ...d,
        exercises: d.exercises.map((ex) => {
          // 1. Try smart matching by exercise name & muscle group
          const matched = findSmartMatch(ex.exerciseName, ex.muscleGroup, catalog)
          if (matched) {
            usedInDay.add(matched.id)
            return {
              ...ex,
              exerciseId: matched.id,
              exerciseName: matched.name,
              exerciseType: matched.exercise_type || 'strength',
              muscleGroup: matched.muscle_group,
            }
          }

          // 2. Fallback: Randomly select an exercise matching the label
          // A. Filter by exercise muscleGroup label
          let candidates = ex.muscleGroup
            ? catalog.filter(
                (c) => (c.muscle_group || '').toLowerCase() === ex.muscleGroup?.toLowerCase()
              )
            : []

          // B. If no candidates, infer matching muscle groups from dayLabel
          if (candidates.length === 0 && d.dayLabel) {
            const lowerDay = d.dayLabel.toLowerCase()
            candidates = catalog.filter((c) => {
              const mg = (c.muscle_group || '').toLowerCase()
              if (!mg) return false
              if (lowerDay.includes(mg)) return true
              if (lowerDay.includes('push') && ['chest', 'shoulders', 'arms'].includes(mg)) return true
              if (lowerDay.includes('pull') && ['back', 'arms'].includes(mg)) return true
              if (lowerDay.includes('leg') && mg === 'legs') return true
              if (lowerDay.includes('upper') && ['chest', 'back', 'shoulders', 'arms'].includes(mg)) return true
              if (lowerDay.includes('lower') && mg === 'legs') return true
              return false
            })
          }

          // C. If still no candidates, fallback to entire catalog
          const pool = candidates.length > 0 ? candidates : catalog

          // D. Prioritize candidates not yet assigned to this day
          const unusedPool = pool.filter((c) => !usedInDay.has(c.id))
          const selectionPool = unusedPool.length > 0 ? unusedPool : pool

          // E. Pick randomly from the pool
          const randomIndex = Math.floor(Math.random() * selectionPool.length)
          const randomExercise = selectionPool[randomIndex]

          if (randomExercise) {
            usedInDay.add(randomExercise.id)
            return {
              ...ex,
              exerciseId: randomExercise.id,
              exerciseName: randomExercise.name,
              exerciseType: randomExercise.exercise_type || 'strength',
              muscleGroup: randomExercise.muscle_group,
            }
          }

          return ex
        }),
      }
    })
  }

  useEffect(() => {
    async function loadCatalog() {
      try {
        let catalog: Exercise[] = []
        try {
          catalog = await api.exercises.list()
        } catch {
          catalog = MOCK_EXERCISES
        }

        if (catalog && catalog.length > 0) {
          setExercisesList(catalog)
          setDays((prev) => mapTemplateDays(prev, catalog))
        }
      } catch {
        // Fall back to MOCK_EXERCISES
      }
    }
    loadCatalog()
  }, [])

  const handleApplyTemplate = (type: SplitType) => {
    setSplitType(type)
    if (type === 'custom') {
      setDays([])
      return
    }
    const template = SPLIT_TEMPLATES[type] || []
    setDays(mapTemplateDays(template, exercisesList))
  }

  const handleAddDay = () => {
    const nextIndex = days.length + 1
    setDays((prev) => [
      ...prev,
      {
        dayIndex: nextIndex,
        dayLabel: `Day ${nextIndex}`,
        exercises: [],
      },
    ])
  }

  const handleRemoveDay = (index: number) => {
    setDays((prev) =>
      prev
        .filter((_, i) => i !== index)
        .map((d, i) => ({ ...d, dayIndex: i + 1 }))
    )
  }

  const handleDayLabelChange = (dayIndex: number, newLabel: string) => {
    setDays((prev) =>
      prev.map((d) => (d.dayIndex === dayIndex ? { ...d, dayLabel: newLabel } : d))
    )
  }

  const handleAddExerciseToDay = (dayIndex: number) => {
    const defaultEx = exercisesList[0] || MOCK_EXERCISES[0]
    const isCardio = defaultEx.exercise_type === 'cardio'
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: [
            ...d.exercises,
            {
              tempId: `${dayIndex}-${Date.now()}`,
              exerciseId: defaultEx.id,
              exerciseName: defaultEx.name,
              exerciseType: defaultEx.exercise_type || 'strength',
              muscleGroup: defaultEx.muscle_group,
              targetSets: 3,
              targetReps: '8-10',
              targetWeightKg: 50,
              targetDurationMinutes: isCardio ? 20 : null,
              targetDistanceKm: null,
              targetIntensity: '',
              coachingNotes: '',
              supersetGroup: null,
              restSeconds: null,
            },
          ],
        }
      })
    )
  }

  const updateDayExercises = (
    dayIndex: number,
    transform: (adapters: BuilderSupersetAdapter[]) => BuilderSupersetAdapter[]
  ) => {
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        const nextAdapters = transform(toSupersetAdapters(d.exercises))
        return {
          ...d,
          exercises: fromSupersetAdapters(nextAdapters),
        }
      })
    )
  }

  const handleRemoveExercise = (dayIndex: number, tempId: string) => {
    updateDayExercises(dayIndex, (adapters) =>
      normalizeDayOrder(adapters.filter((a) => a.id !== tempId))
    )
  }

  const handleLinkBlockWithNext = (dayIndex: number, blockIndex: number) => {
    updateDayExercises(dayIndex, (adapters) => linkBlockWithNext(adapters, blockIndex))
  }

  const handleUnlinkExercise = (dayIndex: number, tempId: string) => {
    updateDayExercises(dayIndex, (adapters) => unlinkExercise(adapters, tempId))
  }

  const handleUngroupSuperset = (dayIndex: number, groupId: string) => {
    updateDayExercises(dayIndex, (adapters) => ungroupSuperset(adapters, groupId))
  }

  const handleMoveBlock = (dayIndex: number, fromBlockIdx: number, toBlockIdx: number) => {
    updateDayExercises(dayIndex, (adapters) => moveDayBlock(adapters, fromBlockIdx, toBlockIdx))
  }

  const handleMoveSupersetMember = (
    dayIndex: number,
    groupId: string,
    fromMemberIdx: number,
    toMemberIdx: number
  ) => {
    updateDayExercises(dayIndex, (adapters) =>
      moveMemberInSuperset(adapters, groupId, fromMemberIdx, toMemberIdx)
    )
  }

  const handleUpdateRestSeconds = (
    dayIndex: number,
    tempId: string,
    restSeconds: number | null
  ) => {
    updateDayExercises(dayIndex, (adapters) =>
      updateExerciseRestSeconds(adapters, tempId, restSeconds)
    )
  }

  const handleUpdateExercise = (
    dayIndex: number,
    tempId: string,
    field: string,
    value: any
  ) => {
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: d.exercises.map((ex) => {
            if (ex.tempId !== tempId) return ex
            if (field === 'exerciseId') {
              const matched = exercisesList.find((e) => e.id === value)
              return {
                ...ex,
                exerciseId: value,
                exerciseName: matched ? matched.name : ex.exerciseName,
                muscleGroup: matched ? matched.muscle_group : ex.muscleGroup,
              }
            }
            return { ...ex, [field]: value }
          }),
        }
      })
    )
  }

  const handleSelectExercise = (
    dayIndex: number,
    tempId: string,
    exercise: Exercise
  ) => {
    const nextType: ExerciseType = exercise.exercise_type || 'strength'
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: d.exercises.map((ex) => {
            if (ex.tempId !== tempId) return ex
            return {
              ...ex,
              exerciseId: exercise.id,
              exerciseName: exercise.name,
              exerciseType: nextType,
              muscleGroup: exercise.muscle_group,
              targetDurationMinutes:
                nextType === 'cardio' ? ex.targetDurationMinutes || 20 : ex.targetDurationMinutes,
            }
          }),
        }
      })
    )
  }

  const executeSavePersonalPlan = async () => {
    try {
      setSaving(true)
      const formattedExercises: CreatePlannedExerciseInput[] = []

      days.forEach((day) => {
        const normalized = fromSupersetAdapters(normalizeDayOrder(toSupersetAdapters(day.exercises)))
        normalized.forEach((ex, orderIdx) => {
          const isCardio = ex.exerciseType === 'cardio'
          formattedExercises.push({
            exercise_id: ex.exerciseId,
            day_label: day.dayLabel,
            day_index: day.dayIndex,
            exercise_order: orderIdx + 1,
            target_sets: isCardio ? null : ex.targetSets,
            target_reps: isCardio ? null : ex.targetReps,
            target_weight_kg: isCardio ? null : ex.targetWeightKg,
            target_duration_minutes: isCardio ? (ex.targetDurationMinutes ?? null) : null,
            target_distance_km: isCardio ? (ex.targetDistanceKm ?? null) : null,
            target_intensity: isCardio ? (ex.targetIntensity?.trim() || null) : null,
            coaching_notes: ex.coachingNotes,
            superset_group: ex.supersetGroup ?? null,
            rest_seconds: ex.restSeconds ?? null,
          })
        })
      })

      await api.plans.create({
        week_start: weekStart,
        split_type: splitType,
        exercises: formattedExercises,
      })

      navigate('/dashboard')
    } catch (err: any) {
      alert(`Error saving plan: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const executeSaveClientPlan = async (clientId: string) => {
    try {
      setSaving(true)
      const formattedExercises: CreatePlannedExerciseInput[] = []

      days.forEach((day) => {
        const normalized = fromSupersetAdapters(normalizeDayOrder(toSupersetAdapters(day.exercises)))
        normalized.forEach((ex, orderIdx) => {
          const isCardio = ex.exerciseType === 'cardio'
          formattedExercises.push({
            exercise_id: ex.exerciseId,
            day_label: day.dayLabel,
            day_index: day.dayIndex,
            exercise_order: orderIdx + 1,
            target_sets: isCardio ? null : ex.targetSets,
            target_reps: isCardio ? null : ex.targetReps,
            target_weight_kg: isCardio ? null : ex.targetWeightKg,
            target_duration_minutes: isCardio ? (ex.targetDurationMinutes ?? null) : null,
            target_distance_km: isCardio ? (ex.targetDistanceKm ?? null) : null,
            target_intensity: isCardio ? (ex.targetIntensity?.trim() || null) : null,
            coaching_notes: ex.coachingNotes,
            superset_group: ex.supersetGroup ?? null,
            rest_seconds: ex.restSeconds ?? null,
          })
        })
      })

      await api.coach.createOrUpdatePlan(clientId, {
        week_start: weekStart,
        split_type: splitType,
        exercises: formattedExercises,
      })

      alert(
        `Workout plan successfully assigned to ${
          selectedClient?.display_name || selectedClient?.email || 'client'
        }!`
      )
      navigate('/coach/clients')
    } catch (err: any) {
      alert(`Error assigning plan to client: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const handleSavePlan = async () => {
    if (days.length === 0 || days.every((d) => d.exercises.length === 0)) {
      alert('Please add at least one day and exercise before saving your plan.')
      return
    }

    if (isCoach && assignTarget === 'client') {
      if (!selectedClient) {
        alert('Please select or lookup a client to assign this workout plan to.')
        return
      }

      // If client already has an active plan, show confirmation pop-up
      if (selectedClient.active_plan) {
        setShowConfirmModal(true)
        return
      }

      await executeSaveClientPlan(selectedClient.client_id)
      return
    }

    await executeSavePersonalPlan()
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-24">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-3">
            <Layers className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
            Workout Plan Builder
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">
            Build your personalized workout routine or customize a proven split template.
          </p>
        </div>

        <button
          onClick={handleSavePlan}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all self-start sm:self-auto"
        >
          {saving ? (
            isCoach && assignTarget === 'client' ? 'Assigning Plan...' : 'Saving Plan...'
          ) : (
            <>
              <Check className="w-4 h-4 stroke-[3]" />{' '}
              {isCoach && assignTarget === 'client'
                ? `Assign to ${selectedClient?.display_name || selectedClient?.email || 'Client'}`
                : 'Save & Activate Plan'}
            </>
          )}
        </button>
      </div>

      {/* Coach Assignment Panel */}
      {isCoach && (
        <div className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                Plan Recipient
              </h2>
              <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
                Choose whether you are building this routine for yourself or assigning it directly to a client.
              </p>
            </div>

            {/* Segmented Control */}
            <div className="inline-flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setAssignTarget('myself')
                  setSelectedClient(null)
                  setSearchError(null)
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  assignTarget === 'myself'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Assign to Myself
              </button>
              <button
                type="button"
                onClick={() => setAssignTarget('client')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  assignTarget === 'client'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Assign to Client
              </button>
            </div>
          </div>

          {assignTarget === 'client' && (
            <div className="pt-2 space-y-4 border-t border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Pick from Assigned Clients */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                    My Assigned Clients {coachClients.length > 0 && `(${coachClients.length})`}
                  </label>
                  <select
                    value={selectedClient?.client_id || ''}
                    onChange={(e) => handleSelectClient(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                  >
                    <option value="">-- Select from your client roster --</option>
                    {coachClients.map((c) => (
                      <option key={c.client_id} value={c.client_id}>
                        {c.display_name ? `${c.display_name} (${c.email})` : c.email}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2. Or search by email */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                    Or Lookup Client by Email
                  </label>
                  <form onSubmit={handleLookupClient} className="flex gap-2">
                    <input
                      type="email"
                      value={clientSearchEmail}
                      onChange={(e) => setClientSearchEmail(e.target.value)}
                      placeholder="client@example.com"
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={searchingClient || !clientSearchEmail.trim()}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs transition-all flex items-center gap-1.5"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {searchingClient ? '...' : 'Find'}
                    </button>
                  </form>
                </div>
              </div>

              {searchError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {searchError}
                </div>
              )}

              {/* Selected Client Card */}
              {selectedClient && (
                <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold text-base flex-shrink-0">
                      {(selectedClient.display_name || selectedClient.email || 'C')[0].toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900 dark:text-white text-sm">
                          {selectedClient.display_name || 'Client'}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {selectedClient.email}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Goal: <b className="text-slate-700 dark:text-slate-300 capitalize">{selectedClient.goal || 'General'}</b></span>
                        <span>•</span>
                        <span>Level: <b className="text-slate-700 dark:text-slate-300 capitalize">{selectedClient.fitness_level || 'Intermediate'}</b></span>
                      </div>
                    </div>
                  </div>

                  <div>
                    {selectedClient.active_plan ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Active Plan: {selectedClient.active_plan.split_type.replace(/_/g, ' ')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <Check className="w-3.5 h-3.5" />
                        No Active Plan
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Plan Meta Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Week Starting Date (Monday)
          </label>
          <input
            type="date"
            value={weekStart}
            onChange={(e) => setWeekStart(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium focus:border-emerald-500 focus:bg-white outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Load Split Template
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {(['push_pull_legs', 'upper_lower', 'bro_split', 'full_body', 'custom'] as SplitType[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => handleApplyTemplate(st)}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all truncate ${
                  splitType === st
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {st === 'custom' ? 'CUSTOM' : st.replace(/_/g, ' ').toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Days & Exercises Builder */}
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-emerald-600 dark:text-emerald-400" /> Training Days ({days.length})
          </h2>
          <button
            onClick={handleAddDay}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-700 shadow-xs transition-all"
          >
            <Plus className="w-4 h-4" /> Add Day
          </button>
        </div>

        {days.length === 0 ? (
          <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-3 shadow-xs">
            <Layers className="w-10 h-10 mx-auto text-emerald-600 dark:text-emerald-400 opacity-80" />
            <h3 className="font-bold text-base text-slate-900 dark:text-white">Custom Blank Routine</h3>
            <p className="text-xs max-w-md mx-auto text-slate-500 dark:text-slate-400">
              You selected a custom split with no predefined templates. Click &ldquo;Add Day&rdquo; below to start defining your workout days and movements.
            </p>
            <button
              type="button"
              onClick={handleAddDay}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-all"
            >
              <Plus className="w-4 h-4" /> Add First Day
            </button>
          </div>
        ) : (
          days.map((day, dayIndex) => (
          <div
            key={day.dayIndex}
            className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
          >
            {/* Day Header */}
            <div className="p-4 sm:p-5 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-t-3xl">
              <div className="flex items-center gap-3 flex-1">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-extrabold text-xs flex items-center justify-center flex-shrink-0">
                  #{day.dayIndex}
                </span>
                <input
                  type="text"
                  value={day.dayLabel}
                  onChange={(e) => handleDayLabelChange(day.dayIndex, e.target.value)}
                  placeholder="e.g. Push Day"
                  className="bg-transparent text-lg font-bold text-slate-900 dark:text-white border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-emerald-500 outline-none px-1 py-0.5 max-w-md w-full transition-all"
                />
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={() => handleAddExerciseToDay(day.dayIndex)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shadow-xs transition-all"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Add Exercise
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveDay(dayIndex)}
                  title="Delete Day"
                  className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Exercises for this Day */}
            <div className="p-4 sm:p-5 space-y-4">
              {day.exercises.length === 0 ? (
                <div className="text-center py-6 text-xs font-medium text-slate-400 dark:text-slate-500">
                  No exercises added to this day yet. Click "Add Exercise" above.
                </div>
              ) : (
                (() => {
                  const dayBlocks = buildDayBlocks(toSupersetAdapters(day.exercises))

                  const renderExerciseRow = (
                    ex: BuilderExercise,
                    label: string,
                    options: {
                      isInSuperset: boolean
                      blockIndex: number
                      totalBlocks: number
                      groupId?: string
                      memberIndex?: number
                      totalMembers?: number
                    }
                  ) => (
                    <div
                      key={ex.tempId}
                      className={`p-4 rounded-2xl border space-y-3 ${
                        options.isInSuperset
                          ? 'bg-white dark:bg-slate-900 border-indigo-200/80 dark:border-indigo-900/70'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <span
                            className={`text-xs font-mono font-bold flex-shrink-0 ${
                              options.isInSuperset
                                ? 'px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/90 text-indigo-700 dark:text-indigo-300'
                                : 'text-slate-400 dark:text-slate-500 w-5'
                            }`}
                          >
                            {label}
                          </span>
                          <ExerciseCombobox
                            exercises={exercisesList}
                            selectedExerciseId={ex.exerciseId}
                            selectedExerciseName={ex.exerciseName}
                            placeholder={ex.exerciseName ? `e.g. ${ex.exerciseName}` : 'e.g. Bench Press'}
                            onSelect={(chosen) =>
                              handleSelectExercise(day.dayIndex, ex.tempId, chosen)
                            }
                            className="w-full sm:max-w-xs"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          {ex.exerciseType === 'cardio' ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase">
                                  Min:
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  value={ex.targetDurationMinutes ?? ''}
                                  onChange={(e) =>
                                    handleUpdateExercise(
                                      day.dayIndex,
                                      ex.tempId,
                                      'targetDurationMinutes',
                                      parsePositiveIntInput(e.target.value)
                                    )
                                  }
                                  placeholder="20"
                                  className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-orange-300 dark:border-orange-800 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                />
                              </div>

                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                  Km:
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  value={ex.targetDistanceKm ?? ''}
                                  onChange={(e) =>
                                    handleUpdateExercise(
                                      day.dayIndex,
                                      ex.tempId,
                                      'targetDistanceKm',
                                      parseNonNegativeDecimalInput(e.target.value)
                                    )
                                  }
                                  placeholder="opt"
                                  className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white placeholder-slate-400 font-bold shadow-2xs"
                                />
                              </div>

                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                  Pace/Zone:
                                </label>
                                <input
                                  type="text"
                                  value={ex.targetIntensity ?? ''}
                                  onChange={(e) =>
                                    handleUpdateExercise(
                                      day.dayIndex,
                                      ex.tempId,
                                      'targetIntensity',
                                      e.target.value
                                    )
                                  }
                                  placeholder="e.g. Zone 2"
                                  className="w-28 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-white placeholder-slate-400 font-medium shadow-2xs"
                                />
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                  Sets:
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  max="10"
                                  value={ex.targetSets}
                                  onChange={(e) =>
                                    handleUpdateExercise(
                                      day.dayIndex,
                                      ex.tempId,
                                      'targetSets',
                                      parseInt(e.target.value) || 3
                                    )
                                  }
                                  className="w-14 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                />
                              </div>

                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                  Reps:
                                </label>
                                <input
                                  type="text"
                                  value={ex.targetReps}
                                  onChange={(e) =>
                                    handleUpdateExercise(day.dayIndex, ex.tempId, 'targetReps', e.target.value)
                                  }
                                  placeholder="8-10"
                                  className="w-20 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                />
                              </div>

                              <div className="flex items-center gap-1.5">
                                <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                  Kg:
                                </label>
                                <input
                                  type="number"
                                  step="2.5"
                                  value={ex.targetWeightKg}
                                  onChange={(e) =>
                                    handleUpdateExercise(
                                      day.dayIndex,
                                      ex.tempId,
                                      'targetWeightKg',
                                      parseFloat(e.target.value) || 0
                                    )
                                  }
                                  className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-emerald-700 dark:text-emerald-400 font-extrabold shadow-2xs"
                                />
                              </div>
                            </>
                          )}

                          {!options.isInSuperset && (
                            <div className="flex items-center gap-1.5">
                              <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                Rest(s):
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="5"
                                inputMode="numeric"
                                value={ex.restSeconds ?? ''}
                                onChange={(e) =>
                                  handleUpdateRestSeconds(
                                    day.dayIndex,
                                    ex.tempId,
                                    parseRestSecondsInput(e.target.value)
                                  )
                                }
                                placeholder="opt"
                                className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white placeholder-slate-400 font-bold shadow-2xs"
                              />
                            </div>
                          )}

                          {/* Action Buttons */}
                          <div className="flex items-center gap-0.5 ml-auto lg:ml-0">
                            {!options.isInSuperset ? (
                              <>
                                {options.blockIndex < options.totalBlocks - 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleLinkBlockWithNext(day.dayIndex, options.blockIndex)
                                    }
                                    title="Group into superset with next exercise"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800 transition-colors mr-1"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    <span className="hidden sm:inline">Superset</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={options.blockIndex === 0}
                                  onClick={() =>
                                    handleMoveBlock(
                                      day.dayIndex,
                                      options.blockIndex,
                                      options.blockIndex - 1
                                    )
                                  }
                                  title="Move up"
                                  className={`p-1 rounded-lg ${
                                    options.blockIndex === 0
                                      ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                      : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400'
                                  }`}
                                >
                                  <ChevronUp className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={options.blockIndex === options.totalBlocks - 1}
                                  onClick={() =>
                                    handleMoveBlock(
                                      day.dayIndex,
                                      options.blockIndex,
                                      options.blockIndex + 1
                                    )
                                  }
                                  title="Move down"
                                  className={`p-1 rounded-lg ${
                                    options.blockIndex === options.totalBlocks - 1
                                      ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                      : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400'
                                  }`}
                                >
                                  <ChevronDown className="w-4 h-4" />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={(options.memberIndex ?? 0) === 0}
                                  onClick={() =>
                                    options.groupId &&
                                    handleMoveSupersetMember(
                                      day.dayIndex,
                                      options.groupId,
                                      options.memberIndex ?? 0,
                                      (options.memberIndex ?? 0) - 1
                                    )
                                  }
                                  title="Move up inside superset"
                                  className={`p-1 rounded-lg ${
                                    (options.memberIndex ?? 0) === 0
                                      ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                      : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                  }`}
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    (options.memberIndex ?? 0) === (options.totalMembers ?? 1) - 1
                                  }
                                  onClick={() =>
                                    options.groupId &&
                                    handleMoveSupersetMember(
                                      day.dayIndex,
                                      options.groupId,
                                      options.memberIndex ?? 0,
                                      (options.memberIndex ?? 0) + 1
                                    )
                                  }
                                  title="Move down inside superset"
                                  className={`p-1 rounded-lg ${
                                    (options.memberIndex ?? 0) === (options.totalMembers ?? 1) - 1
                                      ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                      : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                  }`}
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleUnlinkExercise(day.dayIndex, ex.tempId)}
                                  title="Remove from superset"
                                  className="p-1 rounded-lg text-slate-400 hover:text-amber-600 dark:hover:text-amber-400"
                                >
                                  <Unlink className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveExercise(day.dayIndex, ex.tempId)}
                              title="Remove exercise"
                              className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-1 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={ex.coachingNotes}
                        onChange={(e) =>
                          handleUpdateExercise(day.dayIndex, ex.tempId, 'coachingNotes', e.target.value)
                        }
                        placeholder="Coaching notes / cues (e.g. 2 sec pause at chest, explode up)"
                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-700 dark:text-slate-300 placeholder-slate-400 focus:border-emerald-500 outline-none shadow-2xs"
                      />
                    </div>
                  )

                  return dayBlocks.map((block, bIdx) => {
                    if (block.type === 'single') {
                      return renderExerciseRow(block.exercise.raw, `${block.slotNumber}.`, {
                        isInSuperset: false,
                        blockIndex: bIdx,
                        totalBlocks: dayBlocks.length,
                      })
                    }

                    const firstLabel = block.exercises[0]?.subLabel
                    const lastLabel = block.exercises[block.exercises.length - 1]?.subLabel
                    const lastMember = block.exercises[block.exercises.length - 1]?.exercise.raw

                    return (
                      <div
                        key={block.groupId}
                        className="rounded-2xl border-2 border-l-4 border-indigo-200/90 dark:border-indigo-800/80 border-l-indigo-500 dark:border-l-indigo-400 bg-indigo-50/35 dark:bg-indigo-950/20 p-3 sm:p-4 space-y-2"
                      >
                        {/* Superset Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                            <Link2 className="w-3 h-3" />
                            Superset {firstLabel}–{lastLabel}
                          </span>

                          <div className="flex items-center gap-1.5">
                            {bIdx < dayBlocks.length - 1 && (
                              <button
                                type="button"
                                onClick={() => handleLinkBlockWithNext(day.dayIndex, bIdx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-700 transition-colors"
                              >
                                <Plus className="w-3 h-3" /> Add Next
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={bIdx === 0}
                              onClick={() => handleMoveBlock(day.dayIndex, bIdx, bIdx - 1)}
                              title="Move superset up"
                              className={`p-1 rounded-lg ${
                                bIdx === 0
                                  ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                  : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                              }`}
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={bIdx === dayBlocks.length - 1}
                              onClick={() => handleMoveBlock(day.dayIndex, bIdx, bIdx + 1)}
                              title="Move superset down"
                              className={`p-1 rounded-lg ${
                                bIdx === dayBlocks.length - 1
                                  ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                  : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                              }`}
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUngroupSuperset(day.dayIndex, block.groupId)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-300 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/40 border border-slate-200 dark:border-slate-700 transition-colors"
                            >
                              <Unlink className="w-3 h-3" /> Ungroup
                            </button>
                          </div>
                        </div>

                        {/* Superset Members + Connectors */}
                        <div>
                          {block.exercises.map((member, mIdx) => (
                            <div key={member.exercise.id}>
                              {renderExerciseRow(member.exercise.raw, member.subLabel, {
                                isInSuperset: true,
                                blockIndex: bIdx,
                                totalBlocks: dayBlocks.length,
                                groupId: block.groupId,
                                memberIndex: mIdx,
                                totalMembers: block.exercises.length,
                              })}
                              {mIdx < block.exercises.length - 1 && (
                                <SupersetConnector
                                  editable
                                  restSeconds={member.exercise.rest_seconds}
                                  onChangeRest={(secs) =>
                                    handleUpdateRestSeconds(day.dayIndex, member.exercise.id, secs)
                                  }
                                />
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Optional Rest Between Rounds */}
                        {lastMember && (
                          <div className="pt-1 flex items-center justify-end gap-2 text-xs">
                            <Clock className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                            <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                              Rest between rounds (optional):
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="5"
                              inputMode="numeric"
                              value={lastMember.restSeconds ?? ''}
                              onChange={(e) =>
                                handleUpdateRestSeconds(
                                  day.dayIndex,
                                  lastMember.tempId,
                                  parseRestSecondsInput(e.target.value)
                                )
                              }
                              placeholder="opt"
                              className="w-16 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-center font-mono text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 focus:border-indigo-500 outline-none"
                            />
                            <span className="text-slate-500 dark:text-slate-400">s</span>
                          </div>
                        )}
                      </div>
                    )
                  })
                })()
              )}
            </div>
          </div>
        ))
      )}
      </div>

      {/* Bottom Action Bar */}
      <div className="flex items-center justify-end gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSavePlan}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
        >
          {saving ? (
            isCoach && assignTarget === 'client' ? 'Assigning Plan...' : 'Saving Plan...'
          ) : (
            <>
              <Check className="w-4 h-4 stroke-[3]" />{' '}
              {isCoach && assignTarget === 'client'
                ? `Assign to ${selectedClient?.display_name || selectedClient?.email || 'Client'}`
                : 'Save & Activate Plan'}
            </>
          )}
        </button>
      </div>

      {/* Confirmation Modal when client already has an active plan */}
      {showConfirmModal && selectedClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0 border border-amber-200 dark:border-amber-800">
                <AlertTriangle className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                  Replace Active Workout Plan?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Client has an ongoing active training split.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs sm:text-sm text-slate-700 dark:text-slate-300 space-y-2">
              <p>
                <span className="font-bold text-slate-900 dark:text-white">
                  {selectedClient.display_name || selectedClient.email}
                </span>{' '}
                already has an active workout routine:
              </p>
              <div className="pl-3 border-l-2 border-amber-500 font-mono text-xs text-amber-900 dark:text-amber-200">
                <p className="font-bold uppercase tracking-wider">
                  {selectedClient.active_plan?.split_type.replace(/_/g, ' ') || 'Current Plan'}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Week of {selectedClient.active_plan?.week_start || 'Current Week'}
                </p>
              </div>
              <p className="pt-1 text-slate-600 dark:text-slate-400">
                Assigning this new plan will mark their current routine as completed and notify the client that their plan has been replaced.
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-sm transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowConfirmModal(false)
                  if (selectedClient) {
                    await executeSaveClientPlan(selectedClient.client_id)
                  }
                }}
                disabled={saving}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shadow-md shadow-amber-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                {saving ? 'Replacing...' : 'Yes, Replace Active Plan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
