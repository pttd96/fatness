import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  History,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { AiPlanPreview } from './AiPlanPreview'
import type {
  AiConversationSummary,
  AiConversationWithMessages,
  AiMessage,
  AiPlanDraft,
  AiStatusResponse,
  ClientLookupResponse,
  SavedPlanWithExercises,
  UserProfile,
} from '../types'

interface AiPlanStudioProps {
  initialStatus: AiStatusResponse
  isCoach: boolean
  coachClients: ClientLookupResponse[]
  initialClientId?: string | null
  canCreateMoreSavedPlans: boolean
  savedCount: number
  savedLimit: number
  onBack: () => void
  onSavedPlanCreated: (plan: SavedPlanWithExercises) => Promise<void>
  onOpenSavedInEditor: (plan: SavedPlanWithExercises) => void
}

const STARTER_PROMPTS = [
  'Build a weekly workout plan tailored to my saved profile settings.',
  'Create a 4-day Upper/Lower plan with one 20-min Zone 2 cardio finisher.',
  'Design a time-efficient 3-day Full Body plan using supersets where helpful.',
]

export function AiPlanStudio({
  initialStatus,
  isCoach,
  coachClients,
  initialClientId = null,
  canCreateMoreSavedPlans,
  savedCount,
  savedLimit,
  onBack,
  onSavedPlanCreated,
  onOpenSavedInEditor,
}: AiPlanStudioProps) {
  const [status, setStatus] = useState<AiStatusResponse>(initialStatus)
  const [ownProfile, setOwnProfile] = useState<UserProfile | null>(null)
  const [conversations, setConversations] = useState<AiConversationSummary[]>([])
  const [activeConv, setActiveConv] = useState<AiConversationWithMessages | null>(null)
  const [selectedClientId, setSelectedClientId] = useState<string>(
    isCoach && initialClientId ? initialClientId : ''
  )

  const [messages, setMessages] = useState<AiMessage[]>([])
  const [draft, setDraft] = useState<AiPlanDraft | null>(null)
  const [savedPlan, setSavedPlan] = useState<SavedPlanWithExercises | null>(null)

  const [inputText, setInputText] = useState('')
  const [loadingInit, setLoadingInit] = useState(true)
  const [streaming, setStreaming] = useState(false)
  const [streamingAssistantText, setStreamingAssistantText] = useState('')
  const [draftGenerating, setDraftGenerating] = useState(false)
  const [planReady, setPlanReady] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)

  const [chatError, setChatError] = useState<string | null>(null)
  const [chatWarning, setChatWarning] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [mobileTab, setMobileTab] = useState<'chat' | 'preview'>('chat')
  const [unreadPreviewBadge, setUnreadPreviewBadge] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  useEffect(() => {
    scrollToBottom()
  }, [messages, streamingAssistantText, scrollToBottom])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const loadConversation = useCallback(async (id: string) => {
    setChatError(null)
    setChatWarning(null)
    setSaveError(null)
    setSavedPlan(null)
    try {
      const full = await api.ai.getConversation(id)
      setActiveConv(full)
      setMessages(full.messages || [])
      setDraft(full.latest_draft_plan ?? null)
      setPlanReady(Boolean(full.messages?.some((m) => m.role === 'assistant') && !full.latest_draft_plan))
      setSelectedClientId(full.target_client_id || '')
      setHistoryOpen(false)
    } catch (err: any) {
      setChatError(err?.message || 'Failed to load conversation')
    }
  }, [])

  const refreshSidebar = useCallback(async () => {
    try {
      const [list, freshStatus] = await Promise.all([
        api.ai.listConversations(),
        api.ai.status(),
      ])
      setConversations(list)
      setStatus(freshStatus)
    } catch {
      // ignore transient refresh failure
    }
  }, [])

  useEffect(() => {
    let active = true
    async function init() {
      setLoadingInit(true)
      try {
        const [convList, profileRes] = await Promise.allSettled([
          api.ai.listConversations(),
          api.profile.get(),
        ])
        if (!active) return

        if (profileRes.status === 'fulfilled') {
          setOwnProfile(profileRes.value)
        }
        if (convList.status === 'fulfilled') {
          const list = convList.value
          setConversations(list)
          // If deep-linked for a specific client, start fresh for that client;
          // otherwise resume the most recent conversation if one exists.
          if (!initialClientId && list.length > 0) {
            await loadConversation(list[0].id)
          }
        }
      } finally {
        if (active) setLoadingInit(false)
      }
    }
    init()
    return () => {
      active = false
    }
  }, [initialClientId, loadConversation])

  const selectedClient = useMemo(
    () => coachClients.find((c) => c.client_id === selectedClientId) ?? null,
    [coachClients, selectedClientId]
  )

  const targetLabel = useMemo(() => {
    if (activeConv?.target_client_id) {
      return (
        activeConv.target_client_name ||
        activeConv.target_client_email ||
        selectedClient?.display_name ||
        selectedClient?.email ||
        'Client'
      )
    }
    if (isCoach && selectedClient) {
      return selectedClient.display_name || selectedClient.email || 'Client'
    }
    return ownProfile?.display_name || 'Your Profile'
  }, [activeConv, isCoach, selectedClient, ownProfile])

  const profileHints = useMemo(() => {
    const src = isCoach && selectedClient ? selectedClient : ownProfile
    if (!src) return []
    const hints: string[] = []
    if (src.fitness_level) hints.push(`Level: ${src.fitness_level}`)
    if (src.goal) hints.push(`Goal: ${src.goal}`)
    if (src.split_type) hints.push(`Split: ${src.split_type.replace(/_/g, ' ')}`)
    if (src.training_days_per_week) hints.push(`${src.training_days_per_week} days/wk`)
    return hints
  }, [isCoach, selectedClient, ownProfile])

  const handleStartNewChat = () => {
    if (streaming) return
    setActiveConv(null)
    setMessages([])
    setDraft(null)
    setPlanReady(false)
    setSavedPlan(null)
    setChatError(null)
    setChatWarning(null)
    setSaveError(null)
    setHistoryOpen(false)
    setMobileTab('chat')
  }

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await api.ai.deleteConversation(id)
      setConversations((prev) => prev.filter((c) => c.id !== id))
      if (activeConv?.id === id) {
        handleStartNewChat()
      }
      const freshStatus = await api.ai.status()
      setStatus(freshStatus)
    } catch (err: any) {
      setChatError(err?.message || 'Failed to delete conversation')
    }
  }

  const handleStopStream = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreaming(false)
    setDraftGenerating(false)
  }

  const handleSendMessage = async (rawText?: string) => {
    const content = (rawText ?? inputText).trim()
    if (!content || streaming) return

    if (!status.ai_ready) {
      setChatError(
        'AI Plan Builder is enabled, but the server LLM_API_KEY is not configured yet.'
      )
      return
    }
    if (content.length > status.max_message_chars) {
      setChatError(`Message must be at most ${status.max_message_chars} characters.`)
      return
    }

    setChatError(null)
    setChatWarning(null)
    setSaveError(null)
    setInputText('')

    let conv = activeConv
    try {
      if (!conv) {
        conv = await api.ai.createConversation({
          target_client_id: isCoach && selectedClientId ? selectedClientId : null,
        })
        setActiveConv(conv)
      }
    } catch (err: any) {
      setChatError(err?.message || 'Failed to start AI conversation')
      setInputText(content)
      return
    }

    const tempUserMsg: AiMessage = {
      id: `temp-user-${Date.now()}`,
      conversation_id: conv.id,
      role: 'user',
      content,
      draft_plan: null,
      created_at: new Date().toISOString(),
    }

    setMessages((prev) => [...prev, tempUserMsg])
    setStreaming(true)
    setStreamingAssistantText('')
    setDraftGenerating(false)

    const controller = new AbortController()
    abortRef.current = controller

    let accumulatedText = ''
    let receivedDraft: AiPlanDraft | null = null
    let streamErrored = false

    try {
      await api.ai.streamMessage(
        conv.id,
        content,
        (evt) => {
          switch (evt.type) {
            case 'token':
              accumulatedText += evt.text
              setStreamingAssistantText(accumulatedText)
              break
            case 'plan_ready':
              setPlanReady(true)
              break
            case 'draft_generating':
              setDraftGenerating(true)
              break
            case 'draft_plan':
              receivedDraft = evt.draft
              setDraft(evt.draft)
              setSavedPlan(null)
              setPlanReady(false)
              setDraftGenerating(false)
              setUnreadPreviewBadge(true)
              break
            case 'warning':
              setChatWarning(evt.message)
              setDraftGenerating(false)
              break
            case 'error':
              streamErrored = true
              setChatError(evt.message)
              setDraftGenerating(false)
              break
            case 'done': {
              const finalText = evt.payload.assistant_text || accumulatedText
              setMessages((prev) => {
                const updated = prev.map((m) =>
                  m.id === tempUserMsg.id ? { ...m, id: evt.payload.user_message_id } : m
                )
                return [
                  ...updated,
                  {
                    id: evt.payload.assistant_message_id || `assistant-${Date.now()}`,
                    conversation_id: conv!.id,
                    role: 'assistant',
                    content: finalText,
                    draft_plan: receivedDraft,
                    created_at: new Date().toISOString(),
                  },
                ]
              })
              setStreamingAssistantText('')
              setDraftGenerating(false)
              if (typeof evt.payload.plan_ready === 'boolean') {
                setPlanReady(evt.payload.plan_ready)
              }
              setStatus((prev) => ({
                ...prev,
                daily_used: evt.payload.daily_used,
                daily_limit: evt.payload.daily_limit,
                remaining: evt.payload.remaining,
              }))
              setActiveConv((prev) =>
                prev
                  ? {
                      ...prev,
                      user_turn_count: evt.payload.user_turn_count,
                      latest_draft_plan: receivedDraft ?? prev.latest_draft_plan,
                    }
                  : prev
              )
              break
            }
          }
        },
        controller.signal
      )

      if (!streamErrored) {
        await refreshSidebar()
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setChatError(err?.message || 'Failed to receive AI response')
        // Remove optimistic user message only if backend rejected before persistence
        setMessages((prev) => prev.filter((m) => m.id !== tempUserMsg.id))
        setInputText(content)
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
      setDraftGenerating(false)
      setStreamingAssistantText('')
    }
  }

  const handleGeneratePlan = async () => {
    if (!activeConv || streaming || draftGenerating || turnLimitReached || quotaExhausted || !status.ai_ready) {
      return
    }
    setChatError(null)
    setChatWarning(null)
    setSaveError(null)
    setDraftGenerating(true)
    try {
      const res = await api.ai.generatePlan(activeConv.id)
      setDraft(res.draft)
      setSavedPlan(null)
      setPlanReady(false)
      setUnreadPreviewBadge(true)
      setMessages((prev) => [
        ...prev,
        {
          id: `user-gen-${Date.now()}`,
          conversation_id: activeConv.id,
          role: 'user',
          content: 'Generate structured weekly plan preview.',
          draft_plan: null,
          created_at: new Date().toISOString(),
        },
        res.message,
      ])
      setStatus((prev) => ({
        ...prev,
        daily_used: res.daily_used,
        daily_limit: res.daily_limit,
        remaining: res.remaining,
      }))
      setActiveConv((prev) =>
        prev
          ? {
              ...prev,
              user_turn_count: res.user_turn_count,
              latest_draft_plan: res.draft,
            }
          : prev
      )
      await refreshSidebar()
    } catch (err: any) {
      setChatError(err?.message || 'Failed to generate structured plan preview')
    } finally {
      setDraftGenerating(false)
    }
  }

  const handleSaveToMyPlans = async (customName: string) => {
    if (!activeConv || !draft) return
    setSavingDraft(true)
    setSaveError(null)
    try {
      const created = await api.ai.saveDraft(activeConv.id, {
        name: customName,
        description: draft.description,
      })
      setSavedPlan(created)
      await onSavedPlanCreated(created)
      await refreshSidebar()
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to save AI plan')
    } finally {
      setSavingDraft(false)
    }
  }

  const currentTurns = activeConv?.user_turn_count ?? messages.filter((m) => m.role === 'user').length
  const turnLimitReached = currentTurns >= status.max_turns_per_conversation
  const quotaExhausted = status.remaining <= 0

  return (
    <div className="max-w-7xl mx-auto space-y-4 pb-8">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all flex-shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Plans
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                AI Plan Builder
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {status.access_role === 'ADMIN' ? 'ADMIN' : 'VIP'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Context: <span className="font-semibold text-slate-700 dark:text-slate-300">{targetLabel}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Coach Client Selector (editable before first message of a conversation) */}
          {isCoach && coachClients.length > 0 && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
              <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <select
                aria-label="Select target profile"
                disabled={Boolean(activeConv) || streaming}
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                className="bg-transparent text-slate-800 dark:text-slate-200 font-semibold text-xs outline-none disabled:opacity-60 max-w-[160px]"
              >
                <option value="">For: Myself</option>
                {coachClients.map((c) => (
                  <option key={c.client_id} value={c.client_id}>
                    Client: {c.display_name || c.email || c.client_id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Daily Quota Pill */}
          <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <span className="font-mono font-extrabold text-slate-900 dark:text-white">
              {status.remaining}
            </span>{' '}
            / {status.daily_limit} msgs left today
          </div>

          {/* History Toggle */}
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all"
          >
            <History className="w-3.5 h-3.5" />
            Chats ({conversations.length}/{status.max_conversations})
          </button>

          {/* New Chat */}
          <button
            type="button"
            disabled={streaming}
            onClick={handleStartNewChat}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition-all"
          >
            <Plus className="w-3.5 h-3.5 stroke-[3]" />
            New Chat
          </button>
        </div>
      </div>

      {/* Collapsible Conversation History Drawer */}
      {historyOpen && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recent AI Conversations
            </h2>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No saved AI conversations yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {conversations.map((c) => {
                const isSelected = activeConv?.id === c.id
                return (
                  <div
                    key={c.id}
                    onClick={() => loadConversation(c.id)}
                    className={`cursor-pointer p-3 rounded-xl border transition-all flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-emerald-400 dark:hover:border-emerald-700'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {c.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                        <span>{c.user_turn_count} turns</span>
                        {c.has_draft && (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            · Draft ready
                          </span>
                        )}
                        {c.target_client_name && <span>· {c.target_client_name}</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Delete conversation"
                      onClick={(e) => handleDeleteConversation(c.id, e)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex-shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Server Config Notice */}
      {!status.ai_ready && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>
            AI Plan Builder is enabled, but <code className="font-mono">LLM_API_KEY</code> is not
            set on the backend yet.
          </span>
        </div>
      )}

      {/* Mobile Tab Toggle */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setMobileTab('chat')}
          className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
            mobileTab === 'chat'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Chat
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileTab('preview')
            setUnreadPreviewBadge(false)
          }}
          className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all relative ${
            mobileTab === 'preview'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Plan Preview
          {unreadPreviewBadge && (
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          )}
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[68vh] lg:h-[calc(100vh-15rem)]">
        {/* Left: Chat Panel */}
        <div
          className={`${
            mobileTab === 'chat' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-7 flex-col rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden`}
        >
          {/* Messages List */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {loadingInit ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                Loading AI workspace...
              </div>
            ) : messages.length === 0 && !streaming ? (
              <div className="h-full flex flex-col items-center justify-center text-center space-y-5 py-8">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <Bot className="w-6 h-6" />
                </div>
                <div className="space-y-1.5 max-w-md">
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Discuss Your Weekly Plan with AI Coach
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    I&apos;ll use{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {targetLabel}
                    </span>
                    &apos;s settings and strictly pick from exercises available in Fatness.
                  </p>
                </div>

                <div className="w-full max-w-lg space-y-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={quotaExhausted || !status.ai_ready}
                      onClick={() => handleSendMessage(prompt)}
                      className="w-full text-left px-4 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-all disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => {
                  const isUser = msg.role === 'user'
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      {!isUser && (
                        <div className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-300 flex-shrink-0 mt-0.5">
                          <Bot className="w-4 h-4" />
                        </div>
                      )}
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                          isUser
                            ? 'bg-emerald-600 text-white rounded-tr-sm shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-tl-sm border border-slate-200/70 dark:border-slate-700/70'
                        }`}
                      >
                        {msg.content}
                      </div>
                      {isUser && (
                        <div className="w-7 h-7 rounded-xl bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 flex-shrink-0 mt-0.5">
                          <User className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                  )
                })}

                {streaming && (
                  <div className="flex items-start gap-2.5 justify-start">
                    <div className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-300 flex-shrink-0 mt-0.5">
                      <Bot className="w-4 h-4 animate-pulse" />
                    </div>
                    <div className="max-w-[85%] rounded-2xl rounded-tl-sm px-4 py-3 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200/70 dark:border-slate-700/70">
                      {streamingAssistantText || (
                        <span className="text-slate-500 dark:text-slate-400 italic">
                          Thinking...
                        </span>
                      )}
                      <span className="inline-block w-1.5 h-4 bg-emerald-500 ml-1 align-middle animate-pulse" />
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Alerts */}
          {(chatError || chatWarning) && (
            <div className="px-4 pb-2 space-y-1.5">
              {chatWarning && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{chatWarning}</span>
                </div>
              )}
              {chatError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{chatError}</span>
                </div>
              )}
            </div>
          )}

          {/* Step 2 CTA Banner when AI proposed a plan */}
          {planReady && !streaming && !draftGenerating && !turnLimitReached && !quotaExhausted && status.ai_ready && (
            <div className="px-4 pb-2">
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs text-emerald-900 dark:text-emerald-200 font-semibold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                  <span>Ready to build the structured weekly plan preview?</span>
                </div>
                <button
                  type="button"
                  onClick={handleGeneratePlan}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm flex-shrink-0 transition-all"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Plan Preview
                </button>
              </div>
            </div>
          )}

          {/* Composer */}
          <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 space-y-2">
            {(turnLimitReached || quotaExhausted) && (
              <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                {quotaExhausted
                  ? 'Daily AI message quota reached (resets at 00:00 UTC).'
                  : `Conversation turn limit reached (${status.max_turns_per_conversation} messages). Save your draft or start a New Chat.`}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleSendMessage()
              }}
              className="flex items-end gap-2"
            >
              <textarea
                rows={2}
                maxLength={status.max_message_chars}
                disabled={streaming || turnLimitReached || quotaExhausted || !status.ai_ready}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSendMessage()
                  }
                }}
                placeholder="Ask AI Coach to design or tweak your weekly plan... (Enter to send)"
                className="flex-1 resize-none px-3.5 py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 text-xs sm:text-sm focus:border-emerald-500 outline-none disabled:opacity-60"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopStream}
                  className="px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-sm flex-shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    !inputText.trim() || turnLimitReached || quotaExhausted || !status.ai_ready
                  }
                  className="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-md shadow-emerald-600/20 flex-shrink-0 transition-all"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              )}
            </form>

            <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 px-1">
              <span>
                Turn {currentTurns} / {status.max_turns_per_conversation}
              </span>
              <span>
                {inputText.length} / {status.max_message_chars}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Live Plan Preview */}
        <div
          className={`${
            mobileTab === 'preview' ? 'block' : 'hidden'
          } lg:block lg:col-span-5 h-full`}
        >
          <AiPlanPreview
            draft={draft}
            generating={draftGenerating}
            canGeneratePlan={
              Boolean(activeConv) &&
              messages.some((m) => m.role === 'assistant') &&
              !streaming &&
              !draftGenerating &&
              !turnLimitReached &&
              !quotaExhausted &&
              status.ai_ready
            }
            planReady={planReady}
            saving={savingDraft}
            savedPlan={savedPlan}
            saveError={saveError}
            canCreateMoreSavedPlans={canCreateMoreSavedPlans}
            savedCount={savedCount}
            savedLimit={savedLimit}
            targetLabel={targetLabel}
            profileHints={profileHints}
            onGeneratePlan={handleGeneratePlan}
            onSaveToMyPlans={handleSaveToMyPlans}
            onOpenSavedInEditor={onOpenSavedInEditor}
            onBackToPlans={onBack}
          />
        </div>
      </div>
    </div>
  )
}
