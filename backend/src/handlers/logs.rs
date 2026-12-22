use std::collections::HashMap;

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use uuid::Uuid;

use crate::{
    errors::AppError,
    handlers::plans::dissolve_singleton_supersets,
    middleware::auth::AuthUser,
    models::{
        plan::{WeeklyPlan, WeeklyPlanWithExercises},
        planned_exercise::{
            BatchLogExercisesRequest, LogExerciseRequest, PlannedExercise,
            PlannedExerciseWithDetails,
        },
    },
    AppState,
};

fn is_non_negative_decimal_token(token: &str) -> bool {
    if token.is_empty() {
        return false;
    }
    let mut parts = token.split('.');
    let Some(int_part) = parts.next() else {
        return false;
    };
    if int_part.is_empty() || !int_part.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    match parts.next() {
        None => true,
        Some(frac_part) => {
            parts.next().is_none()
                && !frac_part.is_empty()
                && frac_part.bytes().all(|b| b.is_ascii_digit())
        }
    }
}

/// Validates compact set-log strings in format "<sets>x<reps>x<weights>",
/// e.g. "3x10x50", "3x10-8-6x50-40-35", "2x8x80-82.5", "3x12x0".
pub fn is_valid_set_log(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }

    let parts: Vec<&str> = trimmed.split(['x', 'X']).map(str::trim).collect();
    if parts.len() != 3 {
        return false;
    }

    let (sets_str, reps_str, weights_str) = (parts[0], parts[1], parts[2]);
    if sets_str.is_empty() || !sets_str.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }

    let Ok(num_sets) = sets_str.parse::<usize>() else {
        return false;
    };
    if num_sets < 1 {
        return false;
    }

    let rep_tokens: Vec<&str> = reps_str.split('-').collect();
    if rep_tokens.len() != 1 && rep_tokens.len() != num_sets {
        return false;
    }
    for token in &rep_tokens {
        if token.is_empty()
            || !token.bytes().all(|b| b.is_ascii_digit())
            || token.parse::<u32>().is_err()
        {
            return false;
        }
    }

    let weight_tokens: Vec<&str> = weights_str.split('-').collect();
    if weight_tokens.len() != 1 && weight_tokens.len() != num_sets {
        return false;
    }
    for token in &weight_tokens {
        if !is_non_negative_decimal_token(token) {
            return false;
        }
        match token.parse::<f64>() {
            Ok(v) if v.is_finite() && v >= 0.0 => {}
            _ => return false,
        }
    }

    true
}

/// Validates compact cardio-log strings such as:
/// - "30 min"
/// - "5 km"
/// - "145 bpm"
/// - "30 min · 5 km"
/// - "30 min · 145 bpm"
/// - "30 min · 5 km · 145 bpm"
/// - "30 min | Zone 2"
/// - "30 min · 5 km · 145 bpm | Incline 12, 5 km/h"
/// - "Zone 2" (intensity/notes only when duration, distance, & HR are omitted)
pub fn is_valid_cardio_log(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }

    let (metrics_part, intensity_part) = match trimmed.split_once('|') {
        Some((left, right)) => (left.trim(), Some(right.trim())),
        None => (trimmed, None),
    };

    if let Some(intensity) = intensity_part {
        if intensity.is_empty() {
            return false;
        }
    }

    // If no '|' was present and metrics_part doesn't look like min/km/bpm segments, allow plain intensity/notes
    let segments: Vec<&str> = metrics_part
        .split('·')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();

    if segments.is_empty() {
        return intensity_part.is_some();
    }

    let mut saw_min = false;
    let mut saw_km = false;
    let mut saw_bpm = false;
    let mut all_valid_metrics = true;

    for seg in &segments {
        let lower = seg.to_lowercase();
        if let Some(num_str) = lower.strip_suffix(" min") {
            let token = num_str.trim();
            if saw_min || !is_non_negative_decimal_token(token) {
                all_valid_metrics = false;
                break;
            }
            match token.parse::<f64>() {
                Ok(v) if v.is_finite() && v > 0.0 => saw_min = true,
                _ => {
                    all_valid_metrics = false;
                    break;
                }
            }
        } else if let Some(num_str) = lower.strip_suffix(" km") {
            let token = num_str.trim();
            if saw_km || !is_non_negative_decimal_token(token) {
                all_valid_metrics = false;
                break;
            }
            match token.parse::<f64>() {
                Ok(v) if v.is_finite() && v >= 0.0 => saw_km = true,
                _ => {
                    all_valid_metrics = false;
                    break;
                }
            }
        } else if let Some(num_str) = lower.strip_suffix(" bpm") {
            let token = num_str.trim();
            if saw_bpm || token.is_empty() || !token.bytes().all(|b| b.is_ascii_digit()) {
                all_valid_metrics = false;
                break;
            }
            match token.parse::<u32>() {
                Ok(v) if (30..=250).contains(&v) => saw_bpm = true,
                _ => {
                    all_valid_metrics = false;
                    break;
                }
            }
        } else {
            all_valid_metrics = false;
            break;
        }
    }

    if all_valid_metrics && (saw_min || saw_km || saw_bpm) {
        return true;
    }

    // Reject malformed numeric min/km/bpm strings (e.g. "-5 min", "0 min", "abc km", "300 bpm")
    let lower_metrics = metrics_part.to_lowercase();
    if lower_metrics.ends_with(" min")
        || lower_metrics.ends_with(" km")
        || lower_metrics.ends_with(" bpm")
        || lower_metrics.contains(" min ")
        || lower_metrics.contains(" km ")
        || lower_metrics.contains(" bpm ")
    {
        return false;
    }

    // Allow intensity-only string when no '|' is present (e.g. "Zone 2" or "HIIT 20/40")
    intensity_part.is_none() && !metrics_part.is_empty()
}

