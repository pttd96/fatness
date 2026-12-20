-- Migration: Add superset grouping and optional rest time to planned_exercises

ALTER TABLE public.planned_exercises
  ADD COLUMN IF NOT EXISTS superset_group text,
  ADD COLUMN IF NOT EXISTS rest_seconds integer CHECK (rest_seconds IS NULL OR rest_seconds >= 0);

COMMENT ON COLUMN public.planned_exercises.superset_group IS
  'Shared group identifier (e.g. SUPERSET_<id>) linking exercises executed together in a superset';
COMMENT ON COLUMN public.planned_exercises.rest_seconds IS
  'Optional rest duration in seconds (between sets for solo exercises, between exercises on superset connectors, or after the round on the final superset exercise)';

CREATE INDEX IF NOT EXISTS idx_planned_exercises_superset_group
  ON public.planned_exercises (weekly_plan_id, day_index, superset_group)
  WHERE superset_group IS NOT NULL;
