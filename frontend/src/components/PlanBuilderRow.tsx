import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  GripVertical,
  Link2,
  MessageSquare,
  MessageSquareText,
  MoreHorizontal,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import { ExerciseCombobox } from './ExerciseCombobox'
import { getMuscleGroupMeta } from '../lib/muscleColors'
import { parseRestSecondsInput } from '../lib/supersets'
import {
  parseNonNegativeDecimalInput,
  parsePositiveIntInput,
} from '../lib/cardioLogParser'
import type { BuilderDay, BuilderExercise } from '../lib/planBuilder'
import type { Exercise } from '../types'

interface PlanBuilderRowProps {
  exercise: BuilderExercise
  slotLabel: string
  dayIndex: number
  allDays: BuilderDay[]
  exercisesList: Exercise[]
  isEditMode: boolean
  isInSuperset: boolean
  blockIndex: number
  totalBlocks: number
  groupId?: string
  memberIndex?: number
  totalMembers?: number
  onSelectExercise: (dayIndex: number, tempId: string, exercise: Exercise) => void
  onUpdateField: (
    dayIndex: number,
    tempId: string,
    field: keyof BuilderExercise,
    value: any
  ) => void
  onUpdateRest: (dayIndex: number, tempId: string, restSeconds: number | null) => void
  onLinkWithNext: (dayIndex: number, blockIndex: number) => void
  onUnlinkFromSuperset: (dayIndex: number, tempId: string) => void
  onMoveBlock: (
    sourceDayIndex: number,
    sourceBlockIndex: number,
    targetDayIndex: number,
    targetBlockPosition: number
  ) => void
  onMoveSupersetMember: (
    dayIndex: number,
    groupId: string,
    fromMemberIdx: number,
    toMemberIdx: number
  ) => void
  onMoveToDay: (sourceDayIndex: number, tempId: string, targetDayIndex: number) => void
  onRemove: (dayIndex: number, tempId: string) => void
}

const QUIET_INPUT_BASE =
  'bg-slate-100/80 dark:bg-slate-800/70 border border-transparent hover:border-slate-300 dark:hover:border-slate-600 focus:bg-white dark:focus:bg-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 rounded-lg font-mono text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none transition-all'

