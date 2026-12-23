-- Migration: Create user_roles access-tier table (NORMAL_USER, VIP_USER, ADMIN)
-- Separate from user_profiles.role (CLIENT, COACH).
-- No data backfill: users without a row default to NORMAL_USER in backend access checks.

CREATE TABLE public.user_roles (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'NORMAL_USER'
    CHECK (role IN ('NORMAL_USER', 'VIP_USER', 'ADMIN')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.user_roles IS
  'Access/entitlement tier per user (NORMAL_USER, VIP_USER, ADMIN). Managed manually via SQL; users without a row default to NORMAL_USER.';
COMMENT ON COLUMN public.user_roles.role IS
  'Access tier controlling gated features such as AI Plan Builder (VIP_USER and ADMIN only).';

CREATE INDEX idx_user_roles_role ON public.user_roles (role);

-- =============================================================================
-- Row Level Security (RLS)
-- =============================================================================
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Users can only read their own access role.
-- Intentionally NO INSERT / UPDATE / DELETE policies for authenticated or anon users
-- to prevent self-escalation; roles are managed exclusively via privileged SQL.
CREATE POLICY "Users can view their own access role"
  ON public.user_roles FOR SELECT
  USING (user_id = auth.uid());
