import type { ExerciseType } from '../types/index.ts'

export interface MuscleGroupMeta {
  label: string
  dotClass: string
  badgeClass: string
}

export function getMuscleGroupBadge(mg: string): string {
  switch (mg.toLowerCase()) {
    case 'cardio':
      return 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800'
    case 'chest':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
    case 'back':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
    case 'legs':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
    case 'shoulders':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    case 'arms':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
    case 'core':
      return 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800'
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
  }
}

export function getMuscleGroupDot(mg: string): string {
  switch (mg.toLowerCase()) {
    case 'cardio':
      return 'bg-orange-500'
    case 'chest':
      return 'bg-rose-500'
    case 'back':
      return 'bg-blue-500'
    case 'legs':
      return 'bg-purple-500'
    case 'shoulders':
      return 'bg-amber-500'
    case 'arms':
      return 'bg-emerald-500'
    case 'core':
      return 'bg-teal-500'
    default:
      return 'bg-slate-400 dark:bg-slate-500'
  }
}

export function getMuscleGroupMeta(
  muscleGroup?: string | null,
  exerciseType?: ExerciseType | string | null
): MuscleGroupMeta {
  if (exerciseType?.toLowerCase() === 'cardio') {
    return {
      label: 'Cardio',
      dotClass: getMuscleGroupDot('cardio'),
      badgeClass: getMuscleGroupBadge('cardio'),
    }
  }

  const key = (muscleGroup || '').trim().toLowerCase()
  if (!key) {
    return {
      label: 'General',
      dotClass: getMuscleGroupDot(''),
      badgeClass: getMuscleGroupBadge(''),
    }
  }

  const label = key
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ')

  return {
    label,
    dotClass: getMuscleGroupDot(key),
    badgeClass: getMuscleGroupBadge(key),
  }
}
