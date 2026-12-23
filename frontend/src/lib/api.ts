import { supabase } from './supabase'
import { AiSseParser } from './aiStream'
import type {
  AddExerciseToDayRequest,
  AiConversationSummary,
  AiConversationWithMessages,
  AiGeneratePlanResponse,
  AiStatusResponse,
  AiStreamEvent,
  BatchLogExerciseItem,
  ClientLookupResponse,
  CreatePlanRequest,
  Exercise,
  ExerciseOrderItem,
  ExerciseType,
  MuscleGroup,
  NotificationListResponse,
  PlannedExerciseWithDetails,
  PlanSummary,
  RolloverPlanRequest,
  SavedPlanListResponse,
  SavedPlanWithExercises,
  SavePlanRequest,
  ShareSavedPlanRequest,
  ShareSavedPlanResponse,
  UpdatePlanRequest,
  UpdatePlannedExerciseTargets,
  UserProfile,
  WeeklyPlanWithExercises,
} from '../types'

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8080'

async function getAuthHeader(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token

  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = await getAuthHeader()
  const url = `${BACKEND_URL}${path.startsWith('/') ? path : `/${path}`}`

  const response = await fetch(url, {
    ...options,
    headers: {
      ...headers,
      ...options.headers,
    },
  })

  if (!response.ok) {
    let errorMessage = `Request failed with status ${response.status}`
    try {
      const errorJson = await response.json()
      if (errorJson.error) {
        errorMessage = errorJson.error
      } else if (errorJson.message) {
        errorMessage = errorJson.message
      }
    } catch {
      // Non-json response
    }
    throw new Error(errorMessage)
  }

  if (response.status === 204) {
    return {} as T
  }

  const text = await response.text()
  if (!text || text.trim() === '') {
    return {} as T
  }

  try {
    return JSON.parse(text)
  } catch {
    return {} as T
  }
}