async fn sync_weekly_plan_completion(
    db: &sqlx::PgPool,
    weekly_plan_id: Uuid,
    user_id: Uuid,
    email: &str,
) -> Result<(), AppError> {
    // Check if all exercises in this weekly plan are now completed
    let (all_completed, total_count) = sqlx::query_as::<_, (Option<bool>, i64)>(
        r#"
        SELECT bool_and(status = 'completed'), COUNT(*)
        FROM public.planned_exercises
        WHERE weekly_plan_id = $1
        "#,
    )
    .bind(weekly_plan_id)
    .fetch_one(db)
    .await
    .unwrap_or((None, 0));

    if all_completed.unwrap_or(false) && total_count > 0 {
        // 1. Mark plan as completed
        sqlx::query(
            r#"
            UPDATE public.weekly_plans
            SET status = 'completed',
                updated_by = $2
            WHERE id = $1
            "#,
        )
        .bind(weekly_plan_id)
        .bind(email)
        .execute(db)
        .await?;

        // 2. Fetch plan metadata to notify creator if different from updater
        let plan_meta = sqlx::query_as::<_, (Option<String>, chrono::NaiveDate)>(
            "SELECT created_by, week_start FROM public.weekly_plans WHERE id = $1",
        )
        .bind(weekly_plan_id)
        .fetch_optional(db)
        .await?;

        if let Some((Some(creator_email), week_start)) = plan_meta {
            if creator_email.trim().to_lowercase() != email.trim().to_lowercase() {
                // Fetch athlete's nickname/display_name
                let athlete_name = sqlx::query_scalar::<_, Option<String>>(
                    "SELECT display_name FROM public.user_profiles WHERE user_id = $1",
                )
                .bind(user_id)
                .fetch_optional(db)
                .await
                .ok()
                .flatten()
                .flatten()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| email.split('@').next().unwrap_or(email).to_string());

                let _ = sqlx::query(
                    r#"
                    INSERT INTO public.notifications (
                        recipient_email, sender_email, type, title, message, link_url, is_read, created_at
                    )
                    VALUES ($1, $2, 'plan_completed', $3, $4, $5, false, now())
                    "#,
                )
                .bind(creator_email.trim().to_lowercase())
                .bind(email.trim().to_lowercase())
                .bind(format!("Plan Completed for Week of {}", week_start))
                .bind(format!(
                    "Athlete {} has completed all scheduled exercises for the week of {}.",
                    athlete_name, week_start
                ))
                .bind(Some(format!("/coach?email={}", email)))
                .execute(db)
                .await;
            }
        }
    } else {
        // If an exercise was untoggled/marked active, revert plan status from completed back to active
        let _ = sqlx::query(
            r#"
            UPDATE public.weekly_plans
            SET status = 'active',
                updated_by = $2
            WHERE id = $1 AND status = 'completed'
            "#,
        )
        .bind(weekly_plan_id)
        .bind(email)
        .execute(db)
        .await;
    }

    Ok(())
}

