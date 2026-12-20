# ADR-0001: Exercise Thumbnails & Media Storage Strategy

- **Status:** Accepted
- **Date:** 2026-12-20
- **Decision Makers:** Fatness Maintainers
- **Related Files:**
  - [`supabase/migrations/20261113000002_create_exercises.sql`](../../supabase/migrations/20261113000002_create_exercises.sql)
  - [`backend/src/models/exercise.rs`](../../backend/src/models/exercise.rs)
  - [`backend/src/handlers/exercises.rs`](../../backend/src/handlers/exercises.rs)
  - [`frontend/src/pages/ExerciseCatalog.tsx`](../../frontend/src/pages/ExerciseCatalog.tsx)
  - [`frontend/src/pages/Workout.tsx`](../../frontend/src/pages/Workout.tsx)

---

## Context

The `public.exercises` table stores a shared catalog of movements managed by `COACH` users and viewed by all authenticated users. Each exercise currently stores `name`, `muscle_group`, `description`, `notes`, `youtube_url`, and `metadata` (`jsonb`).

Previously, exercises were rendered as text-only cards in `ExerciseCatalog.tsx` and text rows with an external YouTube icon link in `Workout.tsx`. Adding visual thumbnails makes the exercise library faster to scan and helps clients recognize movements at a glance during a workout.

We evaluated how to source and serve exercise thumbnails given our existing infrastructure:
- **Frontend:** React 19 + Vite + Tailwind hosted on Firebase Hosting (`fatness-514604`).
- **Backend:** Rust (Axum 0.8 + SQLx) running on GCP Cloud Run (`asia-southeast1`, project `fatness-514604`).
- **Database & Auth:** Supabase PostgreSQL + Supabase Auth (`ppjpvyuhegqjqoyjwljx`).
- **Write Volume:** Low — only `COACH` users can create, update, or delete exercises.

---

## Options Considered

### Option A: YouTube CDN Thumbnail Extraction Only
Parse the 11-character video ID from `exercises.youtube_url` and render YouTube's static CDN thumbnail (`https://i.ytimg.com/vi/<VIDEO_ID>/mqdefault.jpg` or `hqdefault.jpg`).

- **Pros:**
  - Zero infrastructure, storage cost, API keys, or DB migrations.
  - Works retroactively for every existing exercise that has a YouTube link.
  - Automatically stays in sync when a coach edits `youtube_url`.
- **Cons:**
  - No thumbnail when `youtube_url` is `NULL` (including seeded exercises) or points to a non-YouTube source (Instagram, TikTok, Vimeo, blog).
  - No control over thumbnail framing/aesthetics (creator clickbait overlays).
  - Deleted/private YouTube videos silently return a 120×90 gray placeholder image.

### Option B: Custom Image Uploads to Cloud Storage + Thumbnail Generation Only
Allow coaches to upload custom exercise images and generate resized thumbnails.

Two storage backends already exist in our stack:
1. **Google Cloud Storage (GCS)** in `fatness-514604` (`asia-southeast1`)
   - Co-located with Cloud Run; authenticates via Application Default Credentials (ADC) without extra secrets.
   - Thumbnail generation can run **synchronously inside the Rust Axum backend** (using the `image` crate to produce `full.webp` + `thumb.webp`) or **client-side** via `<canvas>` before uploading via Signed URL. Avoids maintaining separate Cloud Functions / Eventarc triggers for low-volume coach uploads.
2. **Supabase Storage** (`exercise-images` public bucket)
   - Already wired into `frontend/src/lib/supabase.ts`; coach uploads can be gated with RLS policies without adding upload endpoints in Rust.
   - Built-in on-the-fly Image Transformations require the Supabase Pro plan; on the free tier, thumbnails still need to be generated client-side or by the backend.

- **Pros:** Full visual control, works without a YouTube video, resilient to broken external links.
- **Cons:** Requires manual image curation/uploading for every exercise, DB migration, storage bucket provisioning, and lifecycle cleanup on delete/replace.

