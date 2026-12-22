use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Duration;
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::{
    errors::AppError,
    handlers::plans::{
        dissolve_singleton_supersets, fetch_plan_exercises, normalize_superset_group,
        sync_plan_in_place, validate_cardio_targets, validate_rest_seconds,
    },
    middleware::auth::CoachUser,
    models::{
        coach::{AddExerciseToDayRequest, ClientLookupResponse, UpdateDayLabelRequest, UpdatePlannedExerciseTargets},
        plan::{
            CreatePlanRequest, ReorderExercisesRequest, RolloverPlanRequest, UpdatePlanRequest,
            WeeklyPlan, WeeklyPlanWithExercises,
        },
        planned_exercise::PlannedExerciseWithDetails,
        profile::UserProfile,
    },
    AppState,
};

#[derive(Debug, Deserialize)]
pub struct LookupQuery {
    pub email: String,
}

pub async fn list_coach_clients(
    coach: CoachUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<ClientLookupResponse>>, AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_default();
    if coach_email.trim().is_empty() {
        return Ok(Json(vec![]));
    }

    let clients = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE LOWER(coach_by) = LOWER($1)
        ORDER BY display_name ASC NULLS LAST, email ASC
        "#,
    )
    .bind(coach_email.trim())
    .fetch_all(&state.db)
    .await?;

    let mut result = Vec::new();
    for client in clients {
        let plan = sqlx::query_as::<_, WeeklyPlan>(
            r#"
            SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
            FROM public.weekly_plans
            WHERE user_id = $1
            ORDER BY (status = 'active') DESC, week_start DESC
            LIMIT 1
            "#,
        )
        .bind(client.user_id)
        .fetch_optional(&state.db)
        .await?;

        let active_plan = if let Some(p) = plan {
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
            .bind(p.id)
            .fetch_all(&state.db)
            .await?;

            Some(WeeklyPlanWithExercises { plan: p, exercises })
        } else {
            None
        };

        result.push(ClientLookupResponse {
            client_id: client.user_id,
            email: client.email,
            display_name: client.display_name,
            fitness_level: client.fitness_level,
            goal: client.goal,
            split_type: client.split_type,
            training_days_per_week: client.training_days_per_week,
            height_cm: client.height_cm,
            weight_kg: client.weight_kg,
            age: client.age,
            biological_sex: client.biological_sex,
            coach_by: client.coach_by,
            active_plan,
        });
    }

    Ok(Json(result))
}

pub async fn lookup_client(
    _coach: CoachUser,
    State(state): State<AppState>,
    Query(query): Query<LookupQuery>,
) -> Result<Json<ClientLookupResponse>, AppError> {
    let email = query.email.trim();
    if email.is_empty() {
        return Err(AppError::BadRequest("Email parameter is required".to_string()));
    }

    // 1. Find user profile by email
    let mut profile = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE LOWER(email) = LOWER($1)
        LIMIT 1
        "#,
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?;

    // If not found in user_profiles, check auth.users directly and create on the fly
    if profile.is_none() {
        let auth_user_id = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM auth.users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        )
        .bind(email)
        .fetch_optional(&state.db)
        .await?;

        if let Some(user_id) = auth_user_id {
            let created = sqlx::query_as::<_, UserProfile>(
                r#"
                INSERT INTO public.user_profiles (
                    user_id, email, role, fitness_level, goal, split_type,
                    training_days_per_week, coach_by, preferences, created_at, updated_at
                )
                VALUES ($1, $2, 'CLIENT', 'intermediate', 'hypertrophy', 'push_pull_legs', 4, NULL, '{}', now(), now())
                ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email
                RETURNING id, user_id, email, role, display_name, fitness_level, goal, split_type,
                          training_days_per_week, height_cm, weight_kg, age, biological_sex,
                          coach_by, preferences, created_at, updated_at
                "#,
            )
            .bind(user_id)
            .bind(email)
            .fetch_one(&state.db)
            .await?;
            profile = Some(created);
        }
    }

    let client = profile.ok_or_else(|| {
        AppError::NotFound(format!("No registered client found with email '{}'", email))
    })?;

    // 2. Fetch client's latest weekly plan (active or completed)
    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client.user_id)
    .fetch_optional(&state.db)
    .await?;

    let active_plan = if let Some(p) = plan {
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
        .bind(p.id)
        .fetch_all(&state.db)
        .await?;

        Some(WeeklyPlanWithExercises { plan: p, exercises })
    } else {
        None
    };

    Ok(Json(ClientLookupResponse {
        client_id: client.user_id,
        email: client.email,
        display_name: client.display_name,
        fitness_level: client.fitness_level,
        goal: client.goal,
        split_type: client.split_type,
        training_days_per_week: client.training_days_per_week,
        height_cm: client.height_cm,
        weight_kg: client.weight_kg,
        age: client.age,
        biological_sex: client.biological_sex,
        coach_by: client.coach_by,
        active_plan,
    }))
}

