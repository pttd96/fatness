use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::models::plan::deserialize_double_option;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct UserProfile {
    pub id: Uuid,
    pub user_id: Uuid,
    pub email: Option<String>,
    pub role: String,
    pub display_name: Option<String>,
    pub fitness_level: Option<String>,
    pub goal: Option<String>,
    pub split_type: Option<String>,
    pub training_days_per_week: Option<i32>,
    pub height_cm: Option<f32>,
    pub weight_kg: Option<f32>,
    pub age: Option<i32>,
    pub biological_sex: Option<String>,
    pub coach_by: Option<String>,
    pub preferences: serde_json::Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateProfileRequest {
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub fitness_level: Option<String>,
    pub goal: Option<String>,
    pub split_type: Option<String>,
    pub training_days_per_week: Option<i32>,
    pub height_cm: Option<f32>,
    pub weight_kg: Option<f32>,
    pub age: Option<i32>,
    pub biological_sex: Option<String>,
    pub coach_by: Option<String>,
    pub preferences: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateProfileRequest {
    pub display_name: Option<String>,
    pub fitness_level: Option<String>,
    pub goal: Option<String>,
    pub split_type: Option<String>,
    pub training_days_per_week: Option<i32>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub height_cm: Option<Option<f32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub weight_kg: Option<Option<f32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub age: Option<Option<i32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub biological_sex: Option<Option<String>>,
    pub coach_by: Option<String>,
    pub preferences: Option<serde_json::Value>,
}