### Option C: Hybrid Strategy (Phased Rollout) — **Selected**
Combine both approaches using a deterministic display priority cascade:

```mermaid
flowchart LR
    Ex["Exercise Record"] --> CheckCustom{"Has custom\nthumbnail_url / image_url?"}
    CheckCustom -- "Yes (Phase 2)" --> RenderCustom["Render Cloud Storage\nWebP Thumbnail"]
    CheckCustom -- "No" --> CheckYT{"Valid YouTube ID\nin youtube_url?"}
    CheckYT -- "Yes (Phase 1)" --> RenderYT["Render YouTube CDN\nmqdefault.jpg"]
    CheckYT -- "No" --> RenderFallback["Render Muscle-Group\nPlaceholder Banner"]
    RenderYT -. "onError or\nnaturalWidth <= 120" .-> RenderFallback
```

---

## Decision

Adopt **Option C (Hybrid Strategy)** in two independent phases:

1. **Phase 1 — Zero-Infra YouTube Thumbnails (Immediate):**
   - Implement a pure frontend utility (`frontend/src/lib/youtube.ts`) that safely parses YouTube video IDs from `youtube_url` (`youtube.com/watch`, `youtu.be`, `shorts`, `embed`, `live`, `m.youtube.com`, `youtube-nocookie.com`) using strict `URL` hostname validation.
   - Expose a forward-compatible `resolveExerciseThumbnail()` helper that checks `thumbnail_url` -> `image_url` -> `youtube_url` -> `null`, so Phase 2 drops in without refactoring UI components.
   - Build a reusable `<ExerciseThumbnail />` component with:
     - `mqdefault.jpg` (320×180, native 16:9, no black letterbox bars) as default for cards, with graceful fallback to `hqdefault.jpg` and then a dark-mode-aware muscle-group placeholder.
     - Detection of YouTube's broken-video 120×90 gray placeholder via `onLoad` (`naturalWidth <= 120`) in addition to `onError`.
   - Integrate thumbnails into `ExerciseCatalog.tsx` (catalog cards + live preview inside Create/Edit modal) and compact form thumbnails in `Workout.tsx`.

2. **Phase 2 — Custom Image Uploads & Thumbnail Generation (Deferred until needed):**
   - Add nullable `image_url text` and `thumbnail_url text` columns to `public.exercises` (dedicated columns rather than `metadata` JSONB so SQL joins in `plans.rs`, `coach.rs`, and `logs.rs` remain strongly typed).
   - Fix `COALESCE` update semantics in `backend/src/handlers/exercises.rs` so coaches can explicitly clear `youtube_url`, `image_url`, or `thumbnail_url` back to `NULL`.
   - Provision a public **GCS bucket** in `fatness-514604` (`asia-southeast1`) — or **Supabase Storage** bucket if zero-backend direct uploads are preferred — and generate WebP thumbnails (`~400px` wide) plus optimized full images (`~1200px` wide) either in Axum (`image` crate) or client-side (`<canvas>`) prior to upload.
   - Clean up orphaned storage objects when an exercise image is replaced or the exercise is deleted.

---

## Consequences

### Positive
- Immediate visual upgrade across the exercise catalog and workout screen with **zero** new cloud resources, migrations, or ongoing costs.
- Frontend media abstraction (`resolveExerciseThumbnail` + `<ExerciseThumbnail />`) is already shaped for Phase 2 custom uploads.
- Strict URL hostname parsing prevents invalid or non-YouTube links from generating broken image requests.

### Negative / Trade-offs
- Phase 1 depends on `i.ytimg.com` availability and YouTube creator thumbnails; exercises without YouTube links show the stylized muscle-group placeholder until a link is added or Phase 2 ships.
- `i.ytimg.com` requests are made directly from the user's browser (`referrerPolicy="no-referrer"` mitigates referrer leakage, though YouTube still sees the client IP).

### Follow-ups
- Revisit Phase 2 when coaches need custom photos/diagrams or non-YouTube tutorial previews.