pub async fn batch_log_exercises(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
    Json(payload): Json<BatchLogExercisesRequest>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    if payload.items.is_empty() {
        return Err(AppError::BadRequest(
            "At least one exercise log item is required".to_string(),
        ));
    }

    // 1. Verify plan belongs to auth_user
    let mut plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(plan_id)
    .bind(auth_user.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Plan {} not found", plan_id)))?;

    // 1b. Look up exercise_type for all planned exercises in this plan so validation branches cleanly
    let exercise_types: HashMap<Uuid, String> = sqlx::query_as::<_, (Uuid, String)>(
        r#"
        SELECT pe.id, e.exercise_type
        FROM public.planned_exercises pe
        JOIN public.exercises e ON e.id = pe.exercise_id
        WHERE pe.weekly_plan_id = $1
        "#,
    )
    .bind(plan.id)
    .fetch_all(&state.db)
    .await?
    .into_iter()
    .collect();

    // 2. Validate every item's log format based on exercise_type before writing
    let mut normalized_items: Vec<(Uuid, &'static str, Option<String>)> =
        Vec::with_capacity(payload.items.len());

    for item in &payload.items {
        let new_status = match item.status.as_deref() {
            Some("active") => "active",
            _ => "completed",
        };

        let cleaned_log = item
            .actual_log
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);

        if new_status == "completed" {
            if let Some(ref log_str) = cleaned_log {
                let is_cardio = exercise_types
                    .get(&item.planned_exercise_id)
                    .map(|t| t == "cardio")
                    .unwrap_or(false);

                if is_cardio {
                    if !is_valid_cardio_log(log_str) {
                        return Err(AppError::BadRequest(format!(
                            "Invalid cardio log format '{}'. Expected e.g. '30 min', '30 min · 145 bpm', or '30 min · 5 km · 145 bpm | Zone 2'",
                            log_str
                        )));
                    }
                } else if !is_valid_set_log(log_str) {
                    return Err(AppError::BadRequest(format!(
                        "Invalid set log format '{}'. Expected '<sets>x<reps>x<weights>' (e.g. '3x10x50' or '3x10-8-6x50-40-35')",
                        log_str
                    )));
                }
            }
        }

        normalized_items.push((item.planned_exercise_id, new_status, cleaned_log));
    }

    let email = auth_user
        .email
        .clone()
        .unwrap_or_else(|| "user".to_string());

    // 3. Apply all updates atomically in one transaction
    let mut tx = state.db.begin().await?;
    for (planned_exercise_id, new_status, cleaned_log) in &normalized_items {
        sqlx::query(
            r#"
            UPDATE public.planned_exercises
            SET actual_log = CASE WHEN $4 = 'active' THEN NULL ELSE $3 END,
                logged_at = CASE WHEN $4 = 'active' THEN NULL ELSE COALESCE(logged_at, now()) END,
                status = $4,
                updated_by = $5
            WHERE id = $1
              AND weekly_plan_id = $2
            "#,
        )
        .bind(planned_exercise_id)
        .bind(plan.id)
        .bind(cleaned_log)
        .bind(new_status)
        .bind(&email)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    // 4. Sync weekly plan completion status and coach notification once for the batch
    sync_weekly_plan_completion(&state.db, plan.id, auth_user.user_id, &email).await?;

    // 5. Refresh plan status and return full WeeklyPlanWithExercises
    if let Some(refreshed) = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE id = $1
        "#,
    )
    .bind(plan.id)
    .fetch_optional(&state.db)
    .await?
    {
        plan = refreshed;
    }

    let exercises = sqlx::query_as::<_, PlannedExerciseWithDetails>(
        r#"
        SELECT pe.id, pe.weekly_plan_id, pe.exercise_id, pe.day_label, pe.day_index,
               pe.exercise_order, pe.target_sets, pe.target_reps, pe.target_weight_kg,
               pe.target_duration_minutes, pe.target_distance_km, pe.target_intensity,
               pe.coaching_notes, pe.actual_log, pe.logged_at,
               pe.status, pe.created_by, pe.updated_by,
               pe.superset_group, pe.rest_seconds,
               e.name AS exercise_name, e.exercise_type, e.muscle_group, e.youtube_url
        FROM public.planned_exercises pe
        JOIN public.exercises e ON e.id = pe.exercise_id
        WHERE pe.weekly_plan_id = $1
        ORDER BY pe.day_index ASC, pe.exercise_order ASC
        "#,
    )
    .bind(plan.id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(WeeklyPlanWithExercises { plan, exercises }))
}

pub async fn log_exercise(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<LogExerciseRequest>,
) -> Result<Json<PlannedExercise>, AppError> {
    let email = auth_user
        .email
        .clone()
        .unwrap_or_else(|| "user".to_string());

    // Determine target status: default to "completed" unless explicitly "active"
    let new_status = match payload.status.as_deref() {
        Some("active") => "active",
        _ => "completed",
    };

    let cleaned_log = payload
        .actual_log
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    let updated = sqlx::query_as::<_, PlannedExercise>(
        r#"
        UPDATE public.planned_exercises pe
        SET actual_log = CASE WHEN $4 = 'active' THEN NULL ELSE $2 END,
            logged_at = CASE WHEN $4 = 'active' THEN NULL ELSE COALESCE(pe.logged_at, now()) END,
            status = $4,
            updated_by = $5
        FROM public.weekly_plans wp
        WHERE pe.id = $1
          AND pe.weekly_plan_id = wp.id
          AND wp.user_id = $3
        RETURNING pe.id, pe.weekly_plan_id, pe.exercise_id, pe.day_label, pe.day_index,
                  pe.exercise_order, pe.target_sets, pe.target_reps, pe.target_weight_kg,
                  pe.target_duration_minutes, pe.target_distance_km, pe.target_intensity,
                  pe.coaching_notes, pe.actual_log, pe.logged_at,
                  pe.status, pe.created_by, pe.updated_by,
                  pe.superset_group, pe.rest_seconds
        "#,
    )
    .bind(id)
    .bind(&cleaned_log)
    .bind(auth_user.user_id)
    .bind(new_status)
    .bind(&email)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| {
        AppError::NotFound(format!(
            "Planned exercise {} not found or does not belong to you",
            id
        ))
    })?;

    sync_weekly_plan_completion(&state.db, updated.weekly_plan_id, auth_user.user_id, &email)
        .await?;

    Ok(Json(updated))
}