pub async fn create_or_update_client_plan(
    coach: CoachUser,
    State(state): State<AppState>,
    Path(client_id): Path<Uuid>,
    Json(payload): Json<CreatePlanRequest>,
) -> Result<(StatusCode, Json<WeeklyPlanWithExercises>), AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    // Verify client exists
    let client_profile = sqlx::query_as::<_, UserProfile>(
        "SELECT * FROM public.user_profiles WHERE user_id = $1",
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not exist".to_string()))?;

    // Check if client currently has an active plan
    let existing_active_plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1 AND status = 'active'
        LIMIT 1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?;

    let is_replacement = existing_active_plan.is_some();

    let mut tx = state.db.begin().await?;

    // If client had another active plan for a different week, mark it completed
    sqlx::query(
        "UPDATE public.weekly_plans SET status = 'completed' WHERE user_id = $1 AND status = 'active' AND week_start != $2"
    )
    .bind(client_id)
    .bind(payload.week_start)
    .execute(&mut *tx)
    .await?;

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        INSERT INTO public.weekly_plans (user_id, week_start, split_type, status, created_by, updated_by, saved_plan_id, created_at)
        VALUES ($1, $2, $3, 'active', $4, $4, NULL, now())
        ON CONFLICT (user_id, week_start)
        DO UPDATE SET split_type = EXCLUDED.split_type,
                      status = 'active',
                      updated_by = EXCLUDED.updated_by,
                      saved_plan_id = NULL
        RETURNING id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        "#,
    )
    .bind(client_id)
    .bind(payload.week_start)
    .bind(&payload.split_type)
    .bind(&coach_email)
    .fetch_one(&mut *tx)
    .await?;

    // Delete existing exercises if overwriting this week's plan
    sqlx::query("DELETE FROM public.planned_exercises WHERE weekly_plan_id = $1")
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
        .bind(&ex.target_reps)
        .bind(ex.target_weight_kg)
        .bind(target_duration_minutes)
        .bind(target_distance_km)
        .bind(&target_intensity)
        .bind(&ex.coaching_notes)
        .bind(&coach_email)
        .bind(&superset_group)
        .bind(rest_seconds)
        .execute(&mut *tx)
        .await?;
    }

    dissolve_singleton_supersets(&mut tx, plan.id).await?;

    // Insert notification to client
    if let Some(client_email) = &client_profile.email {
        let coach_name = sqlx::query_scalar::<_, Option<String>>(
            "SELECT display_name FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(coach.0.user_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten()
        .flatten()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| coach_email.split('@').next().unwrap_or(&coach_email).to_string());

        let split_label = payload.split_type.replace('_', " ");
        let (notif_type, notif_title, notif_message) = if is_replacement {
            (
                "plan_replaced",
                format!("Plan Replaced by Coach {}", coach_name),
                format!(
                    "Coach {} replaced your workout plan with a new {} plan for week of {}.",
                    coach_name,
                    split_label,
                    payload.week_start
                ),
            )
        } else {
            (
                "plan_created",
                format!("New Plan from Coach {}", coach_name),
                format!(
                    "Coach {} assigned a new {} weekly plan for you.",
                    coach_name,
                    split_label
                ),
            )
        };

        let _ = sqlx::query(
            r#"
            INSERT INTO public.notifications (
                recipient_email, sender_email, type, title, message, link_url, is_read, created_at
            )
            VALUES ($1, $2, $3, $4, $5, '/dashboard', false, now())
            "#,
        )
        .bind(client_email.trim().to_lowercase())
        .bind(coach_email.trim().to_lowercase())
        .bind(notif_type)
        .bind(notif_title)
        .bind(notif_message)
        .execute(&mut *tx)
        .await;
    }

    tx.commit().await?;

    // Fetch the created plan with full details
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

