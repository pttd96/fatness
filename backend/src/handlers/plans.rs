use std::collections::HashSet;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{Datelike, Duration, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::AuthUser,
    models::{
        plan::{
            CreatePlanRequest, PaginationParams, PlanSummary, ReorderExercisesRequest,
            RolloverPlanRequest, UpdatePlanRequest, WeeklyPlan, WeeklyPlanWithExercises,
        },
        planned_exercise::PlannedExerciseWithDetails,
    },
    AppState,
};

pub(crate) fn normalize_superset_group(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

pub(crate) fn validate_rest_seconds(val: Option<i32>) -> Result<Option<i32>, AppError> {
    if let Some(secs) = val {
        if secs < 0 {
            return Err(AppError::BadRequest(
                "rest_seconds must be greater than or equal to 0".to_string(),
            ));
        }
    }
    Ok(val)
}

pub(crate) fn validate_cardio_targets(
    duration_minutes: Option<i32>,
    distance_km: Option<f32>,
    intensity: Option<&str>,
) -> Result<(Option<i32>, Option<f32>, Option<String>), AppError> {
    if let Some(dur) = duration_minutes {
        if dur <= 0 {
            return Err(AppError::BadRequest(
                "target_duration_minutes must be greater than 0".to_string(),
            ));
        }
    }
    if let Some(dist) = distance_km {
        if !dist.is_finite() || dist < 0.0 {
            return Err(AppError::BadRequest(
                "target_distance_km must be greater than or equal to 0".to_string(),
            ));
        }
    }
    let cleaned_intensity = intensity
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    Ok((duration_minutes, distance_km, cleaned_intensity))
}

/// Clears `superset_group` on any group within a day that has fewer than 2 exercises.
/// Intentionally preserves `rest_seconds` since solo exercises also support rest times.
pub(crate) async fn dissolve_singleton_supersets(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    weekly_plan_id: Uuid,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE public.planned_exercises
        SET superset_group = NULL
        WHERE weekly_plan_id = $1
          AND superset_group IS NOT NULL
          AND (day_index, superset_group) IN (
              SELECT day_index, superset_group
              FROM public.planned_exercises
              WHERE weekly_plan_id = $1
                AND superset_group IS NOT NULL
              GROUP BY day_index, superset_group
              HAVING COUNT(*) < 2
          )
        "#,
    )
    .bind(weekly_plan_id)
    .execute(&mut **tx)
    .await?;

    Ok(())
}

pub async fn get_current_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    let today = Utc::now().date_naive();
    let days_from_monday = today.weekday().num_days_from_monday();
    let this_monday = today - Duration::days(days_from_monday as i64);

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT w.id, w.user_id, w.week_start, w.split_type, w.llm_prompt_used, w.llm_raw_response,
               w.status, w.created_by, w.updated_by, w.saved_plan_id, w.created_at
        FROM public.weekly_plans w
        WHERE w.user_id = $1
          AND (
            w.status = 'active'
            OR (
              w.week_start = $2
              AND w.status = 'completed'
              AND EXISTS (
                SELECT 1
                FROM public.planned_exercises pe
                WHERE pe.weekly_plan_id = w.id
                  AND pe.status = 'completed'
              )
            )
          )
        ORDER BY (w.status = 'active') DESC, w.week_start DESC
        LIMIT 1
        "#,
    )
    .bind(auth_user.user_id)
    .bind(this_monday)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("No active or current weekly plan found".to_string()))?;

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

