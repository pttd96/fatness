-- Migration: Add created_by to saved_plans, backfill unlinked active weekly_plans into saved_plans,
-- and allow 'plan_shared' notification type.

-- 1. Add provenance column to saved_plans
ALTER TABLE public.saved_plans
  ADD COLUMN IF NOT EXISTS created_by text;

COMMENT ON COLUMN public.saved_plans.created_by IS
  'Email of the user or coach who created or shared this plan';

-- 2. Backfill existing saved_plans.created_by with owner email
UPDATE public.saved_plans sp
SET created_by = COALESCE(
  (SELECT up.email FROM public.user_profiles up WHERE up.user_id = sp.user_id LIMIT 1),
  (SELECT u.email FROM auth.users u WHERE u.id = sp.user_id LIMIT 1)
)
WHERE sp.created_by IS NULL;

-- 3. Backfill any existing active weekly_plans with saved_plan_id IS NULL into saved_plans
DO $$
DECLARE
  wp RECORD;
  new_sp_id uuid;
  owner_email text;
  derived_name text;
BEGIN
  FOR wp IN
    SELECT w.id, w.user_id, w.split_type, w.created_by, w.created_at
    FROM public.weekly_plans w
    WHERE w.status = 'active'
      AND w.saved_plan_id IS NULL
  LOOP
    SELECT COALESCE(
      (SELECT up.email FROM public.user_profiles up WHERE up.user_id = wp.user_id LIMIT 1),
      (SELECT u.email FROM auth.users u WHERE u.id = wp.user_id LIMIT 1)
    ) INTO owner_email;

    derived_name := INITCAP(REPLACE(COALESCE(NULLIF(BTRIM(wp.split_type), ''), 'custom'), '_', ' '));

    INSERT INTO public.saved_plans (
      user_id, name, description, split_type, visibility, created_by, metadata, created_at, updated_at
    )
    VALUES (
      wp.user_id,
      derived_name,
      NULL,
      COALESCE(NULLIF(BTRIM(wp.split_type), ''), 'custom'),
      'private',
      COALESCE(NULLIF(BTRIM(wp.created_by), ''), owner_email),
      '{}'::jsonb,
      wp.created_at,
      now()
    )
    RETURNING id INTO new_sp_id;

    INSERT INTO public.saved_plan_exercises (
      saved_plan_id, exercise_id, day_label, day_index, exercise_order,
      target_sets, target_reps, target_weight_kg,
      target_duration_minutes, target_distance_km, target_intensity,
      coaching_notes, superset_group, rest_seconds
    )
    SELECT
      new_sp_id, pe.exercise_id, pe.day_label, pe.day_index, pe.exercise_order,
      pe.target_sets, pe.target_reps, pe.target_weight_kg,
      pe.target_duration_minutes, pe.target_distance_km, pe.target_intensity,
      pe.coaching_notes, pe.superset_group, pe.rest_seconds
    FROM public.planned_exercises pe
    WHERE pe.weekly_plan_id = wp.id;

    UPDATE public.weekly_plans
    SET saved_plan_id = new_sp_id
    WHERE id = wp.id;
  END LOOP;
END $$;

-- 4. Allow 'plan_shared' in notifications_type_check
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (
    type IN (
      'plan_completed',
      'plan_created',
      'plan_updated',
      'plan_replaced',
      'plan_shared',
      'exercise_completed'
    )
  );
