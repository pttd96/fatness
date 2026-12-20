-- Migration: Add exercise_type ('strength' | 'cardio') to exercises and cardio target columns to planned_exercises

ALTER TABLE public.exercises
  ADD COLUMN IF NOT EXISTS exercise_type text NOT NULL DEFAULT 'strength'
    CHECK (exercise_type IN ('strength', 'cardio')),
  ALTER COLUMN muscle_group DROP NOT NULL;

ALTER TABLE public.exercises
  DROP CONSTRAINT IF EXISTS exercises_strength_requires_muscle_group;

ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_strength_requires_muscle_group
    CHECK (exercise_type <> 'strength' OR muscle_group IS NOT NULL);

COMMENT ON COLUMN public.exercises.exercise_type IS
  'Training modality of the exercise: strength or cardio';
COMMENT ON COLUMN public.exercises.muscle_group IS
  'Target muscle group (required for strength exercises, optional for cardio)';

CREATE INDEX IF NOT EXISTS idx_exercises_exercise_type
  ON public.exercises (exercise_type);

ALTER TABLE public.planned_exercises
  ADD COLUMN IF NOT EXISTS target_duration_minutes integer
    CHECK (target_duration_minutes IS NULL OR target_duration_minutes > 0),
  ADD COLUMN IF NOT EXISTS target_distance_km real
    CHECK (target_distance_km IS NULL OR target_distance_km >= 0),
  ADD COLUMN IF NOT EXISTS target_intensity text;

COMMENT ON COLUMN public.planned_exercises.target_duration_minutes IS
  'Planned duration in minutes for cardio exercises';
COMMENT ON COLUMN public.planned_exercises.target_distance_km IS
  'Optional planned distance in kilometers for cardio exercises';
COMMENT ON COLUMN public.planned_exercises.target_intensity IS
  'Optional target intensity/pace/incline/HR zone for cardio exercises (e.g. Zone 2, Incline 12 · 5 km/h)';