pub async fn get_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    let plan = sqlx::query_as::<_, WeeklyPlan>(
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
    .ok_or_else(|| AppError::NotFound(format!("Plan with id {} not found", plan_id)))?;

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

pub async fn list_plans(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Query(pagination): Query<PaginationParams>,
) -> Result<Json<Vec<PlanSummary>>, AppError> {
    let page = pagination.page.unwrap_or(1).max(1);
    let per_page = pagination.per_page.unwrap_or(10).clamp(1, 50);
    let offset = ((page - 1) * per_page) as i64;

    let plans = sqlx::query_as::<_, PlanSummary>(
        r#"
        SELECT id, week_start, split_type, status, created_at
        FROM public.weekly_plans
        WHERE user_id = $1
        ORDER BY week_start DESC
        LIMIT $2 OFFSET $3
        "#,
    )
    .bind(auth_user.user_id)
    .bind(per_page as i64)
    .bind(offset)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(plans))
}

async fn verify_owned_saved_plan_id(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    owner_user_id: Uuid,
    saved_plan_id: Option<Uuid>,
) -> Result<Option<Uuid>, AppError> {
    if let Some(sp_id) = saved_plan_id {
        let owns = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM public.saved_plans WHERE id = $1 AND user_id = $2)",
        )
        .bind(sp_id)
        .bind(owner_user_id)
        .fetch_one(&mut **tx)
        .await?;

        if !owns {
            return Err(AppError::BadRequest(
                "Referenced saved_plan_id does not exist or does not belong to this user"
                    .to_string(),
            ));
        }
        Ok(Some(sp_id))
    } else {
        Ok(None)
    }
}

pub async fn create_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Json(payload): Json<CreatePlanRequest>,
) -> Result<(StatusCode, Json<WeeklyPlanWithExercises>), AppError> {
    let email = auth_user.email.clone();
    let mut tx = state.db.begin().await?;

    let verified_saved_plan_id =
        verify_owned_saved_plan_id(&mut tx, auth_user.user_id, payload.saved_plan_id).await?;

    // Enforce single active weekly plan per user
    sqlx::query(
        "UPDATE public.weekly_plans SET status = 'completed' WHERE user_id = $1 AND status = 'active' AND week_start != $2",
    )
    .bind(auth_user.user_id)
    .bind(payload.week_start)
    .execute(&mut *tx)
    .await?;

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        INSERT INTO public.weekly_plans (user_id, week_start, split_type, status, created_by, updated_by, saved_plan_id, created_at)
        VALUES ($1, $2, $3, 'active', $4, $4, $5, now())
        ON CONFLICT (user_id, week_start)
        DO UPDATE SET split_type = EXCLUDED.split_type,
                      status = 'active',
                      updated_by = EXCLUDED.updated_by,
                      saved_plan_id = EXCLUDED.saved_plan_id
        RETURNING id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(payload.week_start)
    .bind(&payload.split_type)
    .bind(&email)
    .bind(verified_saved_plan_id)
    .fetch_one(&mut *tx)
    .await?;

    // Delete existing exercises if overwriting a week plan
    sqlx::query(
        r#"
        DELETE FROM public.planned_exercises
        WHERE weekly_plan_id = $1
        "#,
    )
    .bind(plan.id)
    .execute(&mut *tx)
    .await?;

    // Get a fallback exercise ID if needed
    let first_db_exercise = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.exercises ORDER BY created_at ASC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;

    for ex in &payload.exercises {
        // Resolve exercise_id safely whether it's UUID, string ID, or name
        let resolved_id = match &ex.exercise_id {
            Value::String(s) => {
                if let Ok(u) = Uuid::parse_str(s) {
                    let exists = sqlx::query_scalar::<_, bool>(
                        "SELECT EXISTS(SELECT 1 FROM public.exercises WHERE id = $1)",
                    )
                    .bind(u)
                    .fetch_one(&mut *tx)
                    .await
                    .unwrap_or(false);

                    if exists {
                        u
                    } else {
                        first_db_exercise.unwrap_or_else(Uuid::new_v4)
                    }
                } else {
                    // Try looking up by name
                    let by_name = sqlx::query_scalar::<_, Uuid>(
                        "SELECT id FROM public.exercises WHERE name ILIKE $1 LIMIT 1",
                    )
                    .bind(format!("%{}%", s))
                    .fetch_optional(&mut *tx)
                    .await
                    .unwrap_or(None);

                    by_name.or(first_db_exercise).unwrap_or_else(Uuid::new_v4)
                }
            }
            _ => first_db_exercise.unwrap_or_else(Uuid::new_v4),
        };

        let coaching_notes = ex.coaching_notes.as_deref().filter(|s| !s.trim().is_empty());
        let target_reps = ex.target_reps.as_deref().filter(|s| !s.trim().is_empty());
        let actual_log = ex.actual_log.as_deref().filter(|s| !s.trim().is_empty());
        let superset_group = normalize_superset_group(ex.superset_group.as_deref());
        let rest_seconds = validate_rest_seconds(ex.rest_seconds)?;
        let (target_duration_minutes, target_distance_km, target_intensity) =
            validate_cardio_targets(
                ex.target_duration_minutes,
                ex.target_distance_km,
                ex.target_intensity.as_deref(),
            )?;
        let status = if actual_log.is_some() { "completed" } else { "active" };

        sqlx::query(
            r#"
            INSERT INTO public.planned_exercises (
                weekly_plan_id, exercise_id, day_label, day_index, exercise_order,
                target_sets, target_reps, target_weight_kg,
                target_duration_minutes, target_distance_km, target_intensity,
                coaching_notes, actual_log, logged_at,
                status, created_by, updated_by, superset_group, rest_seconds
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CASE WHEN $13 IS NOT NULL THEN now() ELSE NULL END, $14, $15, $15, $16, $17)
            "#,
        )
        .bind(plan.id)
        .bind(resolved_id)
        .bind(&ex.day_label)
        .bind(ex.day_index)
        .bind(ex.exercise_order)
        .bind(ex.target_sets)
        .bind(target_reps)
        .bind(ex.target_weight_kg)
        .bind(target_duration_minutes)
        .bind(target_distance_km)
        .bind(&target_intensity)
        .bind(coaching_notes)
        .bind(actual_log)
        .bind(status)
        .bind(&email)
        .bind(&superset_group)
        .bind(rest_seconds)
        .execute(&mut *tx)
        .await?;
    }

    dissolve_singleton_supersets(&mut tx, plan.id).await?;
    tx.commit().await?;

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

    Ok((StatusCode::CREATED, Json(WeeklyPlanWithExercises { plan, exercises })))
}

