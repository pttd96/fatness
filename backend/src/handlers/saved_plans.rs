use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{Datelike, Duration, Utc};
use serde_json::Value;
use uuid::Uuid;

use crate::{
    errors::AppError,
    handlers::plans::{normalize_superset_group, validate_cardio_targets, validate_rest_seconds},
    middleware::auth::AuthUser,
    models::saved_plan::{
        saved_plan_limit_for_role, SavePlanExerciseInput, SavePlanRequest, SavedPlan,
        SavedPlanExerciseWithDetails, SavedPlanListResponse, SavedPlanSummary,
        SavedPlanWithExercises, ShareSavedPlanRequest, ShareSavedPlanResponse,
        MAX_SAVED_PLAN_DESCRIPTION_LEN, MAX_SAVED_PLAN_EXERCISES, MAX_SAVED_PLAN_NAME_LEN,
    },
    AppState,
};

pub const AI_COACH_CREATED_BY: &str = "ai-coach@fatness.app";

const VALID_SPLIT_TYPES: &[&str] = &[
    "push_pull_legs",
    "upper_lower",
    "bro_split",
    "full_body",
    "custom",
];

pub(crate) fn validate_save_plan_payload(
    payload: &SavePlanRequest,
) -> Result<(String, Option<String>, String), AppError> {
    let trimmed_name = payload.name.trim();
    if trimmed_name.is_empty() {
        return Err(AppError::BadRequest(
            "Saved plan name is required".to_string(),
        ));
    }
    if trimmed_name.chars().count() > MAX_SAVED_PLAN_NAME_LEN {
        return Err(AppError::BadRequest(format!(
            "Saved plan name must be at most {} characters",
            MAX_SAVED_PLAN_NAME_LEN
        )));
    }

    let cleaned_description = payload
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    if let Some(ref desc) = cleaned_description {
        if desc.chars().count() > MAX_SAVED_PLAN_DESCRIPTION_LEN {
            return Err(AppError::BadRequest(format!(
                "Description must be at most {} characters",
                MAX_SAVED_PLAN_DESCRIPTION_LEN
            )));
        }
    }

    if payload.exercises.is_empty() {
        return Err(AppError::BadRequest(
            "Please add at least one exercise before saving this plan".to_string(),
        ));
    }
    if payload.exercises.len() > MAX_SAVED_PLAN_EXERCISES {
        return Err(AppError::BadRequest(format!(
            "Saved plan cannot contain more than {} exercises",
            MAX_SAVED_PLAN_EXERCISES
        )));
    }

    let raw_split = payload.split_type.trim().to_lowercase();
    let normalized_split = if VALID_SPLIT_TYPES.contains(&raw_split.as_str()) {
        raw_split
    } else {
        "custom".to_string()
    };

    Ok((
        trimmed_name.to_string(),
        cleaned_description,
        normalized_split,
    ))
}

fn normalize_share_recipient_email(raw: &str, sender_email: Option<&str>) -> Result<String, AppError> {
    let trimmed = raw.trim().to_lowercase();
    if trimmed.is_empty() || !trimmed.contains('@') {
        return Err(AppError::BadRequest(
            "Please enter a valid recipient email address".to_string(),
        ));
    }
    if let Some(sender) = sender_email {
        if sender.trim().eq_ignore_ascii_case(&trimmed) {
            return Err(AppError::BadRequest(
                "You already own this plan. Choose another user's email to share.".to_string(),
            ));
        }
    }
    Ok(trimmed)
}

