import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  BookOpen,
  Edit2,
  ExternalLink,
  Filter,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  Youtube,
  Dumbbell,
  Check,
  Shield,
} from 'lucide-react'
import { api } from '../lib/api'
import { MOCK_EXERCISES } from '../lib/mockData'
import { extractYouTubeVideoId } from '../lib/youtube'
import { ExerciseThumbnail } from '../components/ExerciseThumbnail'
import { ExerciseDetailModal } from '../components/ExerciseDetailModal'
import type { Exercise, ExerciseType, MuscleGroup } from '../types'
import { useAuth } from '../hooks/useAuth'

type CatalogFilter = MuscleGroup | 'all' | 'cardio'

const FILTER_OPTIONS: { label: string; value: CatalogFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Chest', value: 'chest' },
  { label: 'Back', value: 'back' },
  { label: 'Shoulders', value: 'shoulders' },
  { label: 'Legs', value: 'legs' },
  { label: 'Arms', value: 'arms' },
  { label: 'Core', value: 'core' },
  { label: 'Full Body', value: 'full_body' },
  { label: 'Cardio', value: 'cardio' },
]

const MUSCLE_GROUP_OPTIONS: { label: string; value: MuscleGroup }[] = [
  { label: 'Chest', value: 'chest' },
  { label: 'Back', value: 'back' },
  { label: 'Shoulders', value: 'shoulders' },
  { label: 'Legs', value: 'legs' },
  { label: 'Arms', value: 'arms' },
  { label: 'Core', value: 'core' },
  { label: 'Full Body', value: 'full_body' },
]

