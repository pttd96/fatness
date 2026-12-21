use axum::{extract::State, http::StatusCode, Json};
use serde_json::Value;

use crate::{
    errors::AppError,
    middleware::auth::AuthUser,
    models::profile::{CreateProfileRequest, UpdateProfileRequest, UserProfile},
    AppState,
};

pub fn validate_height_cm(height_cm: Option<f32>) -> Result<Option<f32>, AppError> {
    match height_cm {
        None => Ok(None),
        Some(h) if h.is_finite() && (50.0..=300.0).contains(&h) => Ok(Some(h)),
        Some(_) => Err(AppError::BadRequest(
            "Height must be between 50 and 300 cm".to_string(),
        )),
    }
}

pub fn validate_weight_kg(weight_kg: Option<f32>) -> Result<Option<f32>, AppError> {
    match weight_kg {
        None => Ok(None),
        Some(w) if w.is_finite() && (20.0..=500.0).contains(&w) => Ok(Some(w)),
        Some(_) => Err(AppError::BadRequest(
            "Weight must be between 20 and 500 kg".to_string(),
        )),
    }
}

pub fn validate_age(age: Option<i32>) -> Result<Option<i32>, AppError> {
    match age {
        None => Ok(None),
        Some(a) if (10..=120).contains(&a) => Ok(Some(a)),
        Some(_) => Err(AppError::BadRequest(
            "Age must be between 10 and 120 years".to_string(),
        )),
    }
}

pub fn validate_biological_sex(sex: Option<String>) -> Result<Option<String>, AppError> {
    match sex {
        None => Ok(None),
        Some(s) => {
            let normalized = s.trim().to_lowercase();
            if normalized.is_empty() {
                Ok(None)
            } else if normalized == "male" || normalized == "female" {
                Ok(Some(normalized))
            } else {
                Err(AppError::BadRequest(
                    "Biological sex must be 'male', 'female', or omitted".to_string(),
                ))
            }
        }
    }
}

pub async fn get_profile(
    auth_user: AuthUser,
    State(state): State<AppState>,
) -> Result<Json<UserProfile>, AppError> {
    let profile = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE user_id = $1
        "#,
    )
    .bind(auth_user.user_id)
    .fetch_optional(&state.db)
    .await?;

    if let Some(p) = profile {
        // If email was null in database profile but available from session token, backfill it
        if p.email.is_none() && auth_user.email.is_some() {
            let _ = sqlx::query("UPDATE public.user_profiles SET email = $1 WHERE id = $2")
                .bind(&auth_user.email)
                .bind(p.id)
                .execute(&state.db)
                .await;
            return Ok(Json(UserProfile {
                email: auth_user.email,
                ..p
            }));
        }
        return Ok(Json(p));
    }

    // Auto-create default profile with CLIENT role if user has no profile record yet
    let new_profile = sqlx::query_as::<_, UserProfile>(
        r#"
        INSERT INTO public.user_profiles (
            user_id, email, role, display_name, fitness_level, goal, split_type,
            training_days_per_week, coach_by, preferences, created_at, updated_at
        )
        VALUES (
            $1, $2, 'CLIENT', NULL, 'intermediate', 'hypertrophy', 'push_pull_legs',
            4, NULL, '{}', now(), now()
        )
        ON CONFLICT (user_id) DO UPDATE
        SET email = COALESCE(public.user_profiles.email, EXCLUDED.email)
        RETURNING id, user_id, email, role, display_name, fitness_level, goal, split_type,
                  training_days_per_week, height_cm, weight_kg, age, biological_sex,
                  coach_by, preferences, created_at, updated_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(&auth_user.email)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(new_profile))
}

pub async fn create_profile(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Json(payload): Json<CreateProfileRequest>,
) -> Result<(StatusCode, Json<UserProfile>), AppError> {
    let preferences = payload.preferences.unwrap_or_else(|| Value::Object(serde_json::Map::new()));
    let email = payload.email.or(auth_user.email);
    let height_cm = validate_height_cm(payload.height_cm)?;
    let weight_kg = validate_weight_kg(payload.weight_kg)?;
    let age = validate_age(payload.age)?;
    let biological_sex = validate_biological_sex(payload.biological_sex)?;
    let coach_by = payload.coach_by.and_then(|s| {
        let trimmed = s.trim().to_lowercase();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    });

    let profile = sqlx::query_as::<_, UserProfile>(
        r#"
        INSERT INTO public.user_profiles (
            user_id, email, role, display_name, fitness_level, goal, split_type,
            training_days_per_week, height_cm, weight_kg, age, biological_sex,
            coach_by, preferences, created_at, updated_at
        )
        VALUES ($1, $2, 'CLIENT', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), now())
        ON CONFLICT (user_id) DO UPDATE
        SET display_name = COALESCE(EXCLUDED.display_name, public.user_profiles.display_name),
            fitness_level = COALESCE(EXCLUDED.fitness_level, public.user_profiles.fitness_level),
            goal = COALESCE(EXCLUDED.goal, public.user_profiles.goal),
            split_type = COALESCE(EXCLUDED.split_type, public.user_profiles.split_type),
            training_days_per_week = COALESCE(EXCLUDED.training_days_per_week, public.user_profiles.training_days_per_week),
            height_cm = COALESCE(EXCLUDED.height_cm, public.user_profiles.height_cm),
            weight_kg = COALESCE(EXCLUDED.weight_kg, public.user_profiles.weight_kg),
            age = COALESCE(EXCLUDED.age, public.user_profiles.age),
            biological_sex = COALESCE(EXCLUDED.biological_sex, public.user_profiles.biological_sex),
            coach_by = COALESCE(EXCLUDED.coach_by, public.user_profiles.coach_by),
            preferences = COALESCE(EXCLUDED.preferences, public.user_profiles.preferences),
            email = COALESCE(public.user_profiles.email, EXCLUDED.email),
            updated_at = now()
        RETURNING id, user_id, email, role, display_name, fitness_level, goal, split_type,
                  training_days_per_week, height_cm, weight_kg, age, biological_sex,
                  coach_by, preferences, created_at, updated_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(email)
    .bind(payload.display_name)
    .bind(payload.fitness_level)
    .bind(payload.goal)
    .bind(payload.split_type)
    .bind(payload.training_days_per_week)
    .bind(height_cm)
    .bind(weight_kg)
    .bind(age)
    .bind(biological_sex)
    .bind(coach_by)
    .bind(preferences)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(profile)))
}