async fn fetch_user_role(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    user_id: Uuid,
) -> Result<String, AppError> {
    let role = sqlx::query_scalar::<_, String>(
        "SELECT role FROM public.user_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(executor)
    .await?
    .unwrap_or_else(|| "CLIENT".to_string());

    Ok(role)
}

/// Acquires a per-user advisory lock inside the active transaction and enforces
/// the owner's role-based saved plan quota (5 for CLIENT, 20 for COACH).
pub(crate) async fn enforce_saved_plan_quota_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    target_user_id: Uuid,
    recipient_display_label: Option<&str>,
) -> Result<(i64, i64), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)")
        .bind(target_user_id.to_string())
        .execute(&mut **tx)
        .await?;

    let role = fetch_user_role(&mut **tx, target_user_id).await?;
    let limit = saved_plan_limit_for_role(&role);

    let current_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM public.saved_plans WHERE user_id = $1",
    )
    .bind(target_user_id)
    .fetch_one(&mut **tx)
    .await?;

    if current_count >= limit {
        let message = match recipient_display_label {
            Some(label) => format!(
                "{}'s saved plan collection is full ({}/{}). Ask them to delete an older plan first.",
                label, current_count, limit
            ),
            None => format!(
                "Saved plan limit reached ({}/{}). Update an existing saved plan or delete one to create a new copy.",
                current_count, limit
            ),
        };
        return Err(AppError::BadRequest(message));
    }

    Ok((current_count, limit))
}

async fn resolve_exercise_id(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    raw_id: &Value,
    fallback: Option<Uuid>,
) -> Result<Uuid, AppError> {
    match raw_id {
        Value::String(s) => {
            if let Ok(u) = Uuid::parse_str(s) {
                let exists = sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM public.exercises WHERE id = $1)",
                )
                .bind(u)
                .fetch_one(&mut **tx)
                .await?;

                if exists {
                    return Ok(u);
                }
            } else {
                let by_name = sqlx::query_scalar::<_, Uuid>(
                    "SELECT id FROM public.exercises WHERE name ILIKE $1 LIMIT 1",
                )
                .bind(format!("%{}%", s))
                .fetch_optional(&mut **tx)
                .await?;

                if let Some(id) = by_name {
                    return Ok(id);
                }
            }
        }
        _ => {}
    }

    fallback.ok_or_else(|| {
        AppError::BadRequest("Unable to resolve one or more exercises in the catalog".to_string())
    })
}

pub(crate) async fn insert_saved_plan_exercises(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    saved_plan_id: Uuid,
    exercises: &[SavePlanExerciseInput],
) -> Result<(), AppError> {
    let first_db_exercise = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.exercises ORDER BY created_at ASC LIMIT 1",
    )
    .fetch_optional(&mut **tx)
    .await?;

    for ex in exercises {
        if ex.day_index < 1 || ex.exercise_order < 1 {
            return Err(AppError::BadRequest(
                "day_index and exercise_order must be greater than or equal to 1".to_string(),
            ));
        }

        let resolved_id = resolve_exercise_id(tx, &ex.exercise_id, first_db_exercise).await?;
        let day_label = {
            let trimmed = ex.day_label.trim();
            if trimmed.is_empty() {
                format!("Day {}", ex.day_index)
            } else {
                trimmed.to_string()
            }
        };
        let coaching_notes = ex
            .coaching_notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let target_reps = ex
            .target_reps
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let superset_group = normalize_superset_group(ex.superset_group.as_deref());
        let rest_seconds = validate_rest_seconds(ex.rest_seconds)?;
        let (target_duration_minutes, target_distance_km, target_intensity) =
            validate_cardio_targets(
                ex.target_duration_minutes,
                ex.target_distance_km,
                ex.target_intensity.as_deref(),
            )?;

        sqlx::query(
            r#"
            INSERT INTO public.saved_plan_exercises (
                saved_plan_id, exercise_id, day_label, day_index, exercise_order,
                target_sets, target_reps, target_weight_kg,
                target_duration_minutes, target_distance_km, target_intensity,
                coaching_notes, superset_group, rest_seconds
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            "#,
        )
        .bind(saved_plan_id)
        .bind(resolved_id)
        .bind(day_label)
        .bind(ex.day_index)
        .bind(ex.exercise_order)
        .bind(ex.target_sets)
        .bind(target_reps)
        .bind(ex.target_weight_kg)
        .bind(target_duration_minutes)
        .bind(target_distance_km)
        .bind(target_intensity)
        .bind(coaching_notes)
        .bind(superset_group)
        .bind(rest_seconds)
        .execute(&mut **tx)
        .await?;
    }

    // Dissolve singleton supersets (fewer than 2 exercises in a group within the same day)
    sqlx::query(
        r#"
        UPDATE public.saved_plan_exercises
        SET superset_group = NULL
        WHERE saved_plan_id = $1
          AND superset_group IS NOT NULL
          AND (day_index, superset_group) IN (
              SELECT day_index, superset_group
              FROM public.saved_plan_exercises
              WHERE saved_plan_id = $1
                AND superset_group IS NOT NULL
              GROUP BY day_index, superset_group
              HAVING COUNT(*) < 2
          )
        "#,
    )
    .bind(saved_plan_id)
    .execute(&mut **tx)
    .await?;

    Ok(())
}

