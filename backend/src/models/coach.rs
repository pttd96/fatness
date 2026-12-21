use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::models::plan::{deserialize_double_option, WeeklyPlanWithExercises};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClientLookupResponse {
    pub client_id: Uuid,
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
    pub active_plan: Option<WeeklyPlanWithExercises>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdatePlannedExerciseTargets {
    pub target_sets: Option<i32>,
    pub target_reps: Option<String>,
    pub target_weight_kg: Option<f64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub target_duration_minutes: Option<Option<i32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub target_distance_km: Option<Option<f32>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub target_intensity: Option<Option<String>>,
    pub coaching_notes: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub superset_group: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub rest_seconds: Option<Option<i32>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddExerciseToDayRequest {
    pub exercise_id: Uuid,
    pub day_index: i32,
    pub day_label: String,
    pub target_sets: Option<i32>,
    pub target_reps: Option<String>,
    pub target_weight_kg: Option<f64>,
    #[serde(default)]
    pub target_duration_minutes: Option<i32>,
    #[serde(default)]
    pub target_distance_km: Option<f32>,
    #[serde(default)]
    pub target_intensity: Option<String>,
    pub coaching_notes: Option<String>,
    #[serde(default)]
    pub superset_group: Option<String>,
    #[serde(default)]
    pub rest_seconds: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateDayLabelRequest {
    pub day_label: String,
}
