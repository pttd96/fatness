-- Migration: Create saved_plans and saved_plan_exercises tables
-- Personal reusable workout plan collections for both coaches and clients,
-- structured with sharing-ready columns (visibility, share_slug, forked_from_id, metadata).

CREATE TABLE public.saved_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text,
  split_type text NOT NULL DEFAULT 'custom',
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'unlisted', 'public')),
  share_slug text,
  forked_from_id uuid REFERENCES public.saved_plans (id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.saved_plans IS
  'Reusable workout plan templates saved in a user''s personal collection (quotas enforced per role in backend: 5 for CLIENT, 20 for COACH)';
COMMENT ON COLUMN public.saved_plans.visibility IS
  'Access level for future plan sharing: private (default), unlisted (link-only), or public';
COMMENT ON COLUMN public.saved_plans.share_slug IS
  'Optional unique URL slug reserved for future plan sharing';
COMMENT ON COLUMN public.saved_plans.forked_from_id IS
  'Optional parent saved_plan id when cloned from a shared plan';

CREATE INDEX idx_saved_plans_user_updated
  ON public.saved_plans (user_id, updated_at DESC);

CREATE UNIQUE INDEX uq_saved_plans_share_slug
  ON public.saved_plans (share_slug)
  WHERE share_slug IS NOT NULL;

CREATE TABLE public.saved_plan_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  saved_plan_id uuid NOT NULL REFERENCES public.saved_plans (id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES public.exercises (id) ON DELETE CASCADE,
  day_label text NOT NULL,
  day_index integer NOT NULL CHECK (day_index >= 1),
  exercise_order integer NOT NULL CHECK (exercise_order >= 1),
  target_sets integer,
  target_reps text,
  target_weight_kg real,
  target_duration_minutes integer
    CHECK (target_duration_minutes IS NULL OR target_duration_minutes > 0),
  target_distance_km real
    CHECK (target_distance_km IS NULL OR target_distance_km >= 0),
  target_intensity text,
  coaching_notes text,
  superset_group text,
  rest_seconds integer
    CHECK (rest_seconds IS NULL OR rest_seconds >= 0)
);

COMMENT ON TABLE public.saved_plan_exercises IS
  'Exercises and target parameters belonging to a saved_plan (date- and log-agnostic)';

CREATE INDEX idx_saved_plan_exercises_plan_order
  ON public.saved_plan_exercises (saved_plan_id, day_index, exercise_order);

CREATE INDEX idx_saved_plan_exercises_superset_group
  ON public.saved_plan_exercises (saved_plan_id, day_index, superset_group)
  WHERE superset_group IS NOT NULL;

-- =============================================================================
-- Row Level Security (RLS)
-- =============================================================================
ALTER TABLE public.saved_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_plan_exercises ENABLE ROW LEVEL SECURITY;

-- Owner policies for saved_plans
CREATE POLICY "Users can view their own saved plans"
  ON public.saved_plans FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "Users can insert their own saved plans"
  ON public.saved_plans FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can update their own saved plans"
  ON public.saved_plans FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users can delete their own saved plans"
  ON public.saved_plans FOR DELETE
  USING (user_id = auth.uid());

-- Owner policies for saved_plan_exercises (ownership verified via saved_plans)
CREATE POLICY "Users can view their own saved plan exercises"
  ON public.saved_plan_exercises FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.saved_plans sp
      WHERE sp.id = saved_plan_exercises.saved_plan_id
        AND sp.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert their own saved plan exercises"
  ON public.saved_plan_exercises FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.saved_plans sp
      WHERE sp.id = saved_plan_exercises.saved_plan_id
        AND sp.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update their own saved plan exercises"
  ON public.saved_plan_exercises FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.saved_plans sp
      WHERE sp.id = saved_plan_exercises.saved_plan_id
        AND sp.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.saved_plans sp
      WHERE sp.id = saved_plan_exercises.saved_plan_id
        AND sp.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete their own saved plan exercises"
  ON public.saved_plan_exercises FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.saved_plans sp
      WHERE sp.id = saved_plan_exercises.saved_plan_id
        AND sp.user_id = auth.uid()
    )
  );