pub(crate) async fn fetch_saved_plan_by_id(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    saved_plan_id: Uuid,
    owner_user_id: Uuid,
) -> Result<Option<SavedPlan>, AppError> {
    let plan = sqlx::query_as::<_, SavedPlan>(
        r#"
        SELECT sp.id, sp.user_id, sp.name, sp.description, sp.split_type, sp.visibility,
               sp.share_slug, sp.forked_from_id, sp.created_by,
               CASE
                 WHEN sp.created_by IS NULL THEN NULL
                 WHEN LOWER(sp.created_by) = 'ai-coach@fatness.app' THEN 'AI Coach'
                 ELSE COALESCE(NULLIF(TRIM(p.display_name), ''), SPLIT_PART(sp.created_by, '@', 1))
               END AS created_by_name,
               sp.metadata, sp.created_at, sp.updated_at
        FROM public.saved_plans sp
        LEFT JOIN (
            SELECT LOWER(email) AS email, MAX(display_name) AS display_name
            FROM public.user_profiles
            GROUP BY LOWER(email)
        ) p ON p.email = LOWER(sp.created_by)
        WHERE sp.id = $1 AND sp.user_id = $2
        "#,
    )
    .bind(saved_plan_id)
    .bind(owner_user_id)
    .fetch_optional(executor)
    .await?;

    Ok(plan)
}

pub(crate) async fn fetch_saved_plan_exercises(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    saved_plan_id: Uuid,
) -> Result<Vec<SavedPlanExerciseWithDetails>, AppError> {
    let exercises = sqlx::query_as::<_, SavedPlanExerciseWithDetails>(
        r#"
        SELECT spe.id, spe.saved_plan_id, spe.exercise_id, spe.day_label, spe.day_index,
               spe.exercise_order, spe.target_sets, spe.target_reps, spe.target_weight_kg,
               spe.target_duration_minutes, spe.target_distance_km, spe.target_intensity,
               spe.coaching_notes, spe.superset_group, spe.rest_seconds,
               e.name AS exercise_name, e.exercise_type, e.muscle_group, e.youtube_url
        FROM public.saved_plan_exercises spe
        JOIN public.exercises e ON e.id = spe.exercise_id
        WHERE spe.saved_plan_id = $1
        ORDER BY spe.day_index ASC, spe.exercise_order ASC
        "#,
    )
    .bind(saved_plan_id)
    .fetch_all(executor)
    .await?;

    Ok(exercises)
}

pub async fn list_saved_plans(
    auth_user: AuthUser,
    State(state): State<AppState>,
) -> Result<Json<SavedPlanListResponse>, AppError> {
    let role = fetch_user_role(&state.db, auth_user.user_id).await?;
    let limit = saved_plan_limit_for_role(&role);

    let items = sqlx::query_as::<_, SavedPlanSummary>(
        r#"
        SELECT sp.id, sp.name, sp.description, sp.split_type, sp.visibility,
               sp.share_slug, sp.forked_from_id, sp.created_by,
               CASE
                 WHEN sp.created_by IS NULL THEN NULL
                 WHEN LOWER(sp.created_by) = 'ai-coach@fatness.app' THEN 'AI Coach'
                 ELSE COALESCE(NULLIF(TRIM(p.display_name), ''), SPLIT_PART(sp.created_by, '@', 1))
               END AS created_by_name,
               COUNT(DISTINCT spe.day_index)::bigint AS day_count,
               COUNT(spe.id)::bigint AS exercise_count,
               sp.created_at, sp.updated_at
        FROM public.saved_plans sp
        LEFT JOIN public.saved_plan_exercises spe ON spe.saved_plan_id = sp.id
        LEFT JOIN (
            SELECT LOWER(email) AS email, MAX(display_name) AS display_name
            FROM public.user_profiles
            GROUP BY LOWER(email)
        ) p ON p.email = LOWER(sp.created_by)
        WHERE sp.user_id = $1
        GROUP BY sp.id, p.display_name
        ORDER BY sp.updated_at DESC, sp.created_at DESC
        "#,
    )
    .bind(auth_user.user_id)
    .fetch_all(&state.db)
    .await?;

    let count = items.len() as i64;
    Ok(Json(SavedPlanListResponse {
        items,
        count,
        limit,
    }))
}