pub async fn delete_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let result = sqlx::query(
        r#"
        DELETE FROM public.weekly_plans
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(plan_id)
    .bind(auth_user.user_id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Plan not found".to_string()));
    }

    Ok(StatusCode::NO_CONTENT)
}

pub async fn generate_plan(
    _auth_user: AuthUser,
    State(_state): State<AppState>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    Ok((
        StatusCode::NOT_IMPLEMENTED,
        Json(json!({
            "message": "Vertex AI weekly plan generation is scheduled for Phase 3"
        })),
    ))
}

pub async fn add_planned_exercise(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
    Json(payload): Json<crate::models::plan::CreatePlannedExerciseInput>,
) -> Result<(StatusCode, Json<PlannedExerciseWithDetails>), AppError> {
    // 1. Verify plan belongs to user
    let plan = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.weekly_plans WHERE id = $1 AND user_id = $2",
    )
    .bind(plan_id)
    .bind(auth_user.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Plan {} not found", plan_id)))?;

    // 2. Resolve exercise ID
    let first_db_exercise = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.exercises ORDER BY created_at ASC LIMIT 1",
    )
    .fetch_optional(&state.db)
    .await?;

    let resolved_id = match &payload.exercise_id {
        Value::String(s) => {
            if let Ok(u) = Uuid::parse_str(s) {
                let exists = sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM public.exercises WHERE id = $1)",
                )
                .bind(u)
                .fetch_one(&state.db)
                .await
                .unwrap_or(false);

                if exists {
                    u
                } else {
                    first_db_exercise.unwrap_or_else(Uuid::new_v4)
                }
            } else {
                let by_name = sqlx::query_scalar::<_, Uuid>(
                    "SELECT id FROM public.exercises WHERE name ILIKE $1 LIMIT 1",
                )
                .bind(format!("%{}%", s))
                .fetch_optional(&state.db)
                .await
                .unwrap_or(None);

                by_name.or(first_db_exercise).unwrap_or_else(Uuid::new_v4)
            }
        }
        _ => first_db_exercise.unwrap_or_else(Uuid::new_v4),
    };

    // 3. Determine order if <= 0
    let exercise_order = if payload.exercise_order > 0 {
        payload.exercise_order
    } else {
        let max_order = sqlx::query_scalar::<_, Option<i32>>(
            "SELECT MAX(exercise_order) FROM public.planned_exercises WHERE weekly_plan_id = $1 AND day_index = $2",
        )
        .bind(plan)
        .bind(payload.day_index)
        .fetch_one(&state.db)
        .await
        .unwrap_or(None)
        .unwrap_or(0);
        max_order + 1
    };

    let coaching_notes = payload.coaching_notes.as_deref().filter(|s| !s.trim().is_empty());
    let target_reps = payload.target_reps.as_deref().filter(|s| !s.trim().is_empty());
    let actual_log = payload.actual_log.as_deref().filter(|s| !s.trim().is_empty());
    let superset_group = normalize_superset_group(payload.superset_group.as_deref());
    let rest_seconds = validate_rest_seconds(payload.rest_seconds)?;
    let (target_duration_minutes, target_distance_km, target_intensity) = validate_cardio_targets(
        payload.target_duration_minutes,
        payload.target_distance_km,
        payload.target_intensity.as_deref(),
    )?;

    let email = auth_user.email.clone();
    let inserted_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO public.planned_exercises (
            weekly_plan_id, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, actual_log, logged_at,
            status, created_by, updated_by, superset_group, rest_seconds
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CASE WHEN $13 IS NOT NULL THEN now() ELSE NULL END, 'active', $14, $14, $15, $16)
        RETURNING id
        "#,
    )
    .bind(plan)
    .bind(resolved_id)
    .bind(&payload.day_label)
    .bind(payload.day_index)
    .bind(exercise_order)
    .bind(payload.target_sets)
    .bind(target_reps)
    .bind(payload.target_weight_kg)
    .bind(target_duration_minutes)
    .bind(target_distance_km)
    .bind(&target_intensity)
    .bind(coaching_notes)
    .bind(actual_log)
    .bind(&email)
    .bind(&superset_group)
    .bind(rest_seconds)
    .fetch_one(&state.db)
    .await?;

    let exercise = sqlx::query_as::<_, PlannedExerciseWithDetails>(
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
        WHERE pe.id = $1
        "#,
    )
    .bind(inserted_id)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(exercise)))
}