pub async fn add_client_planned_exercise(
    coach: CoachUser,
    State(state): State<AppState>,
    Path(client_id): Path<Uuid>,
    Json(payload): Json<AddExerciseToDayRequest>,
) -> Result<(StatusCode, Json<PlannedExerciseWithDetails>), AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    // 1. Get client's active weekly plan
    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1 AND status = 'active'
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not have an active weekly plan".to_string()))?;

    // 2. Find max order for this day
    let next_order = sqlx::query_scalar::<_, i32>(
        r#"
        SELECT COALESCE(MAX(exercise_order), 0) + 1
        FROM public.planned_exercises
        WHERE weekly_plan_id = $1 AND day_index = $2
        "#,
    )
    .bind(plan.id)
    .bind(payload.day_index)
    .fetch_one(&state.db)
    .await?;

    let superset_group = normalize_superset_group(payload.superset_group.as_deref());
    let rest_seconds = validate_rest_seconds(payload.rest_seconds)?;
    let (target_duration_minutes, target_distance_km, target_intensity) = validate_cardio_targets(
        payload.target_duration_minutes,
        payload.target_distance_km,
        payload.target_intensity.as_deref(),
    )?;

    // Check exercise_type so cardio doesn't get spurious strength defaults
    let exercise_type = sqlx::query_scalar::<_, String>(
        "SELECT exercise_type FROM public.exercises WHERE id = $1",
    )
    .bind(payload.exercise_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Exercise not found".to_string()))?;

    let (target_sets, target_reps, target_weight_kg) = if exercise_type == "cardio" {
        (payload.target_sets, payload.target_reps, payload.target_weight_kg)
    } else {
        (
            Some(payload.target_sets.unwrap_or(3)),
            Some(payload.target_reps.unwrap_or_else(|| "10".to_string())),
            Some(payload.target_weight_kg.unwrap_or(0.0)),
        )
    };

    // 3. Insert planned exercise
    let planned_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO public.planned_exercises (
            weekly_plan_id, exercise_id, day_label, day_index, exercise_order,
            target_sets, target_reps, target_weight_kg,
            target_duration_minutes, target_distance_km, target_intensity,
            coaching_notes, status, created_by, updated_by, superset_group, rest_seconds
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13, $13, $14, $15)
        RETURNING id
        "#,
    )
    .bind(plan.id)
    .bind(payload.exercise_id)
    .bind(&payload.day_label)
    .bind(payload.day_index)
    .bind(next_order)
    .bind(target_sets)
    .bind(target_reps)
    .bind(target_weight_kg)
    .bind(target_duration_minutes)
    .bind(target_distance_km)
    .bind(&target_intensity)
    .bind(payload.coaching_notes)
    .bind(&coach_email)
    .bind(&superset_group)
    .bind(rest_seconds)
    .fetch_one(&state.db)
    .await?;

    // 4. Fetch full planned exercise details
    let planned_ex = sqlx::query_as::<_, PlannedExerciseWithDetails>(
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
    .bind(planned_id)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(planned_ex)))
}