pub async fn get_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<SavedPlanWithExercises>, AppError> {
    let plan = fetch_saved_plan_by_id(&state.db, id, auth_user.user_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Saved plan {} not found", id)))?;

    let exercises = fetch_saved_plan_exercises(&state.db, plan.id).await?;
    Ok(Json(SavedPlanWithExercises { plan, exercises }))
}

pub async fn create_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Json(payload): Json<SavePlanRequest>,
) -> Result<(StatusCode, Json<SavedPlanWithExercises>), AppError> {
    let (name, description, split_type) = validate_save_plan_payload(&payload)?;
    let metadata = payload.metadata.unwrap_or_else(|| serde_json::json!({}));
    let creator_email = auth_user
        .email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase);

    let mut tx = state.db.begin().await?;

    enforce_saved_plan_quota_in_tx(&mut tx, auth_user.user_id, None).await?;

    let new_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO public.saved_plans (
            user_id, name, description, split_type, visibility, created_by, metadata, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, 'private', $5, $6, now(), now())
        RETURNING id
        "#,
    )
    .bind(auth_user.user_id)
    .bind(name)
    .bind(description)
    .bind(split_type)
    .bind(creator_email)
    .bind(metadata)
    .fetch_one(&mut *tx)
    .await?;

    insert_saved_plan_exercises(&mut tx, new_id, &payload.exercises).await?;
    let plan = fetch_saved_plan_by_id(&mut *tx, new_id, auth_user.user_id)
        .await?
        .ok_or_else(|| AppError::InternalError("Failed to fetch created saved plan".to_string()))?;
    let exercises = fetch_saved_plan_exercises(&mut *tx, plan.id).await?;

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(SavedPlanWithExercises { plan, exercises }),
    ))
}

pub async fn update_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<SavePlanRequest>,
) -> Result<Json<SavedPlanWithExercises>, AppError> {
    let (name, description, split_type) = validate_save_plan_payload(&payload)?;

    let mut tx = state.db.begin().await?;

    let updated_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        UPDATE public.saved_plans
        SET name = $3,
            description = $4,
            split_type = $5,
            metadata = COALESCE($6, metadata),
            updated_at = now()
        WHERE id = $1 AND user_id = $2
        RETURNING id
        "#,
    )
    .bind(id)
    .bind(auth_user.user_id)
    .bind(name)
    .bind(description)
    .bind(split_type)
    .bind(payload.metadata)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Saved plan {} not found", id)))?;

    sqlx::query("DELETE FROM public.saved_plan_exercises WHERE saved_plan_id = $1")
        .bind(updated_id)
        .execute(&mut *tx)
        .await?;

    insert_saved_plan_exercises(&mut tx, updated_id, &payload.exercises).await?;
    let plan = fetch_saved_plan_by_id(&mut *tx, updated_id, auth_user.user_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Saved plan {} not found", id)))?;
    let exercises = fetch_saved_plan_exercises(&mut *tx, plan.id).await?;

    tx.commit().await?;

    Ok(Json(SavedPlanWithExercises { plan, exercises }))
}

