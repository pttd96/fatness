use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde_json::Value;
use uuid::Uuid;

use crate::{
    errors::AppError,
    handlers::plans::{normalize_superset_group, validate_cardio_targets, validate_rest_seconds},
    middleware::auth::AuthUser,
    models::saved_plan::{
        saved_plan_limit_for_role, SavePlanExerciseInput, SavePlanRequest, SavedPlan,
        SavedPlanExerciseWithDetails, SavedPlanListResponse, SavedPlanSummary,
        SavedPlanWithExercises, MAX_SAVED_PLAN_DESCRIPTION_LEN, MAX_SAVED_PLAN_EXERCISES,
        MAX_SAVED_PLAN_NAME_LEN,
    },
    AppState,
};

const VALID_SPLIT_TYPES: &[&str] = &[
    "push_pull_legs",
    "upper_lower",
    "bro_split",
    "full_body",
    "custom",
];

fn validate_save_plan_payload(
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

    Ok((trimmed_name.to_string(), cleaned_description, normalized_split))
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

async fn insert_saved_plan_exercises(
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

async fn fetch_saved_plan_exercises(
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
               sp.share_slug, sp.forked_from_id,
               COUNT(DISTINCT spe.day_index)::bigint AS day_count,
               COUNT(spe.id)::bigint AS exercise_count,
               sp.created_at, sp.updated_at
        FROM public.saved_plans sp
        LEFT JOIN public.saved_plan_exercises spe ON spe.saved_plan_id = sp.id
        WHERE sp.user_id = $1
        GROUP BY sp.id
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
    let plan = sqlx::query_as::<_, SavedPlan>(
        r#"
        SELECT id, user_id, name, description, split_type, visibility,
               share_slug, forked_from_id, metadata, created_at, updated_at
        FROM public.saved_plans
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(id)
    .bind(auth_user.user_id)
    .fetch_optional(&state.db)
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

    let mut tx = state.db.begin().await?;

    // Serialize concurrent saves per user so quota cannot be bypassed by parallel requests
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)")
        .bind(auth_user.user_id.to_string())
        .execute(&mut *tx)
        .await?;

    let role = fetch_user_role(&mut *tx, auth_user.user_id).await?;
    let limit = saved_plan_limit_for_role(&role);

    let current_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM public.saved_plans WHERE user_id = $1",
    )
    .bind(auth_user.user_id)
    .fetch_one(&mut *tx)
    .await?;

    if current_count >= limit {
        return Err(AppError::BadRequest(format!(
            "Saved plan limit reached ({}/{}). Update an existing saved plan or delete one to create a new copy.",
            current_count, limit
        )));
    }

    let plan = sqlx::query_as::<_, SavedPlan>(
        r#"
        INSERT INTO public.saved_plans (
            user_id, name, description, split_type, visibility, metadata, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, 'private', $5, now(), now())
        RETURNING id, user_id, name, description, split_type, visibility,
                  share_slug, forked_from_id, metadata, created_at, updated_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(name)
    .bind(description)
    .bind(split_type)
    .bind(metadata)
    .fetch_one(&mut *tx)
    .await?;

    insert_saved_plan_exercises(&mut tx, plan.id, &payload.exercises).await?;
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

    let plan = sqlx::query_as::<_, SavedPlan>(
        r#"
        UPDATE public.saved_plans
        SET name = $3,
            description = $4,
            split_type = $5,
            metadata = COALESCE($6, metadata),
            updated_at = now()
        WHERE id = $1 AND user_id = $2
        RETURNING id, user_id, name, description, split_type, visibility,
                  share_slug, forked_from_id, metadata, created_at, updated_at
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
        .bind(plan.id)
        .execute(&mut *tx)
        .await?;

    insert_saved_plan_exercises(&mut tx, plan.id, &payload.exercises).await?;
    let exercises = fetch_saved_plan_exercises(&mut *tx, plan.id).await?;

    tx.commit().await?;

    Ok(Json(SavedPlanWithExercises { plan, exercises }))
}

pub async fn delete_saved_plan(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let result = sqlx::query("DELETE FROM public.saved_plans WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(auth_user.user_id)
        .execute(&state.db)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("Saved plan {} not found", id)));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::validate_save_plan_payload;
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

        // Unknown split normalizes cleanly to custom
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
}