pub async fn reorder_planned_exercises(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
    Json(payload): Json<ReorderExercisesRequest>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    // 1. Verify plan exists and belongs to auth_user
    let plan = sqlx::query_as::<_, WeeklyPlan>(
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

    // 2. Atomically update exercise_order (and optionally day_index/day_label, superset_group, rest_seconds)
    let mut tx = state.db.begin().await?;
    for item in &payload.items {
        let update_superset = item.superset_group.is_some();
        let superset_val = match &item.superset_group {
            Some(inner) => normalize_superset_group(inner.as_deref()),
            None => None,
        };
        let update_rest = item.rest_seconds.is_some();
        let rest_val = match item.rest_seconds {
            Some(inner) => validate_rest_seconds(inner)?,
            None => None,
        };

        if let (Some(day_idx), Some(day_lbl)) = (item.day_index, &item.day_label) {
            sqlx::query(
                r#"
                UPDATE public.planned_exercises
                SET day_index = $1,
                    day_label = $2,
                    exercise_order = $3,
                    superset_group = CASE WHEN $6 THEN $7 ELSE superset_group END,
                    rest_seconds = CASE WHEN $8 THEN $9 ELSE rest_seconds END
                WHERE id = $4 AND weekly_plan_id = $5
                "#,
            )
            .bind(day_idx)
            .bind(day_lbl)
            .bind(item.exercise_order)
            .bind(item.id)
            .bind(plan.id)
            .bind(update_superset)
            .bind(&superset_val)
            .bind(update_rest)
            .bind(rest_val)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                r#"
                UPDATE public.planned_exercises
                SET exercise_order = $1,
                    superset_group = CASE WHEN $4 THEN $5 ELSE superset_group END,
                    rest_seconds = CASE WHEN $6 THEN $7 ELSE rest_seconds END
                WHERE id = $2 AND weekly_plan_id = $3
                "#,
            )
            .bind(item.exercise_order)
            .bind(item.id)
            .bind(plan.id)
            .bind(update_superset)
            .bind(&superset_val)
            .bind(update_rest)
            .bind(rest_val)
            .execute(&mut *tx)
            .await?;
        }
    }
    dissolve_singleton_supersets(&mut tx, plan.id).await?;
    tx.commit().await?;

    // 3. Return full updated plan with exercises ordered by day_index ASC, exercise_order ASC
    let exercises = fetch_plan_exercises(&state.db, plan.id).await?;

    Ok(Json(WeeklyPlanWithExercises { plan, exercises }))
}

