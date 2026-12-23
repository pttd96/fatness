# 🤖 AGENTS.md — Agent System Guide for Fatness

Welcome, AI Agent! This file is your primary orientation guide. Read this before attempting any file modifications.

For detailed architecture, DB schemas, and full API references, see **[`TECHNICAL_DOCS.md`](TECHNICAL_DOCS.md)**.

---

## ⚡ Instant Page-to-File Lookup

When the user asks you to implement, modify, or debug a feature on any page, use this map:

- **Dashboard / Weekly Split Overview:**
  - File: [`frontend/src/pages/Dashboard.tsx`](frontend/src/pages/Dashboard.tsx)
  - Features: Weekly completion bar, Read-only session cards with superset & cardio summaries, Workout launcher, Edit/New Split links routing to Plan Builder.
- **Workout Logging Session:**
  - File: [`frontend/src/pages/Workout.tsx`](frontend/src/pages/Workout.tsx)
  - Features: Previous/Next day switch, Set logging textarea, Target parameters, Form tutorial link.
- **Plan Builder (Collapsible Plans Hub, AI Plan Builder & Focused Editor):**
  - File: [`frontend/src/pages/PlanBuilder.tsx`](frontend/src/pages/PlanBuilder.tsx)
  - Components: [`frontend/src/components/PlanListCard.tsx`](frontend/src/components/PlanListCard.tsx), [`frontend/src/components/PlanEditorView.tsx`](frontend/src/components/PlanEditorView.tsx), [`frontend/src/components/AiPlanStudio.tsx`](frontend/src/components/AiPlanStudio.tsx), [`frontend/src/components/AiPlanPreview.tsx`](frontend/src/components/AiPlanPreview.tsx), [`frontend/src/components/SharePlanModal.tsx`](frontend/src/components/SharePlanModal.tsx), [`frontend/src/components/PlanBuilderRow.tsx`](frontend/src/components/PlanBuilderRow.tsx)
  - Helpers: [`frontend/src/lib/planBuilder.ts`](frontend/src/lib/planBuilder.ts), [`frontend/src/lib/aiStream.ts`](frontend/src/lib/aiStream.ts)
  - Features: Unified collapsible Plans List Hub (single pinned Active plan with Effective Date, `By You` / `From <Creator>` / `From AI Coach` provenance labels, Saved Plans with strict 5 client / 20 coach limit, direct email Plan Sharing + notifications, Edit & Delete, Set Active & Coach Send-to-Client), **AI Weekly Plan Builder** (`FEATURE_AI_PLANNER=1` + `VIP_USER`/`ADMIN` in `public.user_roles`, SSE streaming chat + strict catalog-validated live plan preview + explicit Save as `From AI Coach` + Coach client-context support), Focused full-page Editor (`← Back to My Plans`, log-preserving Active+Saved sync, drag-and-drop block reordering, supersets, Roll Over to Next Week, and Coach Client deep-links `/builder?clientId=...&mode=edit|new|ai`).
- **Exercise Catalog / Movement Library:**
  - Files: [`frontend/src/pages/ExerciseCatalog.tsx`](frontend/src/pages/ExerciseCatalog.tsx), [`frontend/src/pages/ExerciseDetail.tsx`](frontend/src/pages/ExerciseDetail.tsx) (`/exercises/:id`)
  - Components: [`frontend/src/components/ExerciseDetailModal.tsx`](frontend/src/components/ExerciseDetailModal.tsx), [`frontend/src/components/YouTubeEmbedPlayer.tsx`](frontend/src/components/YouTubeEmbedPlayer.tsx)
  - Features: Muscle group filters, Exercise search, Create/Edit exercise modal, In-app YouTube video playback (modal + shareable detail page via `GET /exercises/:id`).
- **User Settings & Profile:**
  - File: [`frontend/src/pages/Settings.tsx`](frontend/src/pages/Settings.tsx)
  - Features: Fitness level, Goals, Preferred split, Training days slider, Equipment notes.
- **Coach Portal & Client Roster:**
  - File: [`frontend/src/pages/CoachClients.tsx`](frontend/src/pages/CoachClients.tsx)
  - Features: Roster KPI summary, Client status cards with weekly progress bars, Email-based lookup & `?email=` notification deep-link, Read-only session & athlete log preview, Direct Edit/Create/Roll Over actions routing into Plan Builder (spared for future client analytics).
