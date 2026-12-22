-- Migration: Link weekly_plans to saved_plans via optional saved_plan_id
-- Allows Plan Builder to identify which saved plan is currently active vs. "Not Saved"
-- (e.g., plans assigned by a coach, shared by another user, or legacy weekly plans).

ALTER TABLE public.weekly_plans
  ADD COLUMN IF NOT EXISTS saved_plan_id uuid
    REFERENCES public.saved_plans (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.weekly_plans.saved_plan_id IS
  'Optional reference to the owner''s saved_plans record when this weekly plan is linked to a saved template; NULL means Not Saved';

CREATE INDEX IF NOT EXISTS idx_weekly_plans_saved_plan_id
  ON public.weekly_plans (saved_plan_id)
  WHERE saved_plan_id IS NOT NULL;