pub async fn update_client_planned_exercise(
    coach: CoachUser,
    State(state): State<AppState>,
    Path((_client_id, planned_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdatePlannedExerciseTargets>,
) -> Result<Json<PlannedExerciseWithDetails>, AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    let update_superset = payload.superset_group.is_some();
    let superset_val = match &payload.superset_group {
        Some(inner) => normalize_superset_group(inner.as_deref()),
        None => None,
    };
    let update_rest = payload.rest_seconds.is_some();
    let rest_val = match payload.rest_seconds {
        Some(inner) => validate_rest_seconds(inner)?,
        None => None,
    };
    let update_duration = payload.target_duration_minutes.is_some();
    let update_distance = payload.target_distance_km.is_some();
    let update_intensity = payload.target_intensity.is_some();
    let (duration_val, distance_val, intensity_val) = validate_cardio_targets(
        payload.target_duration_minutes.flatten(),
        payload.target_distance_km.flatten(),
        payload
            .target_intensity
            .as_ref()
            .and_then(|inner| inner.as_deref()),
    )?;

    let mut tx = state.db.begin().await?;
    let weekly_plan_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        UPDATE public.planned_exercises
        SET target_sets = COALESCE($2, target_sets),
            target_reps = COALESCE($3, target_reps),
            target_weight_kg = COALESCE($4, target_weight_kg),
            coaching_notes = COALESCE($5, coaching_notes),
            updated_by = $6,
            superset_group = CASE WHEN $7 THEN $8 ELSE superset_group END,
            rest_seconds = CASE WHEN $9 THEN $10 ELSE rest_seconds END,
            target_duration_minutes = CASE WHEN $11 THEN $12 ELSE target_duration_minutes END,
            target_distance_km = CASE WHEN $13 THEN $14 ELSE target_distance_km END,
            target_intensity = CASE WHEN $15 THEN $16 ELSE target_intensity END
        WHERE id = $1
        RETURNING weekly_plan_id
        "#,
    )
    .bind(planned_id)
    .bind(payload.target_sets)
    .bind(payload.target_reps)
    .bind(payload.target_weight_kg)
    .bind(payload.coaching_notes)
    .bind(&coach_email)
    .bind(update_superset)
    .bind(&superset_val)
    .bind(update_rest)
    .bind(rest_val)
    .bind(update_duration)
    .bind(duration_val)
    .bind(update_distance)
    .bind(distance_val)
    .bind(update_intensity)
    .bind(&intensity_val)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(plan_id) = weekly_plan_id else {
        return Err(AppError::NotFound("Planned exercise not found".to_string()));
    };

    if update_superset {
        dissolve_singleton_supersets(&mut tx, plan_id).await?;
    }
    tx.commit().await?;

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
    .bind(planned_id)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(exercise))
}