export const api = {
  profile: {
    get: () => apiFetch<UserProfile>('/profile'),
    create: (data: Partial<UserProfile>) =>
      apiFetch<UserProfile>('/profile', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (data: Partial<UserProfile>) =>
      apiFetch<UserProfile>('/profile', {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
  },

  exercises: {
    list: (
      filter?:
        | MuscleGroup
        | string
        | { muscleGroup?: MuscleGroup | string; exerciseType?: ExerciseType | string }
    ) => {
      const params = new URLSearchParams()
      if (typeof filter === 'string') {
        if (filter === 'cardio') {
          params.set('exercise_type', 'cardio')
        } else if (filter && filter !== 'all') {
          params.set('muscle_group', filter)
        }
      } else if (filter) {
        if (filter.muscleGroup && filter.muscleGroup !== 'all') {
          params.set('muscle_group', filter.muscleGroup)
        }
        if (filter.exerciseType && filter.exerciseType !== 'all') {
          params.set('exercise_type', filter.exerciseType)
        }
      }
      const qs = params.toString()
      return apiFetch<Exercise[]>(`/exercises${qs ? `?${qs}` : ''}`)
    },
    get: (id: string) => apiFetch<Exercise>(`/exercises/${id}`),
    create: (data: {
      name: string
      exercise_type?: ExerciseType
      muscle_group?: string | null
      description?: string | null
      notes?: string | null
      youtube_url?: string | null
    }) =>
      apiFetch<Exercise>('/exercises', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (
      id: string,
      data: {
        name?: string
        exercise_type?: ExerciseType
        muscle_group?: string | null
        description?: string | null
        notes?: string | null
        youtube_url?: string | null
      }
    ) =>
      apiFetch<Exercise>(`/exercises/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    delete: (id: string) =>
      apiFetch<void>(`/exercises/${id}`, {
        method: 'DELETE',
      }),
  },

  plans: {
    getCurrent: async () => {
      try {
        return await apiFetch<WeeklyPlanWithExercises>('/plans/current')
      } catch (err: any) {
        if (
          err.message?.includes('404') ||
          err.message?.includes('No active or current weekly plan found')
        ) {
          return null
        }
        throw err
      }
    },
    get: (id: string) => apiFetch<WeeklyPlanWithExercises>(`/plans/${id}`),
    list: (page = 1, perPage = 10) =>
      apiFetch<PlanSummary[]>(`/plans?page=${page}&per_page=${perPage}`),
    create: (plan: CreatePlanRequest) =>
      apiFetch<WeeklyPlanWithExercises>('/plans', {
        method: 'POST',
        body: JSON.stringify(plan),
      }),
    update: (planId: string, plan: UpdatePlanRequest) =>
      apiFetch<WeeklyPlanWithExercises>(`/plans/${planId}`, {
        method: 'PUT',
        body: JSON.stringify(plan),
      }),
    rollover: (data: RolloverPlanRequest = {}) =>
      apiFetch<WeeklyPlanWithExercises>('/plans/rollover', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    addExercise: (planId: string, exercise: Partial<PlannedExerciseWithDetails> & { exercise_id: string; day_label: string; day_index: number; exercise_order?: number }) =>
      apiFetch<PlannedExerciseWithDetails>(`/plans/${planId}/exercises`, {
        method: 'POST',
        body: JSON.stringify(exercise),
      }),
    reorder: (planId: string, items: ExerciseOrderItem[]) =>
      apiFetch<WeeklyPlanWithExercises>(`/plans/${planId}/reorder`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      }),
    delete: (id: string) =>
      apiFetch<void>(`/plans/${id}`, {
        method: 'DELETE',
      }),
    generate: () =>
      apiFetch<{ message: string }>('/plans/generate', {
        method: 'POST',
      }),
  },

  savedPlans: {
    list: () => apiFetch<SavedPlanListResponse>('/saved-plans'),
    get: (id: string) => apiFetch<SavedPlanWithExercises>(`/saved-plans/${id}`),
    create: (data: SavePlanRequest) =>
      apiFetch<SavedPlanWithExercises>('/saved-plans', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, data: SavePlanRequest) =>
      apiFetch<SavedPlanWithExercises>(`/saved-plans/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    delete: (id: string) =>
      apiFetch<void>(`/saved-plans/${id}`, {
        method: 'DELETE',
      }),
    share: (id: string, data: ShareSavedPlanRequest) =>
      apiFetch<ShareSavedPlanResponse>(`/saved-plans/${id}/share`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },

  logs: {
    updateLog: (
      plannedExerciseId: string,
      payload: string | null | { actual_log?: string | null; status?: 'active' | 'completed' }
    ) => {
      const body =
        typeof payload === 'object' && payload !== null && ('actual_log' in payload || 'status' in payload)
          ? payload
          : { actual_log: payload, status: 'completed' as const }
      return apiFetch<PlannedExerciseWithDetails>(
        `/planned-exercises/${plannedExerciseId}/log`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        }
      )
    },
    batchUpdate: (planId: string, items: BatchLogExerciseItem[]) =>
      apiFetch<WeeklyPlanWithExercises>(`/plans/${planId}/logs`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      }),
    deletePlannedExercise: (plannedExerciseId: string) =>
      apiFetch<void>(`/planned-exercises/${plannedExerciseId}`, {
        method: 'DELETE',
      }),
  },

  notifications: {
    list: () => apiFetch<NotificationListResponse>('/notifications'),
    markAsRead: (id: string) =>
      apiFetch<void>(`/notifications/${id}/read`, {
        method: 'PATCH',
      }),
    markAllRead: () =>
      apiFetch<void>('/notifications/read-all', {
        method: 'POST',
      }),
  },

  coach: {
    listClients: () => apiFetch<ClientLookupResponse[]>('/coach/clients'),
    getClient: (clientId: string) =>
      apiFetch<ClientLookupResponse>(`/coach/clients/${clientId}`),
    lookupClient: (email: string) =>
      apiFetch<ClientLookupResponse>(
        `/coach/clients/lookup?email=${encodeURIComponent(email)}`
      ),
    createOrUpdatePlan: (clientId: string, plan: CreatePlanRequest) =>
      apiFetch<SavedPlanWithExercises>(`/coach/clients/${clientId}/plan`, {
        method: 'POST',
        body: JSON.stringify(plan),
      }),
    updatePlan: (clientId: string, planId: string, plan: UpdatePlanRequest) =>
      apiFetch<WeeklyPlanWithExercises>(
        `/coach/clients/${clientId}/plan/${planId}`,
        {
          method: 'PUT',
          body: JSON.stringify(plan),
        }
      ),
    rolloverPlan: (clientId: string, data: RolloverPlanRequest = {}) =>
      apiFetch<WeeklyPlanWithExercises>(
        `/coach/clients/${clientId}/plan/rollover`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      ),
    addExerciseToDay: (clientId: string, data: AddExerciseToDayRequest) =>
      apiFetch<PlannedExerciseWithDetails>(
        `/coach/clients/${clientId}/plan/exercises`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      ),
    reorderPlanExercises: (clientId: string, items: ExerciseOrderItem[]) =>
      apiFetch<WeeklyPlanWithExercises>(
        `/coach/clients/${clientId}/plan/reorder`,
        {
          method: 'PUT',
          body: JSON.stringify({ items }),
        }
      ),
    updateDayLabel: (clientId: string, dayIndex: number, dayLabel: string) =>
      apiFetch<void>(
        `/coach/clients/${clientId}/plan/days/${dayIndex}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ day_label: dayLabel }),
        }
      ),
    updatePlannedExercise: (
      clientId: string,
      plannedExerciseId: string,
      data: UpdatePlannedExerciseTargets
    ) =>
      apiFetch<PlannedExerciseWithDetails>(
        `/coach/clients/${clientId}/planned-exercises/${plannedExerciseId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(data),
        }
      ),
    deletePlannedExercise: (clientId: string, plannedExerciseId: string) =>
      apiFetch<void>(
        `/coach/clients/${clientId}/planned-exercises/${plannedExerciseId}`,
        {
          method: 'DELETE',
        }
      ),
  },

  ai: {
    status: () => apiFetch<AiStatusResponse>('/ai/status'),
    listConversations: () => apiFetch<AiConversationSummary[]>('/ai/conversations'),
    createConversation: (data: { target_client_id?: string | null; title?: string | null } = {}) =>
      apiFetch<AiConversationWithMessages>('/ai/conversations', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    getConversation: (id: string) =>
      apiFetch<AiConversationWithMessages>(`/ai/conversations/${id}`),
    deleteConversation: (id: string) =>
      apiFetch<void>(`/ai/conversations/${id}`, {
        method: 'DELETE',
      }),
    generatePlan: (id: string) =>
      apiFetch<AiGeneratePlanResponse>(`/ai/conversations/${id}/generate-plan`, {
        method: 'POST',
      }),
    saveDraft: (id: string, data: { name?: string | null; description?: string | null } = {}) =>
      apiFetch<SavedPlanWithExercises>(`/ai/conversations/${id}/save`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    streamMessage: async (
      conversationId: string,
      content: string,
      onEvent: (event: AiStreamEvent) => void,
      signal?: AbortSignal
    ): Promise<void> => {
      const headers = await getAuthHeader()
      const url = `${BACKEND_URL}/ai/conversations/${conversationId}/messages`

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...headers,
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({ content }),
        signal,
      })

      if (!response.ok) {
        let errorMessage = `Request failed with status ${response.status}`
        try {
          const errorJson = await response.json()
          if (errorJson.error) errorMessage = errorJson.error
          else if (errorJson.message) errorMessage = errorJson.message
        } catch {
          // Non-JSON error response
        }
        throw new Error(errorMessage)
      }

      if (!response.body) {
        throw new Error('Streaming response body is unavailable')
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder('utf-8')
      const parser = new AiSseParser()

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunkText = decoder.decode(value, { stream: true })
          for (const evt of parser.push(chunkText)) {
            onEvent(evt)
          }
        }
        const remaining = decoder.decode()
        if (remaining) {
          for (const evt of parser.push(remaining)) {
            onEvent(evt)
          }
        }
        for (const evt of parser.flush()) {
          onEvent(evt)
        }
      } finally {
        reader.releaseLock()
      }
    },
  },
}