export function ExerciseCatalog() {
  const { isCoach } = useAuth()
  const [exercises, setExercises] = useState<Exercise[]>(MOCK_EXERCISES)
  const [selectedFilter, setSelectedFilter] = useState<CatalogFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)

  // Detail / Video Modal State
  const [viewingExercise, setViewingExercise] = useState<{
    exercise: Exercise
    autoplay: boolean
  } | null>(null)

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingExercise, setEditingExercise] = useState<Exercise | null>(null)
  const [formName, setFormName] = useState('')
  const [formExerciseType, setFormExerciseType] = useState<ExerciseType>('strength')
  const [formMuscle, setFormMuscle] = useState<MuscleGroup | ''>('chest')
  const [formDescription, setFormDescription] = useState('')
  const [formNotes, setFormNotes] = useState('')
  const [formYoutube, setFormYoutube] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    async function fetchExercises() {
      try {
        setLoading(true)
        const data = await api.exercises.list()
        if (data && data.length > 0) {
          setExercises(data)
        } else {
          setExercises(MOCK_EXERCISES)
        }
      } catch {
        setExercises(MOCK_EXERCISES)
      } finally {
        setLoading(false)
      }
    }

    fetchExercises()
  }, [])

  const openCreateModal = () => {
    if (!isCoach) return
    setEditingExercise(null)
    setFormName('')
    if (selectedFilter === 'cardio') {
      setFormExerciseType('cardio')
      setFormMuscle('')
    } else {
      setFormExerciseType('strength')
      setFormMuscle(selectedFilter !== 'all' ? selectedFilter : 'chest')
    }
    setFormDescription('')
    setFormNotes('')
    setFormYoutube('')
    setIsModalOpen(true)
  }

  const openEditModal = (ex: Exercise) => {
    if (!isCoach) return
    setEditingExercise(ex)
    setFormName(ex.name)
    setFormExerciseType(ex.exercise_type || 'strength')
    setFormMuscle((ex.muscle_group as MuscleGroup) || '')
    setFormDescription(ex.description || '')
    setFormNotes(ex.notes || '')
    setFormYoutube(ex.youtube_url || '')
    setIsModalOpen(true)
  }

  const handleExerciseTypeChange = (nextType: ExerciseType) => {
    setFormExerciseType(nextType)
    if (nextType === 'strength' && !formMuscle) {
      setFormMuscle('chest')
    }
  }

  const handleSaveExercise = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formName.trim() || !isCoach) return
    if (formExerciseType === 'strength' && !formMuscle) {
      alert('Please select a primary muscle group for strength exercises.')
      return
    }

    const musclePayload = formMuscle ? formMuscle : null

    setIsSubmitting(true)
    try {
      if (editingExercise) {
        const updated = await api.exercises.update(editingExercise.id, {
          name: formName.trim(),
          exercise_type: formExerciseType,
          muscle_group: musclePayload,
          description: formDescription.trim() || null,
          notes: formNotes.trim() || null,
          youtube_url: formYoutube.trim() || null,
        })
        setExercises((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item))
        )
      } else {
        const created = await api.exercises.create({
          name: formName.trim(),
          exercise_type: formExerciseType,
          muscle_group: musclePayload,
          description: formDescription.trim() || null,
          notes: formNotes.trim() || null,
          youtube_url: formYoutube.trim() || null,
        })
        setExercises((prev) => [created, ...prev])
      }
      setIsModalOpen(false)
    } catch (err: any) {
      alert(`Error saving exercise: ${err.message}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeleteExercise = async (ex: Exercise) => {
    if (!isCoach) return
    const confirmed = window.confirm(
      `Are you sure you want to delete "${ex.name}"? This will remove it from the catalog.`
    )
    if (!confirmed) return

    setDeletingId(ex.id)
    try {
      await api.exercises.delete(ex.id)
      setExercises((prev) => prev.filter((item) => item.id !== ex.id))
    } catch (err: any) {
      alert(`Error deleting exercise: ${err.message}`)
    } finally {
      setDeletingId(null)
    }
  }

  const filtered = exercises.filter((ex) => {
    const matchesFilter =
      selectedFilter === 'all'
        ? true
        : selectedFilter === 'cardio'
        ? ex.exercise_type === 'cardio'
        : ex.muscle_group === selectedFilter
    const q = searchQuery.toLowerCase()
    const matchesSearch =
      ex.name.toLowerCase().includes(q) ||
      ex.description?.toLowerCase().includes(q) ||
      (ex.exercise_type || '').toLowerCase().includes(q) ||
      (ex.muscle_group || '').toLowerCase().includes(q)
    return matchesFilter && matchesSearch
  })

  return (
    <div className="space-y-6 pb-20 max-w-6xl mx-auto">
      {/* Header */}
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-3">
            <BookOpen className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
            Exercise Catalog & Library
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">
            Explore movement mechanics, proper execution cues, and form video tutorials.
          </p>
        </div>

        {!isCoach && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-xs font-semibold border border-slate-200 dark:border-slate-700 self-start sm:self-auto">
            <Shield className="w-3.5 h-3.5 text-slate-400" />
            <span>Library (View-Only)</span>
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col md:flex-row gap-4 justify-between items-stretch md:items-center">
        {/* Search + Create Button Group */}
        <div className="flex items-center gap-3 flex-1 max-w-lg">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search exercises by name or keyword..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-2xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none transition-all shadow-2xs"
            />
          </div>

          {/* Create Button: Only visible to Coaches */}
          {isCoach && (
            <button
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-sm transition-all flex-shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              New Exercise
            </button>
          )}
        </div>

        {/* Filter pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-2 md:pb-0 scrollbar-none">
          <Filter className="w-3.5 h-3.5 text-slate-400 mr-1 flex-shrink-0" />
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setSelectedFilter(opt.value)}
              className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all shadow-xs ${
                selectedFilter === opt.value
                  ? opt.value === 'cardio'
                    ? 'bg-orange-500 text-white border border-orange-500'
                    : 'bg-emerald-600 text-white border border-emerald-600'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {opt.value === 'cardio' && <Activity className="w-3.5 h-3.5" />}
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Exercise Cards Grid */}
      {loading ? (
        <div className="text-center py-20 text-slate-500 dark:text-slate-400">Loading exercise library...</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-sm font-medium space-y-3">
          <p>No exercises found matching your criteria.</p>
          {isCoach && (
            <button
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold hover:bg-emerald-600 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Create "{searchQuery || 'New Exercise'}"
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((ex) => (
            <div
              key={ex.id}
              onClick={() => setViewingExercise({ exercise: ex, autoplay: false })}
              className="flex flex-col rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 overflow-hidden transition-all group shadow-xs hover:shadow-lg relative cursor-pointer"
            >
              {/* Thumbnail Header */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setViewingExercise({
                    exercise: ex,
                    autoplay: Boolean(ex.youtube_url),
                  })
                }}
                title={ex.youtube_url ? `Watch ${ex.name} tutorial` : `View ${ex.name} details`}
                className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <ExerciseThumbnail
                  name={ex.name}
                  exerciseType={ex.exercise_type}
                  muscleGroup={ex.muscle_group}
                  youtubeUrl={ex.youtube_url}
                  variant="card"
                  showPlayOverlay={Boolean(ex.youtube_url)}
                />
              </button>

              <div className="flex flex-col justify-between flex-1 p-5">
                <div>
                  {/* Top Badge & Action Icons */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ex.exercise_type === 'cardio' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/60 px-2.5 py-0.5 rounded-md border border-orange-200 dark:border-orange-800">
                          <Activity className="w-3 h-3" />
                          Cardio
                        </span>
                      )}
                      {ex.muscle_group && (
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                          {ex.muscle_group.replace(/_/g, ' ')}
                        </span>
                      )}
                    </div>

                    {/* Actions: Edit & Delete (Coach Only) + Video (All) */}
                    <div className="flex items-center gap-1">
                      {ex.youtube_url && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setViewingExercise({ exercise: ex, autoplay: true })
                          }}
                          className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 p-1.5 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                          title="Play tutorial video"
                        >
                          <Youtube className="w-4 h-4" />
                        </button>
                      )}
                      {isCoach && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              openEditModal(ex)
                            }}
                            className="text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 p-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition-colors"
                            title="Edit exercise"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteExercise(ex)
                            }}
                            disabled={deletingId === ex.id}
                            className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                            title="Delete exercise"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <h3 className="text-lg font-bold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                    {ex.name}
                  </h3>

                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 line-clamp-3 leading-relaxed">
                    {ex.description || 'Compound or isolation movement targeting primary muscle groups.'}
                  </p>

                  {ex.notes && (
                    <div className="mt-3.5 p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/60 text-[11px] text-slate-700 dark:text-slate-300">
                      <span className="font-bold text-emerald-800 dark:text-emerald-400">Pro Tip: </span>
                      {ex.notes}
                    </div>
                  )}
                </div>

                <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  {ex.youtube_url ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setViewingExercise({ exercise: ex, autoplay: true })
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-300 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Watch form video
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setViewingExercise({ exercise: ex, autoplay: false })
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors"
                    >
                      View details
                    </button>
                  )}

                  <Link
                    to={`/exercises/${ex.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title="Open exercise page in new tab"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                  >
                    Open page
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Exercise Detail & In-App Video Player Modal */}
      <ExerciseDetailModal
        exerciseId={viewingExercise?.exercise.id ?? null}
        initialExercise={viewingExercise?.exercise ?? null}
        autoplay={viewingExercise?.autoplay ?? false}
        onClose={() => setViewingExercise(null)}
        onEdit={isCoach ? openEditModal : undefined}
      />

      {/* Create / Edit Exercise Modal Popup (Coach Only) */}
      {isModalOpen && isCoach && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Modal Header */}
            <div className="p-6 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 rounded-2xl border border-emerald-200 dark:border-emerald-800">
                  <Dumbbell className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    {editingExercise ? 'Edit Exercise' : 'Create New Exercise'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {editingExercise
                      ? 'Update exercise details and mechanics'
                      : 'Add a new movement to your training library'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveExercise} className="p-6 space-y-4 overflow-y-auto">
              {/* Exercise Type Segmented Toggle */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Exercise Type *
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => handleExerciseTypeChange('strength')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                      formExerciseType === 'strength'
                        ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Dumbbell className="w-3.5 h-3.5" />
                    Strength
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExerciseTypeChange('cardio')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                      formExerciseType === 'cardio'
                        ? 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    Cardio
                  </button>
                </div>
              </div>

              {/* Exercise Name */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Exercise Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder={
                    formExerciseType === 'cardio'
                      ? 'e.g. Incline Treadmill Walk, Rowing Machine'
                      : 'e.g. Incline Dumbbell Press'
                  }
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
                />
              </div>

              {/* Muscle Group Select */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  {formExerciseType === 'cardio'
                    ? 'Muscle Focus (Optional)'
                    : 'Primary Muscle Group *'}
                </label>
                <select
                  value={formMuscle}
                  required={formExerciseType === 'strength'}
                  onChange={(e) => setFormMuscle(e.target.value as MuscleGroup | '')}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
                >
                  {formExerciseType === 'cardio' && (
                    <option value="">None / General Cardio</option>
                  )}
                  {MUSCLE_GROUP_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Description
                </label>
                <textarea
                  rows={2}
                  placeholder="Briefly describe setup and biomechanics..."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all resize-none"
                />
              </div>

              {/* Pro Tip Notes */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Form Cues / Pro Tips
                </label>
                <input
                  type="text"
                  placeholder="e.g. Retract scapula, 3-second eccentric tempo"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
                />
              </div>

              {/* YouTube Link */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  YouTube Tutorial Link
                </label>
                <input
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={formYoutube}
                  onChange={(e) => setFormYoutube(e.target.value)}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
                />
                {formYoutube.trim() && (
                  <div className="mt-2.5">
                    {extractYouTubeVideoId(formYoutube) ? (
                      <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                        <div className="max-w-[260px] mx-auto sm:mx-0">
                          <ExerciseThumbnail
                            name={formName || 'Exercise preview'}
                            exerciseType={formExerciseType}
                            muscleGroup={formMuscle || null}
                            youtubeUrl={formYoutube}
                            variant="card"
                            showPlayOverlay={false}
                            className="border-b-0"
                          />
                        </div>
                        <div className="px-3 py-1.5 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          <Youtube className="w-3.5 h-3.5 text-red-600 dark:text-red-400 flex-shrink-0" />
                          <span>YouTube thumbnail preview detected</span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Non-YouTube link — thumbnail preview unavailable (will display fallback banner).
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all flex items-center gap-1.5"
                >
                  {isSubmitting ? (
                    'Saving...'
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      {editingExercise ? 'Update Exercise' : 'Save Movement'}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