pub async fn delete_client_planned_exercise(
    _coach: CoachUser,
    State(state): State<AppState>,
    Path((_client_id, planned_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let mut tx = state.db.begin().await?;
    let weekly_plan_id = sqlx::query_scalar::<_, Uuid>(
        "DELETE FROM public.planned_exercises WHERE id = $1 RETURNING weekly_plan_id",
    )
    .bind(planned_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(plan_id) = weekly_plan_id else {
        return Err(AppError::NotFound("Planned exercise not found".to_string()));
    };

    dissolve_singleton_supersets(&mut tx, plan_id).await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn rollover_client_plan(
    coach: CoachUser,
    State(state): State<AppState>,
    Path(client_id): Path<Uuid>,
    Json(payload): Json<RolloverPlanRequest>,
) -> Result<(StatusCode, Json<WeeklyPlanWithExercises>), AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    // 1. Fetch client profile
    let client_profile = sqlx::query_as::<_, UserProfile>(
        "SELECT * FROM public.user_profiles WHERE user_id = $1",
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not exist".to_string()))?;

    // 2. Fetch client's latest plan to copy
    let latest_plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client_id)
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
    .bind(client_id)
    .bind(new_week_start)
    .execute(&mut *tx)
    .await?;

    // 3. Create or update the new weekly plan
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
    .bind(client_id)
    .bind(new_week_start)
    .bind(&latest_plan.split_type)
    .bind(&coach_email)
    .bind(latest_plan.saved_plan_id)
    .fetch_one(&mut *tx)
    .await?;

    // Delete existing exercises for that target week if overwriting
    sqlx::query("DELETE FROM public.planned_exercises WHERE weekly_plan_id = $1")
        .bind(plan.id)
        .execute(&mut *tx)
        .await?;

    // 4. Copy exercises from latest plan, preserving superset, rest, and cardio targets while resetting logs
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
    .bind(&coach_email)
    .bind(latest_plan.id)
    .execute(&mut *tx)
    .await?;

    // 5. Send notification to client
    if let Some(client_email) = &client_profile.email {
        let coach_name = sqlx::query_scalar::<_, Option<String>>(
            "SELECT display_name FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(coach.0.user_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten()
        .flatten()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| coach_email.split('@').next().unwrap_or(&coach_email).to_string());

        let _ = sqlx::query(
            r#"
            INSERT INTO public.notifications (
                recipient_email, sender_email, type, title, message, link_url, is_read, created_at
            )
            VALUES ($1, $2, 'plan_created', $3, $4, '/dashboard', false, now())
            "#,
        )
        .bind(client_email.trim().to_lowercase())
        .bind(coach_email.trim().to_lowercase())
        .bind(format!("New Plan for Week of {}", new_week_start))
        .bind(format!("Coach {} has prepared your training plan for the upcoming week.", coach_name))
        .execute(&mut *tx)
        .await;
    }

    tx.commit().await?;

    // 6. Fetch full updated plan with exercises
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

pub async fn update_client_plan_day(
    coach: CoachUser,
    State(state): State<AppState>,
    Path((client_id, day_index)): Path<(Uuid, i32)>,
    Json(payload): Json<UpdateDayLabelRequest>,
) -> Result<Json<Value>, AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());
    let trimmed = payload.day_label.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest("Day label cannot be empty".to_string()));
    }

    // 1. Get client's active weekly plan
    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1 AND status = 'active'
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not have an active weekly plan".to_string()))?;

    // 2. Update day_label in planned_exercises
    sqlx::query(
        r#"
        UPDATE public.planned_exercises
        SET day_label = $1,
            updated_by = $2
        WHERE weekly_plan_id = $3 AND day_index = $4
        "#,
    )
    .bind(trimmed)
    .bind(&coach_email)
    .bind(plan.id)
    .bind(day_index)
    .execute(&state.db)
    .await?;

    // 3. Update updated_by on the plan
    let _ = sqlx::query("UPDATE public.weekly_plans SET updated_by = $1 WHERE id = $2")
        .bind(&coach_email)
        .bind(plan.id)
        .execute(&state.db)
        .await;

    Ok(Json(serde_json::json!({
        "success": true,
        "day_label": trimmed
    })))
}

pub async fn reorder_client_plan_exercises(
    coach: CoachUser,
    State(state): State<AppState>,
    Path(client_id): Path<Uuid>,
    Json(payload): Json<ReorderExercisesRequest>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    // 1. Get client's active weekly plan
    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1 AND status = 'active'
        ORDER BY week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not have an active weekly plan".to_string()))?;

    // 2. Begin transaction to update items (order, optional day, optional superset_group & rest_seconds)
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
                    updated_by = $4,
                    superset_group = CASE WHEN $7 THEN $8 ELSE superset_group END,
                    rest_seconds = CASE WHEN $9 THEN $10 ELSE rest_seconds END
                WHERE id = $5 AND weekly_plan_id = $6
                "#,
            )
            .bind(day_idx)
            .bind(day_lbl)
            .bind(item.exercise_order)
            .bind(&coach_email)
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
                    updated_by = $2,
                    superset_group = CASE WHEN $5 THEN $6 ELSE superset_group END,
                    rest_seconds = CASE WHEN $7 THEN $8 ELSE rest_seconds END
                WHERE id = $3 AND weekly_plan_id = $4
                "#,
            )
            .bind(item.exercise_order)
            .bind(&coach_email)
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

    // 3. Update updated_by on the plan
    let _ = sqlx::query("UPDATE public.weekly_plans SET updated_by = $1 WHERE id = $2")
        .bind(&coach_email)
        .bind(plan.id)
        .execute(&mut *tx)
        .await;

    tx.commit().await?;

    // 4. Return full updated plan with exercises ordered by day_index ASC, exercise_order ASC
    let exercises = fetch_plan_exercises(&state.db, plan.id).await?;

    Ok(Json(WeeklyPlanWithExercises { plan, exercises }))
}