pub async fn delete_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let today = Utc::now().date_naive();
    let days_from_monday = today.weekday().num_days_from_monday();
    let this_monday = today - Duration::days(days_from_monday as i64);

    let mut tx = state.db.begin().await?;

    // Verify ownership first so we never mutate weekly_plans for an unowned/missing id
    let exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM public.saved_plans WHERE id = $1 AND user_id = $2)",
    )
    .bind(id)
    .bind(auth_user.user_id)
    .fetch_one(&mut *tx)
    .await?;

    if !exists {
        return Err(AppError::NotFound(format!("Saved plan {} not found", id)));
    }

    // Atomically delete any linked active or current/upcoming weekly plan so Dashboard clears cleanly
    sqlx::query(
        r#"
        DELETE FROM public.weekly_plans
        WHERE user_id = $1
          AND saved_plan_id = $2
          AND (status = 'active' OR week_start >= $3)
        "#,
    )
    .bind(auth_user.user_id)
    .bind(id)
    .bind(this_monday)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM public.saved_plans WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(auth_user.user_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(sqlx::FromRow)]
struct RecipientRow {
    user_id: Uuid,
    email: Option<String>,
    display_name: Option<String>,
}

pub async fn share_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<ShareSavedPlanRequest>,
) -> Result<(StatusCode, Json<ShareSavedPlanResponse>), AppError> {
    let recipient_email =
        normalize_share_recipient_email(&payload.recipient_email, auth_user.email.as_deref())?;

    let sender_email = auth_user
        .email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .unwrap_or_else(|| "user".to_string());

    // 1. Verify sender owns the source saved plan
    let source = fetch_saved_plan_by_id(&state.db, id, auth_user.user_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Saved plan {} not found", id)))?;

    // 2. Look up recipient by email
    let recipient = sqlx::query_as::<_, RecipientRow>(
        r#"
        SELECT user_id, email, display_name
        FROM public.user_profiles
        WHERE LOWER(email) = $1
        LIMIT 1
        "#,
    )
    .bind(&recipient_email)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| {
        AppError::NotFound(format!("No user found with email '{}'", recipient_email))
    })?;

    if recipient.user_id == auth_user.user_id {
        return Err(AppError::BadRequest(
            "You already own this plan. Choose another user's email to share.".to_string(),
        ));
    }

    let recipient_label = recipient
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&recipient_email)
        .to_string();

    let mut tx = state.db.begin().await?;

    // 3. Enforce recipient's strict saved plan quota (5 for CLIENT, 20 for COACH)
    enforce_saved_plan_quota_in_tx(&mut tx, recipient.user_id, Some(&recipient_label)).await?;

    // 4. Clone plan into recipient's saved_plans with created_by = sender_email
    let shared_plan_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO public.saved_plans (
            user_id, name, description, split_type, visibility, forked_from_id, created_by, metadata, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, 'private', $5, $6, $7, now(), now())
        RETURNING id
        "#,
    )
    .bind(recipient.user_id)
    .bind(&source.name)
    .bind(&source.description)
    .bind(&source.split_type)
    .bind(source.id)
    .bind(&sender_email)
    .bind(&source.metadata)
    .fetch_one(&mut *tx)
    .await?;

    // 5. Copy all exercises into the recipient's cloned saved plan
    sqlx::query(
        r#"
        INSERT INTO public.saved_plan_exercises (
            saved_plan_id, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, superset_group, rest_seconds
        )
        SELECT
            $1, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, superset_group, rest_seconds
        FROM public.saved_plan_exercises
        WHERE saved_plan_id = $2
        ORDER BY day_index ASC, exercise_order ASC
        "#,
    )
    .bind(shared_plan_id)
    .bind(source.id)
    .execute(&mut *tx)
    .await?;

    // 6. Send notification to recipient linking directly to /builder
    let sender_name = sqlx::query_scalar::<_, Option<String>>(
        "SELECT display_name FROM public.user_profiles WHERE user_id = $1",
    )
    .bind(auth_user.user_id)
    .fetch_optional(&mut *tx)
    .await
    .ok()
    .flatten()
    .flatten()
    .filter(|s| !s.trim().is_empty())
    .unwrap_or_else(|| {
        sender_email
            .split('@')
            .next()
            .unwrap_or(&sender_email)
            .to_string()
    });

    let notif_recipient_email = recipient
        .email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .unwrap_or_else(|| recipient_email.clone());

    let _ = sqlx::query(
        r#"
        INSERT INTO public.notifications (
            recipient_email, sender_email, type, title, message, link_url, is_read, created_at
        )
        VALUES ($1, $2, 'plan_shared', $3, $4, '/builder', false, now())
        "#,
    )
    .bind(&notif_recipient_email)
    .bind(&sender_email)
    .bind(format!("Plan Shared by {}", sender_name))
    .bind(format!(
        "{} shared \"{}\" with you. Open Plans to preview or set it active.",
        sender_name, source.name
    ))
    .execute(&mut *tx)
    .await;

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(ShareSavedPlanResponse {
            shared_plan_id,
            recipient_email: notif_recipient_email,
            recipient_name: recipient.display_name,
            plan_name: source.name,
        }),
    ))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{normalize_share_recipient_email, validate_save_plan_payload};
    use crate::models::saved_plan::{
        SavePlanExerciseInput, SavePlanRequest, MAX_SAVED_PLAN_NAME_LEN,
    };

    fn sample_exercise() -> SavePlanExerciseInput {
        SavePlanExerciseInput {
            exercise_id: json!("33333333-3333-3333-3333-333333333333"),
            day_label: "Day 1".to_string(),
            day_index: 1,
            exercise_order: 1,
            target_sets: Some(3),
            target_reps: Some("8-10".to_string()),
            target_weight_kg: Some(60.0),
            target_duration_minutes: None,
            target_distance_km: None,
            target_intensity: None,
            coaching_notes: None,
            superset_group: None,
            rest_seconds: Some(90),
        }
    }

    #[test]
    fn validates_and_normalizes_save_plan_payload() {
        let req = SavePlanRequest {
            name: "  My Upper/Lower  ".to_string(),
            description: Some("  Strength focus  ".to_string()),
            split_type: "UPPER_LOWER".to_string(),
            exercises: vec![sample_exercise()],
            metadata: None,
        };

        let (name, desc, split) = validate_save_plan_payload(&req).unwrap();
        assert_eq!(name, "My Upper/Lower");
        assert_eq!(desc.as_deref(), Some("Strength focus"));
        assert_eq!(split, "upper_lower");

        let custom_req = SavePlanRequest {
            name: "Hybrid".to_string(),
            description: Some("   ".to_string()),
            split_type: "weird_split".to_string(),
            exercises: vec![sample_exercise()],
            metadata: None,
        };
        let (_, blank_desc, normalized_split) = validate_save_plan_payload(&custom_req).unwrap();
        assert_eq!(blank_desc, None);
        assert_eq!(normalized_split, "custom");
    }

    #[test]
    fn rejects_empty_name_oversized_name_or_empty_exercises() {
        let empty_name = SavePlanRequest {
            name: "   ".to_string(),
            description: None,
            split_type: "custom".to_string(),
            exercises: vec![sample_exercise()],
            metadata: None,
        };
        assert!(validate_save_plan_payload(&empty_name).is_err());

        let long_name = SavePlanRequest {
            name: "a".repeat(MAX_SAVED_PLAN_NAME_LEN + 1),
            description: None,
            split_type: "custom".to_string(),
            exercises: vec![sample_exercise()],
            metadata: None,
        };
        assert!(validate_save_plan_payload(&long_name).is_err());

        let no_exercises = SavePlanRequest {
            name: "Empty Plan".to_string(),
            description: None,
            split_type: "custom".to_string(),
            exercises: vec![],
            metadata: None,
        };
        assert!(validate_save_plan_payload(&no_exercises).is_err());
    }

    #[test]
    fn validates_share_recipient_email_and_blocks_self_share() {
        assert_eq!(
            normalize_share_recipient_email("  Friend@Example.COM ", Some("me@example.com"))
                .unwrap(),
            "friend@example.com"
        );
        assert!(normalize_share_recipient_email("", Some("me@example.com")).is_err());
        assert!(normalize_share_recipient_email("not-an-email", Some("me@example.com")).is_err());
        assert!(
            normalize_share_recipient_email("ME@example.com", Some("me@example.com")).is_err()
        );
    }
}
