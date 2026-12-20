use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{AuthUser, CoachUser},
    models::exercise::{
        CreateExerciseRequest, Exercise, ExerciseFilter, UpdateExerciseRequest,
    },
    AppState,
};

const VALID_MUSCLE_GROUPS: &[&str] = &[
    "chest",
    "back",
    "shoulders",
    "legs",
    "arms",
    "core",
    "full_body",
];

fn validate_exercise_type_and_muscle(
    exercise_type: &str,
    muscle_group: Option<&str>,
) -> Result<(String, Option<String>), AppError> {
    let normalized_type = exercise_type.trim().to_lowercase();
    if normalized_type != "strength" && normalized_type != "cardio" {
        return Err(AppError::BadRequest(format!(
            "Invalid exercise_type '{}'. Must be 'strength' or 'cardio'",
            exercise_type
        )));
    }

    let normalized_muscle = muscle_group
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    if let Some(ref mg) = normalized_muscle {
        if !VALID_MUSCLE_GROUPS.contains(&mg.as_str()) {
            return Err(AppError::BadRequest(format!(
                "Invalid muscle_group '{}'",
                mg
            )));
        }
    }

    if normalized_type == "strength" && normalized_muscle.is_none() {
        return Err(AppError::BadRequest(
            "muscle_group is required for strength exercises".to_string(),
        ));
    }

    Ok((normalized_type, normalized_muscle))
}

pub async fn list_exercises(
    _auth_user: AuthUser,
    State(state): State<AppState>,
    Query(filter): Query<ExerciseFilter>,
) -> Result<Json<Vec<Exercise>>, AppError> {
    let muscle_group = filter
        .muscle_group
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let exercise_type = filter
        .exercise_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    let exercises = sqlx::query_as::<_, Exercise>(
        r#"
        SELECT id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        FROM public.exercises
        WHERE ($1::text IS NULL OR muscle_group = $1)
          AND ($2::text IS NULL OR exercise_type = $2)
        ORDER BY created_at DESC, name ASC
        "#,
    )
    .bind(muscle_group)
    .bind(exercise_type)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(exercises))
}

pub async fn get_exercise(
    _auth_user: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Exercise>, AppError> {
    let exercise = sqlx::query_as::<_, Exercise>(
        r#"
        SELECT id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        FROM public.exercises
        WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Exercise with id {} not found", id)))?;

    Ok(Json(exercise))
}

pub async fn create_exercise(
    _coach: CoachUser,
    State(state): State<AppState>,
    Json(payload): Json<CreateExerciseRequest>,
) -> Result<(StatusCode, Json<Exercise>), AppError> {
    let (exercise_type, muscle_group) =
        validate_exercise_type_and_muscle(&payload.exercise_type, payload.muscle_group.as_deref())?;
    let metadata = payload.metadata.unwrap_or_else(|| serde_json::json!({}));

    let exercise = sqlx::query_as::<_, Exercise>(
        r#"
        INSERT INTO public.exercises (name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, now())
        RETURNING id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        "#,
    )
    .bind(payload.name)
    .bind(exercise_type)
    .bind(muscle_group)
    .bind(payload.description)
    .bind(payload.notes)
    .bind(payload.youtube_url)
    .bind(metadata)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(exercise)))
}

pub async fn update_exercise(
    _coach: CoachUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(payload): Json<UpdateExerciseRequest>,
) -> Result<Json<Exercise>, AppError> {
    let existing = sqlx::query_as::<_, Exercise>(
        r#"
        SELECT id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        FROM public.exercises
        WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Exercise with id {} not found", id)))?;

    let next_type = payload
        .exercise_type
        .as_deref()
        .unwrap_or(&existing.exercise_type);
    let next_muscle = match &payload.muscle_group {
        Some(inner) => inner.as_deref(),
        None => existing.muscle_group.as_deref(),
    };
    let (validated_type, validated_muscle) =
        validate_exercise_type_and_muscle(next_type, next_muscle)?;

    let exercise = sqlx::query_as::<_, Exercise>(
        r#"
        UPDATE public.exercises
        SET name = COALESCE($2, name),
            exercise_type = $3,
            muscle_group = $4,
            description = COALESCE($5, description),
            notes = COALESCE($6, notes),
            youtube_url = COALESCE($7, youtube_url),
            metadata = COALESCE($8, metadata)
        WHERE id = $1
        RETURNING id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        "#,
    )
    .bind(id)
    .bind(payload.name)
    .bind(validated_type)
    .bind(validated_muscle)
    .bind(payload.description)
    .bind(payload.notes)
    .bind(payload.youtube_url)
    .bind(payload.metadata)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(exercise))
}

pub async fn delete_exercise(
    _coach: CoachUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    // Delete any planned exercises referencing this exercise first
    sqlx::query("DELETE FROM public.planned_exercises WHERE exercise_id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;

    let result = sqlx::query("DELETE FROM public.exercises WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("Exercise with id {} not found", id)));
    }

    Ok(StatusCode::NO_CONTENT)
}
