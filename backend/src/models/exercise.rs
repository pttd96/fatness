use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::models::plan::deserialize_double_option;

fn default_exercise_type() -> String {
    "strength".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Exercise {
    pub id: Uuid,
    pub name: String,
    pub exercise_type: String,
    pub muscle_group: Option<String>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub youtube_url: Option<String>,
    pub metadata: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExerciseFilter {
    pub muscle_group: Option<String>,
    pub exercise_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateExerciseRequest {
    pub name: String,
    #[serde(default = "default_exercise_type")]
    pub exercise_type: String,
    #[serde(default)]
    pub muscle_group: Option<String>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub youtube_url: Option<String>,
    #[serde(default)]
    pub metadata: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateExerciseRequest {
    pub name: Option<String>,
    pub exercise_type: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub muscle_group: Option<Option<String>>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub youtube_url: Option<String>,
    pub metadata: Option<serde_json::Value>,
}