pub async fn update_profile(
    auth_user: AuthUser,
    State(state): State<AppState>,
    Json(payload): Json<UpdateProfileRequest>,
) -> Result<Json<UserProfile>, AppError> {
    let (should_update_coach, coach_val) = match payload.coach_by {
        Some(s) if s.trim().is_empty() => (true, None),
        Some(s) => (true, Some(s.trim().to_lowercase())),
        None => (false, None),
    };

    let (should_update_height, height_val) = match payload.height_cm {
        Some(v) => (true, validate_height_cm(v)?),
        None => (false, None),
    };
    let (should_update_weight, weight_val) = match payload.weight_kg {
        Some(v) => (true, validate_weight_kg(v)?),
        None => (false, None),
    };
    let (should_update_age, age_val) = match payload.age {
        Some(v) => (true, validate_age(v)?),
        None => (false, None),
    };
    let (should_update_sex, sex_val) = match payload.biological_sex {
        Some(v) => (true, validate_biological_sex(v)?),
        None => (false, None),
    };

    let profile = sqlx::query_as::<_, UserProfile>(
        r#"
        UPDATE public.user_profiles
        SET display_name = COALESCE($2, display_name),
            fitness_level = COALESCE($3, fitness_level),
            goal = COALESCE($4, goal),
            split_type = COALESCE($5, split_type),
            training_days_per_week = COALESCE($6, training_days_per_week),
            preferences = COALESCE($7, preferences),
            coach_by = CASE WHEN $8 THEN $9 ELSE coach_by END,
            height_cm = CASE WHEN $10 THEN $11 ELSE height_cm END,
            weight_kg = CASE WHEN $12 THEN $13 ELSE weight_kg END,
            age = CASE WHEN $14 THEN $15 ELSE age END,
            biological_sex = CASE WHEN $16 THEN $17 ELSE biological_sex END,
            updated_at = now()
        WHERE user_id = $1
        RETURNING id, user_id, email, role, display_name, fitness_level, goal, split_type,
                  training_days_per_week, height_cm, weight_kg, age, biological_sex,
                  coach_by, preferences, created_at, updated_at
        "#,
    )
    .bind(auth_user.user_id)
    .bind(payload.display_name)
    .bind(payload.fitness_level)
    .bind(payload.goal)
    .bind(payload.split_type)
    .bind(payload.training_days_per_week)
    .bind(payload.preferences)
    .bind(should_update_coach)
    .bind(coach_val)
    .bind(should_update_height)
    .bind(height_val)
    .bind(should_update_weight)
    .bind(weight_val)
    .bind(should_update_age)
    .bind(age_val)
    .bind(should_update_sex)
    .bind(sex_val)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("User profile not found".to_string()))?;

    Ok(Json(profile))
}

#[cfg(test)]
mod tests {
    use super::{
        validate_age, validate_biological_sex, validate_height_cm, validate_weight_kg,
    };

    #[test]
    fn validates_body_metric_bounds() {
        assert_eq!(validate_height_cm(None).unwrap(), None);
        assert_eq!(validate_height_cm(Some(175.5)).unwrap(), Some(175.5));
        assert!(validate_height_cm(Some(49.9)).is_err());
        assert!(validate_height_cm(Some(301.0)).is_err());
        assert!(validate_height_cm(Some(f32::NAN)).is_err());

        assert_eq!(validate_weight_kg(None).unwrap(), None);
        assert_eq!(validate_weight_kg(Some(72.5)).unwrap(), Some(72.5));
        assert!(validate_weight_kg(Some(19.9)).is_err());
        assert!(validate_weight_kg(Some(500.1)).is_err());
        assert!(validate_weight_kg(Some(f32::INFINITY)).is_err());

        assert_eq!(validate_age(None).unwrap(), None);
        assert_eq!(validate_age(Some(30)).unwrap(), Some(30));
        assert!(validate_age(Some(9)).is_err());
        assert!(validate_age(Some(121)).is_err());

        assert_eq!(validate_biological_sex(None).unwrap(), None);
        assert_eq!(
            validate_biological_sex(Some("  ".to_string())).unwrap(),
            None
        );
        assert_eq!(
            validate_biological_sex(Some("Male".to_string())).unwrap(),
            Some("male".to_string())
        );
        assert_eq!(
            validate_biological_sex(Some("FEMALE ".to_string())).unwrap(),
            Some("female".to_string())
        );
        assert!(validate_biological_sex(Some("other".to_string())).is_err());
    }
}
