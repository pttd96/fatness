# ADR-0002: AI Weekly Plan Builder (Conversational LLM Assistant)

- **Status:** Accepted
- **Date:** 2026-12-23
- **Decision Makers:** Fatness Maintainers
- **Related Files:**
  - [`supabase/migrations/20261223000001_create_user_roles.sql`](../../supabase/migrations/20261223000001_create_user_roles.sql)
  - [`supabase/migrations/20261223000002_create_ai_conversations.sql`](../../supabase/migrations/20261223000002_create_ai_conversations.sql)
  - [`backend/src/config.rs`](../../backend/src/config.rs)
  - [`backend/src/middleware/auth.rs`](../../backend/src/middleware/auth.rs)
  - [`backend/src/models/ai.rs`](../../backend/src/models/ai.rs)
  - [`backend/src/services/ai_prompt.rs`](../../backend/src/services/ai_prompt.rs)
  - [`backend/src/services/exercise_matcher.rs`](../../backend/src/services/exercise_matcher.rs)
  - [`backend/src/services/plan_generator.rs`](../../backend/src/services/plan_generator.rs)
  - [`backend/src/handlers/ai.rs`](../../backend/src/handlers/ai.rs)
  - [`frontend/src/components/AiPlanStudio.tsx`](../../frontend/src/components/AiPlanStudio.tsx)
  - [`frontend/src/components/AiPlanPreview.tsx`](../../frontend/src/components/AiPlanPreview.tsx)
  - [`frontend/src/pages/PlanBuilder.tsx`](../../frontend/src/pages/PlanBuilder.tsx)

---

## Context

Users want to collaborate with an AI assistant to design weekly workout plans tailored to their fitness profile (`public.user_profiles`) and strictly grounded in the movements available in Fatness (`public.exercises`).

Key constraints shaping the design:
1. **Cost & Rollout Safety:** LLM API calls incur metered token costs. The feature must be strictly gated behind both a runtime kill switch (`FEATURE_AI_PLANNER`) and explicit user access tiers (`VIP_USER`, `ADMIN`) so unapproved users cannot trigger inference.
2. **Catalog Fidelity & Prompt-Injection Resistance:** The LLM must never invent fake exercises or bypass catalog constraints, and untrusted user input must never cause unintended database mutations.
3. **Fit with Existing Domain Model:** Fatness already has a Plans Hub (`/builder`), `public.saved_plans` with creator provenance (`created_by`, `created_by_name`), role-based saved-plan quotas (`5` client / `20` coach), and a focused `PlanEditorView`.
4. **Provider Flexibility:** Start with Google Gemini API (leveraging developer credits & fast low-cost models like `gemini-4-hydrogen`) while keeping the HTTP integration clean enough to add OpenRouter or alternative providers later without rewriting streaming or validation logic.

---

## Decision

### 1. Access Control & Feature Flag
- Introduce a dedicated `public.user_roles` table (`NORMAL_USER`, `VIP_USER`, `ADMIN`) orthogonal to `public.user_profiles.role` (`CLIENT`, `COACH`).
  - **Deny-by-default:** Users without a row in `public.user_roles` resolve to `NORMAL_USER`. No data backfill migration is run; `VIP_USER` / `ADMIN` grants are executed manually via SQL.
  - **Zero client self-escalation:** RLS allows users only to `SELECT` their own row, with no client `INSERT`/`UPDATE`/`DELETE` policies.
- Gate the entire feature behind `FEATURE_AI_PLANNER` (`0` = disabled [default], `1` = enabled).
  - Enforced server-side via a dedicated `AiAccessUser` Axum extractor on every `/ai/conversations*` route.
  - Exposed to the UI via a lightweight `GET /ai/status` endpoint (`AuthUser`) so flipping `FEATURE_AI_PLANNER=0` on Cloud Run immediately hides the UI and disables all endpoints with zero frontend rebuild.

