use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::models::planned_exercise::PlannedExerciseWithDetails;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct WeeklyPlan {
    pub id: Uuid,
    pub user_id: Uuid,
    pub week_start: NaiveDate,
    pub split_type: String,
    pub llm_prompt_used: Option<String>,
    pub llm_raw_response: Option<String>,
    pub status: String,
    pub created_by: Option<String>,
    pub updated_by: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WeeklyPlanWithExercises {
    #[serde(flatten)]
    pub plan: WeeklyPlan,
    pub exercises: Vec<PlannedExerciseWithDetails>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct PlanSummary {
    pub id: Uuid,
    pub week_start: NaiveDate,
    pub split_type: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PaginationParams {
    pub page: Option<u32>,
    pub per_page: Option<u32>,
}

pub fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatePlannedExerciseInput {
    pub exercise_id: serde_json::Value,
    pub day_label: String,
    pub day_index: i32,
    pub exercise_order: i32,
    #[serde(default)]
    pub target_sets: Option<i32>,
    #[serde(default)]
    pub target_reps: Option<String>,
    #[serde(default)]
    pub target_weight_kg: Option<f32>,
    #[serde(default)]
    pub target_duration_minutes: Option<i32>,
    #[serde(default)]
    pub target_distance_km: Option<f32>,
    #[serde(default)]
    pub target_intensity: Option<String>,
    #[serde(default)]
    pub coaching_notes: Option<String>,
    #[serde(default)]
    pub actual_log: Option<String>,
    #[serde(default)]
    pub superset_group: Option<String>,
    #[serde(default)]
    pub rest_seconds: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatePlanRequest {
    pub week_start: NaiveDate,
    pub split_type: String,
    #[serde(default)]
    pub exercises: Vec<CreatePlannedExerciseInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExerciseOrderItem {
    pub id: Uuid,
    pub exercise_order: i32,
    #[serde(default)]
    pub day_index: Option<i32>,
    #[serde(default)]
    pub day_label: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub superset_group: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub rest_seconds: Option<Option<i32>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReorderExercisesRequest {
    pub items: Vec<ExerciseOrderItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RolloverPlanRequest {
    pub new_week_start: Option<NaiveDate>,
}

#[cfg(test)]
mod tests {
    use super::ExerciseOrderItem;

    #[test]
    fn deserializes_double_option_fields_accurately() {
        let id = "11111111-1111-1111-1111-111111111111";

        let omitted: ExerciseOrderItem = serde_json::from_str(&format!(
            r#"{{"id":"{}","exercise_order":1}}"#,
            id
        ))
        .unwrap();
        assert_eq!(omitted.superset_group, None);
        assert_eq!(omitted.rest_seconds, None);

        let explicit_null: ExerciseOrderItem = serde_json::from_str(&format!(
            r#"{{"id":"{}","exercise_order":2,"superset_group":null,"rest_seconds":null}}"#,
            id
        ))
        .unwrap();
        assert_eq!(explicit_null.superset_group, Some(None));
        assert_eq!(explicit_null.rest_seconds, Some(None));

        let with_values: ExerciseOrderItem = serde_json::from_str(&format!(
            r#"{{"id":"{}","exercise_order":3,"superset_group":"SUPERSET_abc123","rest_seconds":45}}"#,
            id
        ))
        .unwrap();
        assert_eq!(
            with_values.superset_group,
            Some(Some("SUPERSET_abc123".to_string()))
        );
        assert_eq!(with_values.rest_seconds, Some(Some(45)));
    }
}
