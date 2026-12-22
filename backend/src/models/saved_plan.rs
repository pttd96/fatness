use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

pub const CLIENT_SAVED_PLAN_LIMIT: i64 = 5;
pub const COACH_SAVED_PLAN_LIMIT: i64 = 20;
pub const MAX_SAVED_PLAN_NAME_LEN: usize = 120;
pub const MAX_SAVED_PLAN_DESCRIPTION_LEN: usize = 500;
pub const MAX_SAVED_PLAN_EXERCISES: usize = 150;

pub fn saved_plan_limit_for_role(role: &str) -> i64 {
    if role.eq_ignore_ascii_case("COACH") {
        COACH_SAVED_PLAN_LIMIT
    } else {
        CLIENT_SAVED_PLAN_LIMIT
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SavedPlan {
    pub id: Uuid,
    pub user_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub split_type: String,
    pub visibility: String,
    pub share_slug: Option<String>,
    pub forked_from_id: Option<Uuid>,
    pub created_by: Option<String>,
    pub created_by_name: Option<String>,
    pub metadata: serde_json::Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SavedPlanSummary {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub split_type: String,
    pub visibility: String,
    pub share_slug: Option<String>,
    pub forked_from_id: Option<Uuid>,
    pub created_by: Option<String>,
    pub created_by_name: Option<String>,
    pub day_count: i64,
    pub exercise_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareSavedPlanRequest {
    pub recipient_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareSavedPlanResponse {
    pub shared_plan_id: Uuid,
    pub recipient_email: String,
    pub recipient_name: Option<String>,
    pub plan_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedPlanListResponse {
    pub items: Vec<SavedPlanSummary>,
    pub count: i64,
    pub limit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SavedPlanExerciseWithDetails {
    pub id: Uuid,
    pub saved_plan_id: Uuid,
    pub exercise_id: Uuid,
    pub day_label: String,
    pub day_index: i32,
    pub exercise_order: i32,
    pub target_sets: Option<i32>,
    pub target_reps: Option<String>,
    pub target_weight_kg: Option<f32>,
    pub target_duration_minutes: Option<i32>,
    pub target_distance_km: Option<f32>,
    pub target_intensity: Option<String>,
    pub coaching_notes: Option<String>,
    pub superset_group: Option<String>,
    pub rest_seconds: Option<i32>,
    // Joined live from public.exercises
    pub exercise_name: String,
    pub exercise_type: String,
    pub muscle_group: Option<String>,
    pub youtube_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedPlanWithExercises {
    #[serde(flatten)]
    pub plan: SavedPlan,
    pub exercises: Vec<SavedPlanExerciseWithDetails>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavePlanExerciseInput {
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
    pub superset_group: Option<String>,
    #[serde(default)]
    pub rest_seconds: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavePlanRequest {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub split_type: String,
    #[serde(default)]
    pub exercises: Vec<SavePlanExerciseInput>,
    #[serde(default)]
    pub metadata: Option<serde_json::Value>,
}

#[cfg(test)]
mod tests {
    use super::{
        saved_plan_limit_for_role, SavePlanRequest, CLIENT_SAVED_PLAN_LIMIT, COACH_SAVED_PLAN_LIMIT,
    };

    #[test]
    fn resolves_saved_plan_limit_by_role() {
        assert_eq!(saved_plan_limit_for_role("COACH"), COACH_SAVED_PLAN_LIMIT);
        assert_eq!(saved_plan_limit_for_role("coach"), COACH_SAVED_PLAN_LIMIT);
        assert_eq!(saved_plan_limit_for_role("CLIENT"), CLIENT_SAVED_PLAN_LIMIT);
        assert_eq!(saved_plan_limit_for_role(""), CLIENT_SAVED_PLAN_LIMIT);
        assert_eq!(saved_plan_limit_for_role("UNKNOWN"), CLIENT_SAVED_PLAN_LIMIT);
    }

    #[test]
    fn deserializes_save_plan_request_with_strength_cardio_and_supersets() {
        let ex_id = "33333333-3333-3333-3333-333333333333";
        let raw = format!(
            r#"{{
                "name": "Hypertrophy PPL",
                "description": "6-day push/pull/legs template",
                "split_type": "push_pull_legs",
                "exercises": [
                    {{
                        "exercise_id": "{ex_id}",
                        "day_label": "Push Day",
                        "day_index": 1,
                        "exercise_order": 1,
                        "target_sets": 4,
                        "target_reps": "8-10",
                        "target_weight_kg": 75.5,
                        "superset_group": "SUPERSET_1",
                        "rest_seconds": 90,
                        "coaching_notes": "Control eccentric"
                    }},
                    {{
                        "exercise_id": "{ex_id}",
                        "day_label": "Push Day",
                        "day_index": 1,
                        "exercise_order": 2,
                        "target_duration_minutes": 20,
                        "target_distance_km": 2.5,
                        "target_intensity": "Zone 2"
                    }}
                ]
            }}"#
        );

        let parsed: SavePlanRequest = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.name, "Hypertrophy PPL");
        assert_eq!(parsed.description.as_deref(), Some("6-day push/pull/legs template"));
        assert_eq!(parsed.split_type, "push_pull_legs");
        assert_eq!(parsed.exercises.len(), 2);
        assert_eq!(parsed.exercises[0].superset_group.as_deref(), Some("SUPERSET_1"));
        assert_eq!(parsed.exercises[0].rest_seconds, Some(90));
        assert_eq!(parsed.exercises[1].target_duration_minutes, Some(20));
        assert_eq!(parsed.exercises[1].target_distance_km, Some(2.5));
        assert_eq!(parsed.exercises[1].target_intensity.as_deref(), Some("Zone 2"));
    }
}