### 2. LLM Provider & Streaming Protocol
- Call the **Google Gemini API** via its **OpenAI-compatible Chat Completions endpoint** (`https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`), defaulting `LLM_MODEL` to **`gemini-4-hydrogen`** and configuring `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, and `AI_MAX_OUTPUT_TOKENS` via env vars.
- Use a dedicated long-timeout `reqwest::Client` (10s connect, 120s request) separate from the 10s Supabase Auth HTTP client.
- Stream responses over **Server-Sent Events (`text/event-stream`)** using a single-turn `<plan_json>...</plan_json>` stream splitter:
  - Conversational prose before `<plan_json>` streams live as `event: token`.
  - When `<plan_json>` begins, the Rust stream splitter suppresses raw JSON from chat, emits `event: draft_generating`, buffers until `</plan_json>`, validates & enriches the plan against PostgreSQL `public.exercises`, persists both prose and `draft_plan`, and emits `event: draft_plan` + `event: done`.
  - Single LLM call per user turn (lowest latency & token cost) and 100% compatible with both Gemini and OpenRouter models.

### 3. "AI as Coach" Lifecycle & Catalog Grounding
- Conversations and message history persist in `public.ai_conversations` and `public.ai_messages` (owner-only RLS).
- Drafts remain inside the conversation until the user explicitly clicks **Save to My Plans** (`POST /ai/conversations/{id}/save`), which inserts a new row into `public.saved_plans` with `created_by = 'ai-coach@fatness.app'` (resolved to `created_by_name = 'AI Coach'`, displayed as **`From AI Coach`**) while enforcing existing saved-plan quotas (`5` client / `20` coach).
- Coaches with `VIP_USER` / `ADMIN` access can select a client when starting a conversation to inject that client's profile settings; saving still lands in the **coach's** `saved_plans` so the coach reviews before sharing or assigning.
- Every LLM-proposed exercise is validated against PostgreSQL `public.exercises` (`validate_and_enrich_draft`): exact UUID match first, strict catalog-only normalized-name fallback second, and any unresolvable exercise is dropped with a user-visible warning. All display fields (`exercise_name`, `exercise_type`, `muscle_group`, `youtube_url`) are overwritten from the authoritative DB record.

### 4. Cost & Abuse Guardrails
- **Per-user daily message quota** (computed from `ai_messages` in PostgreSQL so Cloud Run scale-to-zero never resets counters): `AI_DAILY_LIMIT_VIP=20`, `AI_DAILY_LIMIT_ADMIN=100`.
- **Global daily circuit breaker:** `AI_GLOBAL_DAILY_LIMIT=200` total user messages/day across all accounts.
- **Per-user concurrency lock:** In-memory RAII guard permitting at most 1 active LLM stream per user at a time.
- **Conversation & output bounds:** `AI_MAX_TURNS_PER_CONVERSATION=20`, `AI_MAX_MESSAGE_CHARS=1500`, `AI_MAX_CONVERSATIONS_PER_USER=10`, `AI_MAX_OUTPUT_TOKENS=4096`.
- **Lean v1 context:** Inject only target `user_profiles` settings (sanitized & XML-delimited) + compact `public.exercises` catalog.

---

## Consequences

### Positive
- Strong defense-in-depth against both cost spikes and prompt injection (kill switch + access roles + DB quotas + concurrency guard + output cap + zero autonomous DB write tools + hard catalog validation).
- Instant live UX via SSE streaming while keeping raw JSON out of chat bubbles.
- Reuses all existing Plans Hub & `PlanEditorView` functionality (Active sync, log preservation, sharing, saved-plan limits) via the `From AI Coach` saved-plan handoff.

### Negative / Trade-offs
- Adding a new `public.user_roles` table means admins must run a manual SQL `INSERT` to grant `VIP_USER` or `ADMIN` access (intentional for tight cost control).
- The `<plan_json>` delimiter protocol requires careful prompt instructions and backend recovery if a model emits malformed JSON (mitigated by resilient fence stripping, strict parser validation, and keeping prose intact on parse error).
- In-memory concurrency locks are per Cloud Run instance (acceptable given low concurrent instance counts and PostgreSQL-backed daily quotas).

---

## Follow-up TODOs

- [ ] **OpenRouter Provider Support:** Add optional OpenRouter headers (`HTTP-Referer`, `X-Title`), provider fallback configuration, and model selection presets on top of the existing OpenAI-compatible `LlmClient`.
- [ ] **Training History Context:** Optionally inject a sanitized, bounded summary of the target user's active `weekly_plan` and recent logged sets (`actual_log`) so the AI can recommend progressive overload and realistic starting weights.
- [ ] **Coach AI Send-to-Client Tool:** Add an optional confirmation-gated action/tool allowing the AI (when used by a `COACH`) to propose sending/assigning a finalized plan directly to the target client on the coach's behalf.
- [ ] **Large Exercise Catalog Scaling:** If `public.exercises` grows past ~400 movements, replace full prompt catalog injection with a muscle-group/type pre-filter or catalog search tool call to keep input token costs flat.
- [ ] **Admin Role Management UI:** Add an Admin-only settings panel to view and manage `public.user_roles` without direct SQL access.
