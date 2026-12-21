-- Migration: Add optional body metrics to user_profiles for cardio calorie estimation

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS height_cm real
    CHECK (height_cm IS NULL OR (height_cm >= 50 AND height_cm <= 300)),
  ADD COLUMN IF NOT EXISTS weight_kg real
    CHECK (weight_kg IS NULL OR (weight_kg >= 20 AND weight_kg <= 500)),
  ADD COLUMN IF NOT EXISTS age integer
    CHECK (age IS NULL OR (age >= 10 AND age <= 120)),
  ADD COLUMN IF NOT EXISTS biological_sex text
    CHECK (biological_sex IS NULL OR biological_sex IN ('male', 'female'));

COMMENT ON COLUMN public.user_profiles.height_cm IS
  'User height in centimeters (50-300), used for BMI and non-exercise VO2max calorie estimation';
COMMENT ON COLUMN public.user_profiles.weight_kg IS
  'User body weight in kilograms (20-500), used for cardio calorie estimation';
COMMENT ON COLUMN public.user_profiles.age IS
  'User age in years (10-120), used for cardio calorie estimation';
COMMENT ON COLUMN public.user_profiles.biological_sex IS
  'Optional biological sex (male or female) for physiological cardio calorie formulas';