pub async fn delete_planned_exercise(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let mut tx = state.db.begin().await?;
    let weekly_plan_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        DELETE FROM public.planned_exercises pe
        USING public.weekly_plans wp
        WHERE pe.id = $1
          AND pe.weekly_plan_id = wp.id
          AND wp.user_id = $2
        RETURNING pe.weekly_plan_id
        "#,
    )
    .bind(id)
    .bind(auth_user.user_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(plan_id) = weekly_plan_id else {
        return Err(AppError::NotFound(
            "Planned exercise not found or does not belong to you".to_string(),
        ));
    };

    dissolve_singleton_supersets(&mut tx, plan_id).await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::{is_valid_cardio_log, is_valid_set_log};

    #[test]
    fn accepts_valid_compact_set_logs() {
        assert!(is_valid_set_log("3x10x50"));
        assert!(is_valid_set_log("3x10-8-6x50-40-35"));
        assert!(is_valid_set_log("3x10-8-6x50"));
        assert!(is_valid_set_log("3x10x50-55-60"));
        assert!(is_valid_set_log("2x8x80-82.5"));
        assert!(is_valid_set_log("3x12x0"));
        assert!(is_valid_set_log("1x5x100"));
        assert!(is_valid_set_log("3X10X50"));
    }

    #[test]
    fn rejects_invalid_or_legacy_logs() {
        assert!(!is_valid_set_log(""));
        assert!(!is_valid_set_log("   "));
        assert!(!is_valid_set_log("3x10"));
        assert!(!is_valid_set_log("0x10x50"));
        assert!(!is_valid_set_log("3x10-8x50"));
        assert!(!is_valid_set_log("3x10x50-40"));
        assert!(!is_valid_set_log("3x10.5x50"));
        assert!(!is_valid_set_log("-3x10x50"));
        assert!(!is_valid_set_log("3x10x50."));
        assert!(!is_valid_set_log("3x10x.5"));
        assert!(!is_valid_set_log("4x8 @ 82.5kg, felt easy"));
    }

    #[test]
    fn accepts_valid_cardio_logs() {
        assert!(is_valid_cardio_log("30 min"));
        assert!(is_valid_cardio_log("5 km"));
        assert!(is_valid_cardio_log("5.25 km"));
        assert!(is_valid_cardio_log("0 km"));
        assert!(is_valid_cardio_log("145 bpm"));
        assert!(is_valid_cardio_log("30 min · 5 km"));
        assert!(is_valid_cardio_log("30 min · 145 bpm"));
        assert!(is_valid_cardio_log("30 min · 5 km · 145 bpm"));
        assert!(is_valid_cardio_log("30 min | Zone 2"));
        assert!(is_valid_cardio_log("30 min · 145 bpm | Zone 2"));
        assert!(is_valid_cardio_log("30 min · 5.2 km · 152 bpm | Incline 12, 5 km/h"));
        assert!(is_valid_cardio_log("Zone 2"));
    }

    #[test]
    fn rejects_invalid_cardio_logs() {
        assert!(!is_valid_cardio_log(""));
        assert!(!is_valid_cardio_log("   "));
        assert!(!is_valid_cardio_log("0 min"));
        assert!(!is_valid_cardio_log("-10 min"));
        assert!(!is_valid_cardio_log("30 min | "));
        assert!(!is_valid_cardio_log("abc km"));
        assert!(!is_valid_cardio_log("30 min · 20 min"));
        assert!(!is_valid_cardio_log("0 bpm"));
        assert!(!is_valid_cardio_log("29 bpm"));
        assert!(!is_valid_cardio_log("251 bpm"));
        assert!(!is_valid_cardio_log("-120 bpm"));
        assert!(!is_valid_cardio_log("145.5 bpm"));
        assert!(!is_valid_cardio_log("abc bpm"));
        assert!(!is_valid_cardio_log("30 min · 140 bpm · 150 bpm"));
    }
}