- **Authentication & Login:**
  - File: [`frontend/src/pages/Login.tsx`](frontend/src/pages/Login.tsx)
  - Features: Supabase Sign In / Sign Up, email verification.
- **Navbar, Header & Theme Toggle:**
  - File: [`frontend/src/components/Layout.tsx`](frontend/src/components/Layout.tsx)
  - Hook: [`frontend/src/hooks/useTheme.tsx`](frontend/src/hooks/useTheme.tsx)

---

## 🛠️ Backend Endpoints & Files

All backend code lives in [`backend/`](backend/):

- **Route registration:** [`backend/src/main.rs`](backend/src/main.rs) (Axum 0.8)
- **Profile endpoints:** [`backend/src/handlers/profile.rs`](backend/src/handlers/profile.rs)
- **Coach endpoints & client plan editing:** [`backend/src/handlers/coach.rs`](backend/src/handlers/coach.rs)
- **Exercise catalog endpoints:** [`backend/src/handlers/exercises.rs`](backend/src/handlers/exercises.rs)
- **Plan & Plan Exercises endpoints:** [`backend/src/handlers/plans.rs`](backend/src/handlers/plans.rs)
- **Saved Plan Collection & Sharing endpoints:** [`backend/src/handlers/saved_plans.rs`](backend/src/handlers/saved_plans.rs) (`/saved-plans`, `/saved-plans/{id}`, `/saved-plans/{id}/share`)
- **AI Weekly Plan Builder endpoints & services:** [`backend/src/handlers/ai.rs`](backend/src/handlers/ai.rs) (`/ai/status`, `/ai/conversations`, `/ai/conversations/{id}`, `/ai/conversations/{id}/messages` [SSE], `/ai/conversations/{id}/save`), [`backend/src/services/ai_prompt.rs`](backend/src/services/ai_prompt.rs), [`backend/src/services/plan_generator.rs`](backend/src/services/plan_generator.rs), [`backend/src/services/exercise_matcher.rs`](backend/src/services/exercise_matcher.rs)
- **Workout Log & Delete Planned Exercise:** [`backend/src/handlers/logs.rs`](backend/src/handlers/logs.rs)
- **Supabase ES256 Auth Middleware:** [`backend/src/middleware/auth.rs`](backend/src/middleware/auth.rs)
- **Data Models:** [`backend/src/models/`](backend/src/models/)

---

## 🚨 Critical Agent Rules

1. **NO `/api/` Prefix:** Backend routes do NOT use `/api/`. They are `/plans`, `/exercises`, `/profile`, etc.
2. **Role-Based Permissions & AI Access Control:**
   - All users default to `CLIENT` in `public.user_profiles.role`. The `COACH` role is granted via manual SQL (`UPDATE public.user_profiles SET role = 'COACH' WHERE email = '...';`). Ensure `isCoach` is checked before rendering coach actions or hitting `/coach/*` endpoints.
   - AI Weekly Plan Builder is gated behind **both** the runtime feature flag `FEATURE_AI_PLANNER=1` (`0` by default) **and** `public.user_roles.role IN ('VIP_USER', 'ADMIN')` (missing rows default to `NORMAL_USER`). Grant AI access via manual SQL:
     ```sql
     INSERT INTO public.user_roles (user_id, role)
     SELECT id, 'VIP_USER' FROM auth.users WHERE email = '...'
     ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now();
     ```
3. **Always Add Dark Mode Classes:** Ensure every UI element has `dark:...` Tailwind classes.
4. **Never Wipe Workout Logs:** When updating or modifying planned exercises, keep `actual_log` and `logged_at` intact.
5. **Pre-Commit Verification:**
   - Frontend: `cd frontend && npm run build`
   - Backend: `cd backend && cargo check`
6. **Database Migrations:** Place new SQL migrations in [`supabase/migrations/`](supabase/migrations/). Pushing to `main` (or opening a PR) triggers [`.github/workflows/deploy-migrations.yml`](.github/workflows/deploy-migrations.yml), which automatically performs a dry-run check and applies pending migrations to the hosted Supabase database.