pub(crate) async fn resolve_exercise_id(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    raw_id: &Value,
    fallback_id: Option<Uuid>,
) -> Uuid {
    match raw_id {
        Value::String(s) => {
            if let Ok(u) = Uuid::parse_str(s) {
                let exists = sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM public.exercises WHERE id = $1)",
                )
                .bind(u)
                .fetch_one(&mut **tx)
                .await
                .unwrap_or(false);

                if exists {
                    u
                } else {
                    fallback_id.unwrap_or_else(Uuid::new_v4)
                }
            } else {
                let by_name = sqlx::query_scalar::<_, Uuid>(
                    "SELECT id FROM public.exercises WHERE name ILIKE $1 LIMIT 1",
                )
                .bind(format!("%{}%", s))
                .fetch_optional(&mut **tx)
                .await
                .unwrap_or(None);

                by_name.or(fallback_id).unwrap_or_else(Uuid::new_v4)
            }
        }
        _ => fallback_id.unwrap_or_else(Uuid::new_v4),
    }
}

pub(crate) async fn fetch_plan_exercises(
    db: &sqlx::PgPool,
    plan_id: Uuid,
) -> Result<Vec<PlannedExerciseWithDetails>, AppError> {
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
    .bind(plan_id)
    .fetch_all(db)
    .await?;

    Ok(exercises)
}