export function PlanBuilderRow({
  exercise: ex,
  slotLabel,
  dayIndex,
  allDays,
  exercisesList,
  isEditMode,
  isInSuperset,
  blockIndex,
  totalBlocks,
  groupId,
  memberIndex = 0,
  totalMembers = 1,
  onSelectExercise,
  onUpdateField,
  onUpdateRest,
  onLinkWithNext,
  onUnlinkFromSuperset,
  onMoveBlock,
  onMoveSupersetMember,
  onMoveToDay,
  onRemove,
}: PlanBuilderRowProps) {
  const hasNote = ex.coachingNotes.trim().length > 0
  const [notesOpen, setNotesOpen] = useState<boolean>(hasNote)
  const [menuOpen, setMenuOpen] = useState(false)
  const noteInputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const isCardio = ex.exerciseType === 'cardio'
  const isLogged = ex.status === 'completed' || Boolean(ex.loggedAt)
  const muscleMeta = getMuscleGroupMeta(ex.muscleGroup, ex.exerciseType)

  // Auto-open notes if populated externally (e.g. hydration)
  useEffect(() => {
    if (hasNote) setNotesOpen(true)
  }, [hasNote])

  // Close overflow menu on outside click
  useEffect(() => {
    if (!menuOpen) return
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [menuOpen])

  const handleToggleNotes = () => {
    if (notesOpen && !hasNote) {
      setNotesOpen(false)
      return
    }
    if (!notesOpen) {
      setNotesOpen(true)
      setTimeout(() => noteInputRef.current?.focus(), 0)
    } else {
      setNotesOpen(false)
    }
  }

  return (
    <div
      className={`group/row transition-colors ${
        isInSuperset
          ? 'rounded-xl bg-white dark:bg-slate-900 border border-indigo-100/90 dark:border-indigo-900/60 px-3 py-2.5'
          : `px-3 sm:px-4 py-3 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 ${
              isCardio ? 'border-l-2 border-l-orange-400 dark:border-l-orange-500/80' : ''
            }`
      }`}
    >
      {/* Primary Single-Line Desktop Grid / Responsive Mobile Stack */}
      <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_272px_76px_156px] lg:items-center gap-2.5 lg:gap-3">
        {/* Column 1: Grip + Slot + Muscle Dot + Quiet Combobox + Micro Pill */}
        <div className="flex items-center gap-2 min-w-0">
          {!isInSuperset && (
            <span
              className="cursor-grab active:cursor-grabbing text-slate-300 dark:text-slate-600 group-hover/row:text-slate-500 dark:group-hover/row:text-slate-400 -ml-1 p-0.5 rounded flex-shrink-0 transition-colors"
              title="Drag to reorder within day or drop onto another day"
            >
              <GripVertical className="w-4 h-4" />
            </span>
          )}

          <span
            className={`text-xs font-mono font-bold flex-shrink-0 text-center ${
              isInSuperset
                ? 'px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 min-w-[1.75rem]'
                : 'text-slate-400 dark:text-slate-500 w-5'
            }`}
          >
            {slotLabel}
          </span>

          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${muscleMeta.dotClass}`}
            title={muscleMeta.label}
          />

          <div
            className="flex-1 min-w-0"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <ExerciseCombobox
              variant="quiet"
              exercises={exercisesList}
              selectedExerciseId={ex.exerciseId}
              selectedExerciseName={ex.exerciseName}
              placeholder={ex.exerciseName ? ex.exerciseName : 'Select movement...'}
              onSelect={(chosen) => onSelectExercise(dayIndex, ex.tempId, chosen)}
              className="w-full"
            />
          </div>

          {/* Compact Muscle / Cardio Badge */}
          <span
            className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border flex-shrink-0 ${muscleMeta.badgeClass}`}
          >
            {isCardio && <Activity className="w-2.5 h-2.5" />}
            {muscleMeta.label}
          </span>
        </div>

        {/* Column 2: Targets Metric Cluster (Strength vs Cardio) */}
        <div
          className="flex items-center gap-1.5 pl-6 lg:pl-0 flex-wrap lg:flex-nowrap"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {isCardio ? (
            <>
              <div className="relative flex items-center">
                <input
                  type="number"
                  min="1"
                  aria-label="Duration in minutes"
                  value={ex.targetDurationMinutes ?? ''}
                  onChange={(e) =>
                    onUpdateField(
                      dayIndex,
                      ex.tempId,
                      'targetDurationMinutes',
                      parsePositiveIntInput(e.target.value)
                    )
                  }
                  placeholder="20"
                  className="w-[68px] pl-2 pr-7 py-1.5 bg-orange-50/70 dark:bg-orange-950/40 border border-transparent hover:border-orange-300 dark:hover:border-orange-800 focus:bg-white dark:focus:bg-slate-900 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-lg font-mono text-xs font-bold text-center text-orange-800 dark:text-orange-200 placeholder-orange-400/70 outline-none transition-all"
                />
                <span className="absolute right-2 text-[10px] font-semibold text-orange-600/80 dark:text-orange-400/80 pointer-events-none">
                  m
                </span>
              </div>

              <div className="relative flex items-center">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  aria-label="Distance in kilometers"
                  value={ex.targetDistanceKm ?? ''}
                  onChange={(e) =>
                    onUpdateField(
                      dayIndex,
                      ex.tempId,
                      'targetDistanceKm',
                      parseNonNegativeDecimalInput(e.target.value)
                    )
                  }
                  placeholder="—"
                  className={`${QUIET_INPUT_BASE} w-[68px] pl-2 pr-7 py-1.5 text-center`}
                />
                <span className="absolute right-1.5 text-[10px] font-semibold text-slate-400 dark:text-slate-500 pointer-events-none">
                  km
                </span>
              </div>

              <input
                type="text"
                aria-label="Pace or intensity zone"
                value={ex.targetIntensity ?? ''}
                onChange={(e) =>
                  onUpdateField(dayIndex, ex.tempId, 'targetIntensity', e.target.value)
                }
                placeholder="Zone / pace"
                className="flex-1 min-w-[96px] lg:w-[116px] px-2.5 py-1.5 bg-slate-100/80 dark:bg-slate-800/70 border border-transparent hover:border-slate-300 dark:hover:border-slate-600 focus:bg-white dark:focus:bg-slate-900 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 rounded-lg text-xs font-medium text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 outline-none transition-all"
              />
            </>
          ) : (
            <>
              <div className="inline-flex items-center gap-1">
                <input
                  type="number"
                  min="1"
                  max="15"
                  aria-label="Target sets"
                  value={ex.targetSets}
                  onChange={(e) =>
                    onUpdateField(
                      dayIndex,
                      ex.tempId,
                      'targetSets',
                      parseInt(e.target.value, 10) || 1
                    )
                  }
                  title="Sets"
                  className={`${QUIET_INPUT_BASE} w-12 px-1.5 py-1.5 text-center tabular-nums`}
                />
                <span className="text-xs font-bold text-slate-400 dark:text-slate-500 select-none">
                  ×
                </span>
                <input
                  type="text"
                  aria-label="Target reps"
                  value={ex.targetReps}
                  onChange={(e) =>
                    onUpdateField(dayIndex, ex.tempId, 'targetReps', e.target.value)
                  }
                  placeholder="8-10"
                  title="Reps"
                  className={`${QUIET_INPUT_BASE} w-[76px] px-2 py-1.5 text-center tabular-nums`}
                />
              </div>

              <div className="relative flex items-center ml-1">
                <input
                  type="number"
                  step="0.5"
                  aria-label="Target weight in kg"
                  value={ex.targetWeightKg}
                  onChange={(e) =>
                    onUpdateField(
                      dayIndex,
                      ex.tempId,
                      'targetWeightKg',
                      parseFloat(e.target.value) || 0
                    )
                  }
                  title="Target load (kg)"
                  className="w-[82px] pl-2 pr-7 py-1.5 bg-emerald-50/70 dark:bg-emerald-950/35 border border-transparent hover:border-emerald-300 dark:hover:border-emerald-800 focus:bg-white dark:focus:bg-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 rounded-lg font-mono text-xs font-extrabold text-center text-emerald-700 dark:text-emerald-400 tabular-nums outline-none transition-all"
                />
                <span className="absolute right-2 text-[10px] font-bold text-emerald-600/70 dark:text-emerald-400/70 pointer-events-none">
                  kg
                </span>
              </div>
            </>
          )}

          {/* Mobile inline rest input (when solo) */}
          {!isInSuperset && (
            <div className="relative flex items-center lg:hidden ml-auto">
              <input
                type="number"
                min="0"
                step="5"
                inputMode="numeric"
                aria-label="Rest in seconds"
                value={ex.restSeconds ?? ''}
                onChange={(e) =>
                  onUpdateRest(dayIndex, ex.tempId, parseRestSecondsInput(e.target.value))
                }
                placeholder="rest"
                className={`${QUIET_INPUT_BASE} w-16 pl-2 pr-5 py-1.5 text-center`}
              />
              <span className="absolute right-2 text-[10px] font-semibold text-slate-400 dark:text-slate-500 pointer-events-none">
                s
              </span>
            </div>
          )}
        </div>

        {/* Column 3: Desktop Rest Column */}
        <div
          className="hidden lg:flex items-center justify-center"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {!isInSuperset ? (
            <div className="relative flex items-center w-full">
              <input
                type="number"
                min="0"
                step="5"
                inputMode="numeric"
                aria-label="Rest in seconds"
                value={ex.restSeconds ?? ''}
                onChange={(e) =>
                  onUpdateRest(dayIndex, ex.tempId, parseRestSecondsInput(e.target.value))
                }
                placeholder="—"
                title="Rest between sets (seconds)"
                className={`${QUIET_INPUT_BASE} w-full pl-2 pr-5 py-1.5 text-center tabular-nums`}
              />
              <span className="absolute right-2 text-[10px] font-semibold text-slate-400 dark:text-slate-500 pointer-events-none">
                s
              </span>
            </div>
          ) : (
            <span className="text-[11px] text-indigo-300 dark:text-indigo-700 font-mono select-none">
              —
            </span>
          )}
        </div>

        {/* Column 4: Compact Status & Contextual Actions */}
        <div
          className="flex items-center justify-end gap-1 pl-6 lg:pl-0"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Logged Indicator in Edit Mode */}
          {isEditMode && ex.plannedExerciseId && (
            <span
              title={isLogged ? 'Logged by athlete' : 'Pending workout log'}
              className={`inline-flex items-center justify-center w-6 h-6 rounded-lg flex-shrink-0 ${
                isLogged
                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-300 dark:text-slate-700'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </span>
          )}

          {/* Notes Progressive Disclosure Toggle */}
          <button
            type="button"
            onClick={handleToggleNotes}
            title={notesOpen ? 'Hide coaching notes' : hasNote ? 'Show coaching notes' : 'Add coaching note'}
            className={`relative p-1.5 rounded-lg transition-colors ${
              notesOpen || hasNote
                ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {hasNote ? (
              <MessageSquareText className="w-3.5 h-3.5" />
            ) : (
              <MessageSquare className="w-3.5 h-3.5" />
            )}
            {hasNote && !notesOpen && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-500" />
            )}
          </button>

          {/* Superset Action / Member Controls */}
          {!isInSuperset ? (
            blockIndex < totalBlocks - 1 && (
              <button
                type="button"
                onClick={() => onLinkWithNext(dayIndex, blockIndex)}
                title="Link into superset with next movement"
                className="p-1.5 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors"
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>
            )
          ) : (
            <>
              <button
                type="button"
                disabled={memberIndex === 0}
                onClick={() =>
                  groupId && onMoveSupersetMember(dayIndex, groupId, memberIndex, memberIndex - 1)
                }
                title="Move up inside superset"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={memberIndex === totalMembers - 1}
                onClick={() =>
                  groupId && onMoveSupersetMember(dayIndex, groupId, memberIndex, memberIndex + 1)
                }
                title="Move down inside superset"
                className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUnlinkFromSuperset(dayIndex, ex.tempId)}
                title="Remove from superset"
                className="p-1 rounded-lg text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
              >
                <Unlink className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {/* Overflow Menu: Reorder (Solo), Move to Day, Tutorial Link */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              title="More options (move day, reorder, tutorial)"
              aria-label="More exercise actions"
              className={`p-1.5 rounded-lg transition-colors ${
                menuOpen
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white'
                  : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-52 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-40 py-1.5 text-xs animate-in fade-in zoom-in-95 duration-100">
                {!isInSuperset && (
                  <>
                    <button
                      type="button"
                      disabled={blockIndex === 0}
                      onClick={() => {
                        onMoveBlock(dayIndex, blockIndex, dayIndex, blockIndex - 1)
                        setMenuOpen(false)
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed font-medium"
                    >
                      <ChevronUp className="w-3.5 h-3.5" /> Move Up
                    </button>
                    <button
                      type="button"
                      disabled={blockIndex === totalBlocks - 1}
                      onClick={() => {
                        onMoveBlock(dayIndex, blockIndex, dayIndex, blockIndex + 1)
                        setMenuOpen(false)
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed font-medium"
                    >
                      <ChevronDown className="w-3.5 h-3.5" /> Move Down
                    </button>
                  </>
                )}

                {allDays.length > 1 && (
                  <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1">
                    <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3 h-3" /> Move to Day
                    </div>
                    {allDays
                      .filter((d) => d.dayIndex !== dayIndex)
                      .map((d) => (
                        <button
                          key={d.dayIndex}
                          type="button"
                          onClick={() => {
                            onMoveToDay(dayIndex, ex.tempId, d.dayIndex)
                            setMenuOpen(false)
                          }}
                          className="w-full px-3 py-1.5 text-left truncate text-slate-700 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 font-medium"
                        >
                          #{d.dayIndex} {d.dayLabel}
                        </button>
                      ))}
                  </div>
                )}

                {ex.youtubeUrl && (
                  <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1">
                    <a
                      href={ex.youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenuOpen(false)}
                      className="w-full px-3 py-2 flex items-center gap-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-rose-500" /> Watch Form Video
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Delete Movement */}
          <button
            type="button"
            onClick={() => onRemove(dayIndex, ex.tempId)}
            title="Remove movement"
            className="p-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Progressive Disclosure Sub-Row 1: Coaching Notes (only when open or non-empty) */}
      {notesOpen && (
        <div
          className="mt-2 pl-6 lg:pl-11 flex items-center gap-2"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <MessageSquareText className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 flex-shrink-0" />
          <input
            ref={noteInputRef}
            type="text"
            value={ex.coachingNotes}
            onChange={(e) => onUpdateField(dayIndex, ex.tempId, 'coachingNotes', e.target.value)}
            placeholder="Add coaching cue, tempo, or RPE (e.g. 2s pause at chest, RPE 8)..."
            className="flex-1 px-2.5 py-1 bg-slate-50/90 dark:bg-slate-800/50 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-900 focus:border-emerald-500 rounded-lg text-xs text-slate-700 dark:text-slate-300 placeholder-slate-400 dark:placeholder-slate-500 outline-none transition-all"
          />
          <button
            type="button"
            onClick={() => {
              if (hasNote) {
                onUpdateField(dayIndex, ex.tempId, 'coachingNotes', '')
              }
              setNotesOpen(false)
            }}
            title={hasNote ? 'Clear note' : 'Close note field'}
            className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Progressive Disclosure Sub-Row 2: Soft Emerald Athlete Log Readout Strip */}
      {ex.actualLog && (
        <div className="mt-2 ml-6 lg:ml-11 px-3 py-1.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/70 dark:border-emerald-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <span>Athlete Log:</span>
            <span className="font-mono font-bold text-emerald-900 dark:text-emerald-200">
              {ex.actualLog}
            </span>
          </span>
          {ex.updatedBy && (
            <span className="text-[10px] text-emerald-700/70 dark:text-emerald-400/70 font-mono">
              Updated by {ex.updatedBy}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
