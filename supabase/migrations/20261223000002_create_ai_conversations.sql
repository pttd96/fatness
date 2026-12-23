-- Migration: Create ai_conversations and ai_messages tables for conversational AI Weekly Plan Builder

CREATE TABLE public.ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  target_client_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'New AI Plan Chat'
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  latest_draft_plan jsonb,
  saved_plan_id uuid REFERENCES public.saved_plans (id) ON DELETE SET NULL,
  model_used text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.ai_conversations IS
  'Persisted multi-turn AI Plan Builder conversations owned by a user (optional target_client_id when used by a COACH for a client).';
COMMENT ON COLUMN public.ai_conversations.latest_draft_plan IS
  'Latest backend-validated AiPlanDraft JSONB produced in this conversation.';
COMMENT ON COLUMN public.ai_conversations.saved_plan_id IS
  'Optional reference to the saved_plans row created when the user explicitly saved the AI draft.';

CREATE INDEX idx_ai_conversations_user_updated
  ON public.ai_conversations (user_id, updated_at DESC);

CREATE TABLE public.ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.ai_conversations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  draft_plan jsonb,
  prompt_tokens integer,
  completion_tokens integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.ai_messages IS
  'Individual user and assistant messages belonging to an ai_conversation; user rows are also counted for UTC daily AI quotas.';

CREATE INDEX idx_ai_messages_conversation_created
  ON public.ai_messages (conversation_id, created_at ASC);

-- Fast per-user daily quota lookup
CREATE INDEX idx_ai_messages_user_role_created
  ON public.ai_messages (user_id, role, created_at DESC);

-- Fast global daily circuit-breaker lookup
CREATE INDEX idx_ai_messages_role_created
  ON public.ai_messages (role, created_at DESC);

-- =============================================================================
-- Row Level Security (RLS)
-- =============================================================================
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

-- Owner policies for ai_conversations
CREATE POLICY "Users can view their own AI conversations"
  ON public.ai_conversations FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "Users can insert their own AI conversations"
  ON public.ai_conversations FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can update their own AI conversations"
  ON public.ai_conversations FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can delete their own AI conversations"
  ON public.ai_conversations FOR DELETE
  USING (user_id = auth.uid());

-- Owner policies for ai_messages (verified via both user_id and parent conversation)
CREATE POLICY "Users can view their own AI messages"
  ON public.ai_messages FOR SELECT
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert their own AI messages"
  ON public.ai_messages FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete their own AI messages"
  ON public.ai_messages FOR DELETE
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.ai_conversations c
      WHERE c.id = ai_messages.conversation_id
        AND c.user_id = auth.uid()
    )
  );