/// Atomically syncs a weekly plan's metadata and exercises in place inside an open transaction.
/// Existing rows matched by `id` are UPDATEd so `actual_log`, `logged_at`, and `status` are NEVER wiped.
/// Rows without an `id` are INSERTed, and removed rows are DELETEd.
pub(crate) async fn sync_plan_in_place(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_id: Uuid,
    owner_user_id: Uuid,
    actor_email: Option<&str>,
    payload: &UpdatePlanRequest,
) -> Result<WeeklyPlan, AppError> {
    // 1. Check for week_start conflict with a different plan belonging to the same user
    let conflict = sqlx::query_scalar::<_, bool>(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM public.weekly_plans
            WHERE user_id = $1 AND week_start = $2 AND id != $3
        )
        "#,
    )
    .bind(owner_user_id)
    .bind(payload.week_start)
    .bind(plan_id)
    .fetch_one(&mut **tx)
    .await?;

    if conflict {
        return Err(AppError::BadRequest(format!(
            "A workout plan already exists for the week of {}. Choose a different start date or create a new plan.",
            payload.week_start
        )));
    }

    // 2. Update plan metadata without altering status
    let update_saved_plan_link = payload.saved_plan_id.is_some();
    let next_saved_plan_id = match payload.saved_plan_id {
        Some(maybe_id) => verify_owned_saved_plan_id(tx, owner_user_id, maybe_id).await?,
        None => None,
    };

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        UPDATE public.weekly_plans
        SET week_start = $1,
            split_type = $2,
            updated_by = COALESCE($3, updated_by),
            saved_plan_id = CASE WHEN $6 THEN $7 ELSE saved_plan_id END
        WHERE id = $4 AND user_id = $5
        RETURNING id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        "#,
    )
    .bind(payload.week_start)
    .bind(&payload.split_type)
    .bind(actor_email)
    .bind(plan_id)
    .bind(owner_user_id)
    .bind(update_saved_plan_link)
    .bind(next_saved_plan_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Plan {} not found", plan_id)))?;

    // 3. Collect existing planned_exercise IDs for this plan
    let existing_rows = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.planned_exercises WHERE weekly_plan_id = $1",
    )
    .bind(plan.id)
    .fetch_all(&mut **tx)
    .await?;
    let existing_ids: HashSet<Uuid> = existing_rows.into_iter().collect();

    let first_db_exercise = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM public.exercises ORDER BY created_at ASC LIMIT 1",
    )
    .fetch_optional(&mut **tx)
    .await?;

    let mut kept_ids: HashSet<Uuid> = HashSet::new();

    for ex in &payload.exercises {
        let resolved_id = resolve_exercise_id(tx, &ex.exercise_id, first_db_exercise).await;
        let coaching_notes = ex.coaching_notes.as_deref().filter(|s| !s.trim().is_empty());
        let target_reps = ex.target_reps.as_deref().filter(|s| !s.trim().is_empty());
        let superset_group = normalize_superset_group(ex.superset_group.as_deref());
        let rest_seconds = validate_rest_seconds(ex.rest_seconds)?;
        let (target_duration_minutes, target_distance_km, target_intensity) =
            validate_cardio_targets(
                ex.target_duration_minutes,
                ex.target_distance_km,
                ex.target_intensity.as_deref(),
            )?;

        if let Some(existing_id) = ex.id {
            if existing_ids.contains(&existing_id) && !kept_ids.contains(&existing_id) {
                sqlx::query(
                    r#"
                    UPDATE public.planned_exercises
                    SET exercise_id = $1,
                        day_label = $2,
                        day_index = $3,
                        exercise_order = $4,
                        target_sets = $5,
                        target_reps = $6,
                        target_weight_kg = $7,
                        target_duration_minutes = $8,
                        target_distance_km = $9,
                        target_intensity = $10,
                        coaching_notes = $11,
                        superset_group = $12,
                        rest_seconds = $13,
                        updated_by = COALESCE($14, updated_by)
                    WHERE id = $15 AND weekly_plan_id = $16
                    "#,
                )
                .bind(resolved_id)
                .bind(&ex.day_label)
                .bind(ex.day_index)
                .bind(ex.exercise_order)
                .bind(ex.target_sets)
                .bind(target_reps)
                .bind(ex.target_weight_kg)
                .bind(target_duration_minutes)
                .bind(target_distance_km)
                .bind(&target_intensity)
                .bind(coaching_notes)
                .bind(&superset_group)
                .bind(rest_seconds)
                .bind(actor_email)
                .bind(existing_id)
                .bind(plan.id)
                .execute(&mut **tx)
                .await?;

                kept_ids.insert(existing_id);
                continue;
            }
        }

        sqlx::query(
            r#"
            INSERT INTO public.planned_exercises (
                weekly_plan_id, exercise_id, day_label, day_index, exercise_order,
                target_sets, target_reps, target_weight_kg,
                target_duration_minutes, target_distance_km, target_intensity,
                coaching_notes, status, created_by, updated_by, superset_group, rest_seconds
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, $13, $14, $15)
            "#,
        )
        .bind(plan.id)
        .bind(resolved_id)
        .bind(&ex.day_label)
        .bind(ex.day_index)
        .bind(ex.exercise_order)
        .bind(ex.target_sets)
        .bind(target_reps)
        .bind(ex.target_weight_kg)
        .bind(target_duration_minutes)
        .bind(target_distance_km)
        .bind(&target_intensity)
        .bind(coaching_notes)
        .bind(actor_email)
        .bind(&superset_group)
        .bind(rest_seconds)
        .execute(&mut **tx)
        .await?;
    }

    // 4. Delete rows removed from the plan
    let removed_ids: Vec<Uuid> = existing_ids.difference(&kept_ids).copied().collect();
    if !removed_ids.is_empty() {
        sqlx::query(
            "DELETE FROM public.planned_exercises WHERE weekly_plan_id = $1 AND id = ANY($2)",
        )
        .bind(plan.id)
        .bind(&removed_ids)
        .execute(&mut **tx)
        .await?;
    }

    // 5. Dissolve any singleton superset groups
    dissolve_singleton_supersets(tx, plan.id).await?;

    Ok(plan)
}