pub async fn get_coach_client(
    _coach: CoachUser,
    State(state): State<AppState>,
    Path(client_id): Path<Uuid>,
) -> Result<Json<ClientLookupResponse>, AppError> {
    let client = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE user_id = $1
        LIMIT 1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not exist".to_string()))?;

    let plan = sqlx::query_as::<_, WeeklyPlan>(
        r#"
        SELECT id, user_id, week_start, split_type, llm_prompt_used, llm_raw_response, status, created_by, updated_by, saved_plan_id, created_at
        FROM public.weekly_plans
        WHERE user_id = $1
        ORDER BY (status = 'active') DESC, week_start DESC
        LIMIT 1
        "#,
    )
    .bind(client.user_id)
    .fetch_optional(&state.db)
    .await?;

    let active_plan = if let Some(p) = plan {
        let exercises = fetch_plan_exercises(&state.db, p.id).await?;
        Some(WeeklyPlanWithExercises { plan: p, exercises })
    } else {
        None
    };

    Ok(Json(ClientLookupResponse {
        client_id: client.user_id,
        email: client.email,
        display_name: client.display_name,
        fitness_level: client.fitness_level,
        goal: client.goal,
        split_type: client.split_type,
        training_days_per_week: client.training_days_per_week,
        height_cm: client.height_cm,
        weight_kg: client.weight_kg,
        age: client.age,
        biological_sex: client.biological_sex,
        coach_by: client.coach_by,
        active_plan,
    }))
}

pub async fn update_client_plan(
    coach: CoachUser,
    State(state): State<AppState>,
    Path((client_id, plan_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdatePlanRequest>,
) -> Result<Json<WeeklyPlanWithExercises>, AppError> {
    let coach_email = coach.0.email.clone().unwrap_or_else(|| "coach".to_string());

    let client_profile = sqlx::query_as::<_, UserProfile>(
        "SELECT * FROM public.user_profiles WHERE user_id = $1",
    )
    .bind(client_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Client does not exist".to_string()))?;

    let mut tx = state.db.begin().await?;
    let plan = sync_plan_in_place(
        &mut tx,
        plan_id,
        client_id,
        Some(coach_email.as_str()),
        &payload,
    )
    .await?;

    if let Some(client_email) = &client_profile.email {
        let coach_name = sqlx::query_scalar::<_, Option<String>>(
            "SELECT display_name FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(coach.0.user_id)
        .fetch_optional(&mut *tx)
        .await
        .ok()
        .flatten()
        .flatten()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| coach_email.split('@').next().unwrap_or(&coach_email).to_string());

        let _ = sqlx::query(
            r#"
            INSERT INTO public.notifications (
                recipient_email, sender_email, type, title, message, link_url, is_read, created_at
            )
            VALUES ($1, $2, 'plan_updated', $3, $4, '/dashboard', false, now())
            "#,
        )
        .bind(client_email.trim().to_lowercase())
        .bind(coach_email.trim().to_lowercase())
        .bind(format!("Plan Updated by Coach {}", coach_name))
        .bind(format!(
            "Coach {} updated your training plan for the week of {}.",
            coach_name, plan.week_start
        ))
        .execute(&mut *tx)
        .await;
    }

    tx.commit().await?;

    let exercises = fetch_plan_exercises(&state.db, plan.id).await?;
    Ok(Json(WeeklyPlanWithExercises { plan, exercises }))
}
