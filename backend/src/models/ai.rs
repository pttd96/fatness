use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AccessRole {
    NormalUser,
    VipUser,
    Admin,
}

impl AccessRole {
    pub fn from_db_str(raw: Option<&str>) -> Self {
        match raw.map(str::trim).map(str::to_ascii_uppercase).as_deref() {
            Some("ADMIN") => Self::Admin,
            Some("VIP_USER") => Self::VipUser,
            _ => Self::NormalUser,
        }
    }

    pub fn has_ai_access(self) -> bool {
        matches!(self, Self::VipUser | Self::Admin)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiStatusResponse {
    pub feature_enabled: bool,
    pub has_access: bool,
    pub access_role: AccessRole,
    pub ai_ready: bool,
    pub daily_used: i64,
    pub daily_limit: i64,
    pub remaining: i64,
    pub max_turns_per_conversation: i64,
    pub max_message_chars: usize,
    pub max_conversations: i64,
    pub conversation_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AiPlanDraftExercise {
    pub exercise_id: Uuid,
    pub exercise_name: String,
    pub exercise_type: String,
    pub muscle_group: Option<String>,
    pub youtube_url: Option<String>,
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AiPlanDraftDay {
    pub day_index: i32,
    pub day_label: String,
    pub exercises: Vec<AiPlanDraftExercise>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AiPlanDraft {
    pub name: String,
    pub description: Option<String>,
    pub split_type: String,
    pub days: Vec<AiPlanDraftDay>,
    #[serde(default)]
    pub validation_warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AiConversationRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub target_client_id: Option<Uuid>,
    pub title: String,
    pub latest_draft_plan: Option<serde_json::Value>,
    pub saved_plan_id: Option<Uuid>,
    pub model_used: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AiConversationSummary {
    pub id: Uuid,
    pub target_client_id: Option<Uuid>,
    pub target_client_name: Option<String>,
    pub target_client_email: Option<String>,
    pub title: String,
    pub has_draft: bool,
    pub saved_plan_id: Option<Uuid>,
    pub user_turn_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AiMessageRow {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub role: String,
    pub content: String,
    pub draft_plan: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConversationWithMessages {
    pub id: Uuid,
    pub target_client_id: Option<Uuid>,
    pub target_client_name: Option<String>,
    pub target_client_email: Option<String>,
    pub title: String,
    pub latest_draft_plan: Option<AiPlanDraft>,
    pub saved_plan_id: Option<Uuid>,
    pub model_used: Option<String>,
    pub user_turn_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub messages: Vec<AiMessageRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAiConversationRequest {
    #[serde(default)]
    pub target_client_id: Option<Uuid>,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SendAiMessageRequest {
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveAiDraftRequest {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiGeneratePlanResponse {
    pub draft: AiPlanDraft,
    pub message: AiMessageRow,
    pub daily_used: i64,
    pub daily_limit: i64,
    pub remaining: i64,
    pub user_turn_count: i64,
}

#[cfg(test)]
mod tests {
    use super::AccessRole;

    #[test]
    fn access_role_defaults_to_normal_user() {
        assert_eq!(AccessRole::from_db_str(None), AccessRole::NormalUser);
        assert_eq!(AccessRole::from_db_str(Some("")), AccessRole::NormalUser);
        assert_eq!(AccessRole::from_db_str(Some("NORMAL_USER")), AccessRole::NormalUser);
        assert_eq!(AccessRole::from_db_str(Some("unknown")), AccessRole::NormalUser);
        assert!(!AccessRole::NormalUser.has_ai_access());
    }

    #[test]
    fn access_role_grants_vip_and_admin() {
        assert_eq!(AccessRole::from_db_str(Some("vip_user")), AccessRole::VipUser);
        assert_eq!(AccessRole::from_db_str(Some("ADMIN")), AccessRole::Admin);
        assert!(AccessRole::VipUser.has_ai_access());
        assert!(AccessRole::Admin.has_ai_access());
    }
}