pub async fn update_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(plan_id): Path<Uuid>,
    Json(payload): Json<UpdatePlanRequest>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    let mut tx = state.db.begin().await?;
    let plan = sync_plan_in_place(
        &mut tx,
        plan_id,
        auth_user.user_id,
        auth_user.email.as_deref(),
        &payload,
    )
    .await?;
    tx.commit().await?;

    let exercises = fetch_plan_exercises(&state.db, plan.id).await?;
    Ok(Json(WeeklyPlanWithExercises { plan, exercises }))
}

pub async fn rollover_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Json(payload): Json<RolloverPlanRequest>,
) -> Result<(StatusCode, Json<WeeklyPlanWithExercises>), AppError> {
    let email = auth_user.email.clone();

    let latest_plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(auth_user.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("No previous plan found to rollover".to_string()))?;

    let new_week_start = payload
        .new_week_start
        .unwrap_or_else(|| latest_plan.week_start + Duration::days(7));

    let mut tx = state.db.begin().await?;

    sqlx::query(
        "UPDATE public.weekly_plans SET status = 'completed' WHERE user_id = $1 AND status = 'active' AND week_start != $2",
    )
    .bind(auth_user.user_id)
    .bind(new_week_start)
    .execute(&mut *tx)
    .await?;

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        INSERT INTO public.weekly_plans (user_id, week_start, split_type, status, created_by, updated_by, saved_plan_id, created_at)
        VALUES ($1, $2, $3, 'active', $4, $4, $5, now())
        ON CONFLICT (user_id, week_start)
        DO UPDATE SET split_type = EXCLUDED.split_type,
                      status = 'active',
                      updated_by = EXCLUDED.updated_by,
                      saved_plan_id = EXCLUDED.saved_plan_id
        RETURNING id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(new_week_start)
    .bind(&latest_plan.split_type)
    .bind(&email)
    .bind(latest_plan.saved_plan_id)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM public.planned_exercises WHERE weekly_plan_id = $1")
        .bind(plan.id)
        .execute(&mut *tx)
        .await?;

    sqlx::query(
        r#"
        INSERT INTO public.planned_exercises (
            weekly_plan_id, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, actual_log, logged_at, status, created_by, updated_by,
            superset_group, rest_seconds
        )
        SELECT
            $1, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, NULL, NULL, 'active', $2, $2,
            superset_group, rest_seconds
        FROM public.planned_exercises
        WHERE weekly_plan_id = $3
        ORDER BY day_index ASC, exercise_order ASC
        "#,
    )
    .bind(plan.id)
    .bind(&email)
    .bind(latest_plan.id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let exercises = fetch_plan_exercises(&state.db, plan.id).await?;
    Ok((StatusCode::CREATED, Json(WeeklyPlanWithExercises { plan, exercises })))
}
