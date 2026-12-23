use std::{
    collections::HashSet,
    convert::Infallible,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    extract::{Path, State},
    http::{HeaderName, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Json,
};
use serde_json::json;
use tokio::sync::mpsc;
use tokio_stream::{wrappers::ReceiverStream, StreamExt};
use uuid::Uuid;

use crate::{
    config::AiConfig,
    errors::AppError,
    handlers::saved_plans::{
        enforce_saved_plan_quota_in_tx, fetch_saved_plan_by_id, fetch_saved_plan_exercises,
        insert_saved_plan_exercises, validate_save_plan_payload, AI_COACH_CREATED_BY,
    },
    middleware::auth::{fetch_user_access_role, AiAccessUser, AuthUser},
    models::{
        ai::{
            AccessRole, AiConversationRow, AiConversationSummary, AiConversationWithMessages,
            AiGeneratePlanResponse, AiMessageRow, AiPlanDraft, AiStatusResponse,
            CreateAiConversationRequest, SaveAiDraftRequest, SendAiMessageRequest,
        },
        exercise::Exercise,
        profile::UserProfile,
        saved_plan::{SavePlanExerciseInput, SavePlanRequest, SavedPlanWithExercises},
    },
    services::{
        ai_prompt::{
            build_llm_messages, build_structured_plan_messages, is_plan_generation_confirmation,
        },
        exercise_matcher::validate_and_enrich_draft,
        plan_generator::{
            generate_structured_plan_json, stream_chat_completion, StreamEventOut,
        },
    },
    AppState,
};

pub type ActiveAiStreams = Arc<Mutex<HashSet<Uuid>>>;

pub fn new_active_ai_streams() -> ActiveAiStreams {
    Arc::new(Mutex::new(HashSet::new()))
}

struct ActiveStreamGuard {
    streams: ActiveAiStreams,
    user_id: Uuid,
}

impl ActiveStreamGuard {
    fn try_acquire(streams: ActiveAiStreams, user_id: Uuid) -> Result<Self, AppError> {
        let mut set = streams.lock().map_err(|_| {
            AppError::InternalError("Failed to acquire AI concurrency guard".to_string())
        })?;
        if !set.insert(user_id) {
            return Err(AppError::TooManyRequests(
                "You already have an active AI response in progress. Please wait for it to finish."
                    .to_string(),
            ));
        }
        drop(set);
        Ok(Self { streams, user_id })
    }
}

impl Drop for ActiveStreamGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.streams.lock() {
            set.remove(&self.user_id);
        }
    }
}

fn daily_limit_for_access_role(ai_config: &AiConfig, role: AccessRole) -> i64 {
    match role {
        AccessRole::Admin => ai_config.daily_limit_admin,
        AccessRole::VipUser => ai_config.daily_limit_vip,
        AccessRole::NormalUser => 0,
    }
}

async fn count_user_daily_messages(db: &sqlx::PgPool, user_id: Uuid) -> Result<i64, AppError> {
    let count = sqlx::query_scalar::<_, i64>(
        r#"
        SELECT COUNT(*)::bigint
        FROM public.ai_messages
        WHERE user_id = $1
          AND role = 'user'
          AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        "#,
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    Ok(count)
}

async fn count_global_daily_messages(db: &sqlx::PgPool) -> Result<i64, AppError> {
    let count = sqlx::query_scalar::<_, i64>(
        r#"
        SELECT COUNT(*)::bigint
        FROM public.ai_messages
        WHERE role = 'user'
          AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        "#,
    )
    .fetch_one(db)
    .await?;
    Ok(count)
}

async fn count_user_conversations(db: &sqlx::PgPool, user_id: Uuid) -> Result<i64, AppError> {
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM public.ai_conversations WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    Ok(count)
}

fn derive_title_from_text(raw: &str) -> String {
    let single_line = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = single_line.trim();
    if trimmed.is_empty() {
        return "AI Plan Chat".to_string();
    }
    let char_count = trimmed.chars().count();
    if char_count <= 60 {
        trimmed.to_string()
    } else {
        let prefix: String = trimmed.chars().take(57).collect();
        format!("{}...", prefix.trim_end())
    }
}

fn sse_event(name: &str, data: serde_json::Value) -> Result<Event, Infallible> {
    Ok(Event::default().event(name).data(data.to_string()))
}

/// `GET /ai/status` — Lightweight capability & quota endpoint for authenticated users.
/// Always returns 200 so the frontend can cleanly hide AI UI when disabled or unauthorized.
pub async fn get_ai_status(
    auth_user: AuthUser,
    State(state): State<AppState>,
) -> Result<Json<AiStatusResponse>, AppError> {
    let feature_enabled = state.ai_config.feature_ai_planner;
    let access_role = fetch_user_access_role(&state.db, auth_user.user_id).await?;
    let has_access = feature_enabled && access_role.has_ai_access();
    let ai_ready = has_access && state.ai_config.is_llm_configured();

    if !has_access {
        return Ok(Json(AiStatusResponse {
            feature_enabled,
            has_access: false,
            access_role,
            ai_ready: false,
            daily_used: 0,
            daily_limit: 0,
            remaining: 0,
            max_turns_per_conversation: state.ai_config.max_turns_per_conversation,
            max_message_chars: state.ai_config.max_message_chars,
            max_conversations: state.ai_config.max_conversations_per_user,
            conversation_count: 0,
        }));
    }

    let daily_limit = daily_limit_for_access_role(&state.ai_config, access_role);
    let daily_used = count_user_daily_messages(&state.db, auth_user.user_id).await?;
    let conversation_count = count_user_conversations(&state.db, auth_user.user_id).await?;
    let remaining = (daily_limit - daily_used).max(0);

    Ok(Json(AiStatusResponse {
        feature_enabled,
        has_access,
        access_role,
        ai_ready,
        daily_used,
        daily_limit,
        remaining,
        max_turns_per_conversation: state.ai_config.max_turns_per_conversation,
        max_message_chars: state.ai_config.max_message_chars,
        max_conversations: state.ai_config.max_conversations_per_user,
        conversation_count,
    }))
}

/// `GET /ai/conversations`
pub async fn list_conversations(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<AiConversationSummary>>, AppError> {
    let rows = sqlx::query_as::<_, AiConversationSummary>(
        r#"
        SELECT c.id,
               c.target_client_id,
               cp.display_name AS target_client_name,
               cp.email AS target_client_email,
               c.title,
               (c.latest_draft_plan IS NOT NULL) AS has_draft,
               c.saved_plan_id,
               COALESCE((
                   SELECT COUNT(*)::bigint
                   FROM public.ai_messages m
                   WHERE m.conversation_id = c.id AND m.role = 'user'
               ), 0) AS user_turn_count,
               c.created_at,
               c.updated_at
        FROM public.ai_conversations c
        LEFT JOIN public.user_profiles cp ON cp.user_id = c.target_client_id
        WHERE c.user_id = $1
        ORDER BY c.updated_at DESC, c.created_at DESC
        LIMIT 50
        "#,
    )
    .bind(ai_user.auth.user_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows))
}

/// `POST /ai/conversations`
pub async fn create_conversation(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Json(payload): Json<CreateAiConversationRequest>,
) -> Result<(StatusCode, Json<AiConversationWithMessages>), AppError> {
    let existing_count = count_user_conversations(&state.db, ai_user.auth.user_id).await?;
    if existing_count >= state.ai_config.max_conversations_per_user {
        return Err(AppError::BadRequest(format!(
            "Conversation limit reached ({}/{}). Please delete an older AI conversation first.",
            existing_count, state.ai_config.max_conversations_per_user
        )));
    }

    let mut target_client_name: Option<String> = None;
    let mut target_client_email: Option<String> = None;

    if let Some(client_id) = payload.target_client_id {
        let caller_role = sqlx::query_scalar::<_, String>(
            "SELECT role FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(ai_user.auth.user_id)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or_else(|| "CLIENT".to_string());

        if !caller_role.eq_ignore_ascii_case("COACH") {
            return Err(AppError::Forbidden(
                "Only coaches can start an AI planning session for a client".to_string(),
            ));
        }

        let client = sqlx::query_as::<_, UserProfile>(
            r#"
            SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
                   training_days_per_week, height_cm, weight_kg, age, biological_sex,
                   coach_by, preferences, created_at, updated_at
            FROM public.user_profiles
            WHERE user_id = $1
            "#,
        )
        .bind(client_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Target client profile not found".to_string()))?;

        target_client_name = client.display_name;
        target_client_email = client.email;
    }

    let title = payload
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.chars().count() <= 120 {
                s.to_string()
            } else {
                s.chars().take(120).collect()
            }
        })
        .unwrap_or_else(|| {
            if let Some(ref client_name) = target_client_name {
                format!("AI Plan for {}", client_name)
            } else if let Some(ref email) = target_client_email {
                format!("AI Plan for {}", email)
            } else {
                "New AI Plan Chat".to_string()
            }
        });

    let row = sqlx::query_as::<_, AiConversationRow>(
        r#"
        INSERT INTO public.ai_conversations (
            user_id, target_client_id, title, model_used, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, now(), now())
        RETURNING id, user_id, target_client_id, title, latest_draft_plan, saved_plan_id,
                  model_used, created_at, updated_at
        "#,
    )
    .bind(ai_user.auth.user_id)
    .bind(payload.target_client_id)
    .bind(&title)
    .bind(&state.ai_config.llm_model)
    .fetch_one(&state.db)
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(AiConversationWithMessages {
            id: row.id,
            target_client_id: row.target_client_id,
            target_client_name,
            target_client_email,
            title: row.title,
            latest_draft_plan: None,
            saved_plan_id: row.saved_plan_id,
            model_used: row.model_used,
            user_turn_count: 0,
            created_at: row.created_at,
            updated_at: row.updated_at,
            messages: Vec::new(),
        }),
    ))
}

/// `GET /ai/conversations/{id}`
pub async fn get_conversation(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<AiConversationWithMessages>, AppError> {
    let row = sqlx::query_as::<_, AiConversationRow>(
        r#"
        SELECT id, user_id, target_client_id, title, latest_draft_plan, saved_plan_id,
               model_used, created_at, updated_at
        FROM public.ai_conversations
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(id)
    .bind(ai_user.auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("AI conversation {} not found", id)))?;

    let (target_client_name, target_client_email) = if let Some(cid) = row.target_client_id {
        let client_row = sqlx::query_as::<_, (Option<String>, Option<String>)>(
            "SELECT display_name, email FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(cid)
        .fetch_optional(&state.db)
        .await?;
        client_row.unwrap_or((None, None))
    } else {
        (None, None)
    };

    let messages = sqlx::query_as::<_, AiMessageRow>(
        r#"
        SELECT id, conversation_id, role, content, draft_plan, created_at
        FROM public.ai_messages
        WHERE conversation_id = $1 AND user_id = $2
        ORDER BY created_at ASC
        "#,
    )
    .bind(row.id)
    .bind(ai_user.auth.user_id)
    .fetch_all(&state.db)
    .await?;

    let user_turn_count = messages.iter().filter(|m| m.role == "user").count() as i64;
    let latest_draft_plan = row
        .latest_draft_plan
        .and_then(|v| serde_json::from_value::<AiPlanDraft>(v).ok());

    Ok(Json(AiConversationWithMessages {
        id: row.id,
        target_client_id: row.target_client_id,
        target_client_name,
        target_client_email,
        title: row.title,
        latest_draft_plan,
        saved_plan_id: row.saved_plan_id,
        model_used: row.model_used,
        user_turn_count,
        created_at: row.created_at,
        updated_at: row.updated_at,
        messages,
    }))
}

/// `DELETE /ai/conversations/{id}`
pub async fn delete_conversation(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let res = sqlx::query("DELETE FROM public.ai_conversations WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(ai_user.auth.user_id)
        .execute(&state.db)
        .await?;

    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!(
            "AI conversation {} not found",
            id
        )));
    }

    Ok(StatusCode::NO_CONTENT)
}

/// `POST /ai/conversations/{id}/messages` — Persists user message and returns an SSE stream.
pub async fn send_message(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<SendAiMessageRequest>,
) -> Result<Response, AppError> {
    if !state.ai_config.is_llm_configured() {
        return Err(AppError::ServiceUnavailable(
            "AI Plan Builder is enabled, but LLM_API_KEY is not configured on the server."
                .to_string(),
        ));
    }

    let content = payload.content.trim();
    if content.is_empty() {
        return Err(AppError::BadRequest("Message cannot be empty".to_string()));
    }
    if content.chars().count() > state.ai_config.max_message_chars {
        return Err(AppError::BadRequest(format!(
            "Message exceeds the maximum length of {} characters",
            state.ai_config.max_message_chars
        )));
    }

    // 1. Acquire per-user concurrency guard (prevents multi-tab stream racing)
    let stream_guard =
        ActiveStreamGuard::try_acquire(state.active_ai_streams.clone(), ai_user.auth.user_id)?;

    // 2. Verify conversation ownership
    let conv = sqlx::query_as::<_, AiConversationRow>(
        r#"
        SELECT id, user_id, target_client_id, title, latest_draft_plan, saved_plan_id,
               model_used, created_at, updated_at
        FROM public.ai_conversations
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("AI conversation {} not found", conversation_id)))?;

    // 3. Enforce per-conversation turn cap, per-user daily quota, and global daily circuit breaker
    let existing_turns = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM public.ai_messages WHERE conversation_id = $1 AND role = 'user'",
    )
    .bind(conversation_id)
    .fetch_one(&state.db)
    .await?;

    if existing_turns >= state.ai_config.max_turns_per_conversation {
        return Err(AppError::TooManyRequests(format!(
            "This conversation has reached the {} message limit. Save your plan or start a new chat.",
            state.ai_config.max_turns_per_conversation
        )));
    }

    let user_daily_limit = daily_limit_for_access_role(&state.ai_config, ai_user.access_role);
    let user_daily_used = count_user_daily_messages(&state.db, ai_user.auth.user_id).await?;
    if user_daily_used >= user_daily_limit {
        return Err(AppError::TooManyRequests(format!(
            "Daily AI message limit reached ({}/{}). Your quota resets at 00:00 UTC.",
            user_daily_used, user_daily_limit
        )));
    }

    let global_daily_used = count_global_daily_messages(&state.db).await?;
    if global_daily_used >= state.ai_config.global_daily_limit {
        tracing::warn!(
            global_daily_used,
            global_daily_limit = state.ai_config.global_daily_limit,
            "Global daily AI circuit breaker tripped"
        );
        return Err(AppError::TooManyRequests(
            "AI Plan Builder has reached today's global capacity limit. Please try again tomorrow."
                .to_string(),
        ));
    }

    // 4. Persist user message immediately so quota & history are authoritative
    let user_msg = sqlx::query_as::<_, AiMessageRow>(
        r#"
        INSERT INTO public.ai_messages (conversation_id, user_id, role, content, created_at)
        VALUES ($1, $2, 'user', $3, now())
        RETURNING id, conversation_id, role, content, draft_plan, created_at
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .bind(content)
    .fetch_one(&state.db)
    .await?;

    if conv.title == "New AI Plan Chat" && existing_turns == 0 {
        let derived = derive_title_from_text(content);
        let _ = sqlx::query(
            "UPDATE public.ai_conversations SET title = $1, updated_at = now() WHERE id = $2",
        )
        .bind(derived)
        .bind(conversation_id)
        .execute(&state.db)
        .await;
    } else {
        let _ = sqlx::query("UPDATE public.ai_conversations SET updated_at = now() WHERE id = $1")
            .bind(conversation_id)
            .execute(&state.db)
            .await;
    }

    // 5. Load authoritative context: target user_profile, exercises catalog, and DB message history
    let target_user_id = conv.target_client_id.unwrap_or(ai_user.auth.user_id);
    let target_profile = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE user_id = $1
        "#,
    )
    .bind(target_user_id)
    .fetch_optional(&state.db)
    .await?;

    let catalog = sqlx::query_as::<_, Exercise>(
        r#"
        SELECT id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        FROM public.exercises
        ORDER BY exercise_type ASC, muscle_group ASC NULLS LAST, name ASC
        "#,
    )
    .fetch_all(&state.db)
    .await?;

    let history = sqlx::query_as::<_, AiMessageRow>(
        r#"
        SELECT id, conversation_id, role, content, draft_plan, created_at
        FROM public.ai_messages
        WHERE conversation_id = $1 AND user_id = $2
        ORDER BY created_at ASC
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .fetch_all(&state.db)
    .await?;

    let existing_draft = conv
        .latest_draft_plan
        .as_ref()
        .and_then(|v| serde_json::from_value::<AiPlanDraft>(v.clone()).ok());

    let has_prior_assistant_reply = history.iter().any(|m| m.role == "assistant");
    let trigger_structured_step =
        has_prior_assistant_reply && is_plan_generation_confirmation(content);

    let llm_messages = if trigger_structured_step {
        build_structured_plan_messages(
            target_profile.as_ref(),
            conv.target_client_id.is_some(),
            &catalog,
            &history,
            existing_draft.as_ref(),
        )
    } else {
        build_llm_messages(
            target_profile.as_ref(),
            conv.target_client_id.is_some(),
            &catalog,
            &history,
            existing_draft.as_ref(),
        )
    };

    // 6. Spawn streaming task emitting SSE events
    let (sse_tx, sse_rx) = mpsc::channel::<Result<Event, Infallible>>(64);
    let db = state.db.clone();
    let llm_http_client = state.llm_http_client.clone();
    let ai_config = state.ai_config.clone();
    let user_id = ai_user.auth.user_id;
    let new_daily_used = user_daily_used + 1;
    let new_turn_count = existing_turns + 1;
    let is_for_client = conv.target_client_id.is_some();

    tokio::spawn(async move {
        // Hold concurrency guard until the full LLM turn + DB persistence finishes
        let _guard = stream_guard;

        if trigger_structured_step {
            let _ = sse_tx
                .send(sse_event("draft_generating", json!({ "status": "building_preview" })))
                .await;

            match generate_structured_plan_json(&llm_http_client, &ai_config, &llm_messages).await {
                Ok(outcome) => match validate_and_enrich_draft(&outcome.raw_json, &catalog) {
                    Ok(draft) => {
                        let assistant_text = format!(
                            "I've generated your structured weekly plan preview (\"{}\") on the right. Review the days and targets, ask for any tweaks, or click **Save to My Plans** when you're ready!",
                            draft.name
                        );
                        let draft_json_val = serde_json::to_value(&draft).ok();

                        let saved_assistant = sqlx::query_as::<_, AiMessageRow>(
                            r#"
                            INSERT INTO public.ai_messages (
                                conversation_id, user_id, role, content, draft_plan,
                                prompt_tokens, completion_tokens, created_at
                            )
                            VALUES ($1, $2, 'assistant', $3, $4, $5, $6, now())
                            RETURNING id, conversation_id, role, content, draft_plan, created_at
                            "#,
                        )
                        .bind(conversation_id)
                        .bind(user_id)
                        .bind(&assistant_text)
                        .bind(&draft_json_val)
                        .bind(outcome.usage.prompt_tokens)
                        .bind(outcome.usage.completion_tokens)
                        .fetch_one(&db)
                        .await;

                        let next_title = if !is_for_client {
                            Some(draft.name.clone())
                        } else {
                            None
                        };
                        let _ = sqlx::query(
                            r#"
                            UPDATE public.ai_conversations
                            SET latest_draft_plan = $1,
                                model_used = $2,
                                title = COALESCE($3, title),
                                updated_at = now()
                            WHERE id = $4
                            "#,
                        )
                        .bind(&draft_json_val)
                        .bind(&ai_config.llm_model)
                        .bind(next_title)
                        .bind(conversation_id)
                        .execute(&db)
                        .await;

                        let _ = sse_tx
                            .send(sse_event("token", json!({ "text": assistant_text })))
                            .await;
                        let _ = sse_tx
                            .send(sse_event("draft_plan", json!({ "draft": draft })))
                            .await;

                        let assistant_msg_id = saved_assistant.ok().map(|m| m.id);
                        let _ = sse_tx
                            .send(sse_event(
                                "done",
                                json!({
                                    "user_message_id": user_msg.id,
                                    "assistant_message_id": assistant_msg_id,
                                    "assistant_text": assistant_text,
                                    "daily_used": new_daily_used,
                                    "daily_limit": user_daily_limit,
                                    "remaining": (user_daily_limit - new_daily_used).max(0),
                                    "user_turn_count": new_turn_count,
                                    "plan_ready": false,
                                }),
                            ))
                            .await;
                    }
                    Err(err_msg) => {
                        let tail: String = outcome
                            .raw_json
                            .chars()
                            .rev()
                            .take(240)
                            .collect::<Vec<_>>()
                            .into_iter()
                            .rev()
                            .collect();
                        tracing::warn!(
                            conversation_id = %conversation_id,
                            error = %err_msg,
                            raw_json_len = outcome.raw_json.len(),
                            raw_json_tail = %tail,
                            "Structured plan JSON failed catalog validation"
                        );
                        let _ = sse_tx
                            .send(sse_event(
                                "error",
                                json!({
                                    "message": "The structured plan could not be validated against the exercise catalog. Please click Generate Plan Preview to retry or ask to adjust the exercises."
                                }),
                            ))
                            .await;
                    }
                },
                Err(err) => {
                    let message = match &err {
                        AppError::TooManyRequests(m)
                        | AppError::ServiceUnavailable(m)
                        | AppError::BadRequest(m) => m.clone(),
                        _ => "Something went wrong while generating the structured plan preview."
                            .to_string(),
                    };
                    let _ = sse_tx
                        .send(sse_event("error", json!({ "message": message })))
                        .await;
                }
            }
            return;
        }

        let (chunk_tx, mut chunk_rx) = mpsc::channel::<StreamEventOut>(64);
        let sse_tx_forward = sse_tx.clone();
        let forward_task = tokio::spawn(async move {
            while let Some(evt) = chunk_rx.recv().await {
                let outbound = match evt {
                    StreamEventOut::Token(text) => sse_event("token", json!({ "text": text })),
                    StreamEventOut::DraftStarted => {
                        sse_event("draft_generating", json!({ "status": "building_preview" }))
                    }
                    StreamEventOut::PlanReady => sse_event("plan_ready", json!({ "ready": true })),
                };
                if sse_tx_forward.send(outbound).await.is_err() {
                    break;
                }
            }
        });

        let llm_result =
            stream_chat_completion(&llm_http_client, &ai_config, &llm_messages, &chunk_tx).await;
        drop(chunk_tx);
        let _ = forward_task.await;

        match llm_result {
            Ok(outcome) => {
                let mut validated_draft: Option<AiPlanDraft> = None;
                let mut draft_warning: Option<String> = None;

                if let Some(ref raw_json) = outcome.split.raw_plan_json {
                    match validate_and_enrich_draft(raw_json, &catalog) {
                        Ok(draft) => {
                            validated_draft = Some(draft);
                        }
                        Err(err_msg) => {
                            let tail: String = raw_json
                                .chars()
                                .rev()
                                .take(240)
                                .collect::<Vec<_>>()
                                .into_iter()
                                .rev()
                                .collect();
                            tracing::warn!(
                                conversation_id = %conversation_id,
                                error = %err_msg,
                                raw_json_len = raw_json.len(),
                                raw_json_tail = %tail,
                                "LLM emitted unparseable or invalid plan_json"
                            );
                            draft_warning = Some(
                                "Click 'Generate Plan Preview' to compile the agreed plan into a validated preview."
                                    .to_string(),
                            );
                        }
                    }
                }

                let assistant_text = if outcome.split.assistant_text.is_empty() {
                    if validated_draft.is_some() {
                        "I've updated your weekly plan preview on the right. Let me know if you'd like any adjustments!".to_string()
                    } else {
                        "I'm ready to help build your weekly plan. What would you like to adjust?"
                            .to_string()
                    }
                } else {
                    outcome.split.assistant_text
                };

                let draft_json_val = validated_draft
                    .as_ref()
                    .and_then(|d| serde_json::to_value(d).ok());

                let saved_assistant = sqlx::query_as::<_, AiMessageRow>(
                    r#"
                    INSERT INTO public.ai_messages (
                        conversation_id, user_id, role, content, draft_plan,
                        prompt_tokens, completion_tokens, created_at
                    )
                    VALUES ($1, $2, 'assistant', $3, $4, $5, $6, now())
                    RETURNING id, conversation_id, role, content, draft_plan, created_at
                    "#,
                )
                .bind(conversation_id)
                .bind(user_id)
                .bind(&assistant_text)
                .bind(&draft_json_val)
                .bind(outcome.usage.prompt_tokens)
                .bind(outcome.usage.completion_tokens)
                .fetch_one(&db)
                .await;

                if let Some(ref draft) = validated_draft {
                    let next_title = if !is_for_client {
                        Some(draft.name.clone())
                    } else {
                        None
                    };
                    let _ = sqlx::query(
                        r#"
                        UPDATE public.ai_conversations
                        SET latest_draft_plan = $1,
                            model_used = $2,
                            title = COALESCE($3, title),
                            updated_at = now()
                        WHERE id = $4
                        "#,
                    )
                    .bind(&draft_json_val)
                    .bind(&ai_config.llm_model)
                    .bind(next_title)
                    .bind(conversation_id)
                    .execute(&db)
                    .await;

                    let _ = sse_tx
                        .send(sse_event("draft_plan", json!({ "draft": draft })))
                        .await;
                } else {
                    let _ = sqlx::query(
                        "UPDATE public.ai_conversations SET model_used = $1, updated_at = now() WHERE id = $2",
                    )
                    .bind(&ai_config.llm_model)
                    .bind(conversation_id)
                    .execute(&db)
                    .await;
                }

                if let Some(warn) = draft_warning {
                    let _ = sse_tx
                        .send(sse_event("warning", json!({ "message": warn })))
                        .await;
                }

                let assistant_msg_id = saved_assistant.ok().map(|m| m.id);
                let _ = sse_tx
                    .send(sse_event(
                        "done",
                        json!({
                            "user_message_id": user_msg.id,
                            "assistant_message_id": assistant_msg_id,
                            "assistant_text": assistant_text,
                            "daily_used": new_daily_used,
                            "daily_limit": user_daily_limit,
                            "remaining": (user_daily_limit - new_daily_used).max(0),
                            "user_turn_count": new_turn_count,
                            "plan_ready": outcome.split.plan_ready,
                        }),
                    ))
                    .await;
            }
            Err(err) => {
                let message = match &err {
                    AppError::TooManyRequests(m)
                    | AppError::ServiceUnavailable(m)
                    | AppError::BadRequest(m) => m.clone(),
                    _ => "Something went wrong while generating the AI response.".to_string(),
                };
                let _ = sse_tx
                    .send(sse_event("error", json!({ "message": message })))
                    .await;
            }
        }
    });

    let stream = ReceiverStream::new(sse_rx).map(|item| item);
    let sse = Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    );

    let mut response = sse.into_response();
    response.headers_mut().insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    Ok(response)
}

/// `POST /ai/conversations/{id}/generate-plan` — Step 2 dedicated JSON-only structured output
/// endpoint using `response_format: json_schema` and strict catalog validation.
pub async fn generate_conversation_plan(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
) -> Result<Json<AiGeneratePlanResponse>, AppError> {
    if !state.ai_config.is_llm_configured() {
        return Err(AppError::ServiceUnavailable(
            "AI Plan Builder is enabled, but LLM_API_KEY is not configured on the server."
                .to_string(),
        ));
    }

    let _stream_guard =
        ActiveStreamGuard::try_acquire(state.active_ai_streams.clone(), ai_user.auth.user_id)?;

    let conv = sqlx::query_as::<_, AiConversationRow>(
        r#"
        SELECT id, user_id, target_client_id, title, latest_draft_plan, saved_plan_id,
               model_used, created_at, updated_at
        FROM public.ai_conversations
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("AI conversation {} not found", conversation_id)))?;

    let history = sqlx::query_as::<_, AiMessageRow>(
        r#"
        SELECT id, conversation_id, role, content, draft_plan, created_at
        FROM public.ai_messages
        WHERE conversation_id = $1 AND user_id = $2
        ORDER BY created_at ASC
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .fetch_all(&state.db)
    .await?;

    if history.is_empty() {
        return Err(AppError::BadRequest(
            "Start discussing your goals in the chat first before generating a plan preview."
                .to_string(),
        ));
    }

    let existing_turns = history.iter().filter(|m| m.role == "user").count() as i64;
    if existing_turns >= state.ai_config.max_turns_per_conversation {
        return Err(AppError::TooManyRequests(format!(
            "This conversation has reached the {} message limit. Save your plan or start a new chat.",
            state.ai_config.max_turns_per_conversation
        )));
    }

    let user_daily_limit = daily_limit_for_access_role(&state.ai_config, ai_user.access_role);
    let user_daily_used = count_user_daily_messages(&state.db, ai_user.auth.user_id).await?;
    if user_daily_used >= user_daily_limit {
        return Err(AppError::TooManyRequests(format!(
            "Daily AI message limit reached ({}/{}). Your quota resets at 00:00 UTC.",
            user_daily_used, user_daily_limit
        )));
    }

    let global_daily_used = count_global_daily_messages(&state.db).await?;
    if global_daily_used >= state.ai_config.global_daily_limit {
        return Err(AppError::TooManyRequests(
            "AI Plan Builder has reached today's global capacity limit. Please try again tomorrow."
                .to_string(),
        ));
    }

    let target_user_id = conv.target_client_id.unwrap_or(ai_user.auth.user_id);
    let target_profile = sqlx::query_as::<_, UserProfile>(
        r#"
        SELECT id, user_id, email, role, display_name, fitness_level, goal, split_type,
               training_days_per_week, height_cm, weight_kg, age, biological_sex,
               coach_by, preferences, created_at, updated_at
        FROM public.user_profiles
        WHERE user_id = $1
        "#,
    )
    .bind(target_user_id)
    .fetch_optional(&state.db)
    .await?;

    let catalog = sqlx::query_as::<_, Exercise>(
        r#"
        SELECT id, name, exercise_type, muscle_group, description, notes, youtube_url, metadata, created_at
        FROM public.exercises
        ORDER BY exercise_type ASC, muscle_group ASC NULLS LAST, name ASC
        "#,
    )
    .fetch_all(&state.db)
    .await?;

    let existing_draft = conv
        .latest_draft_plan
        .as_ref()
        .and_then(|v| serde_json::from_value::<AiPlanDraft>(v.clone()).ok());

    let llm_messages = build_structured_plan_messages(
        target_profile.as_ref(),
        conv.target_client_id.is_some(),
        &catalog,
        &history,
        existing_draft.as_ref(),
    );

    // Record user confirmation turn for quota accounting
    sqlx::query(
        r#"
        INSERT INTO public.ai_messages (conversation_id, user_id, role, content, created_at)
        VALUES ($1, $2, 'user', 'Generate structured weekly plan preview.', now())
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .execute(&state.db)
    .await?;

    let outcome =
        generate_structured_plan_json(&state.llm_http_client, &state.ai_config, &llm_messages)
            .await?;

    let draft = validate_and_enrich_draft(&outcome.raw_json, &catalog).map_err(|err_msg| {
        let tail: String = outcome
            .raw_json
            .chars()
            .rev()
            .take(240)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        tracing::warn!(
            conversation_id = %conversation_id,
            error = %err_msg,
            raw_json_len = outcome.raw_json.len(),
            raw_json_tail = %tail,
            "Structured plan endpoint output failed validation"
        );
        AppError::BadRequest(
            "The AI's structured plan could not be validated against the exercise catalog. Please try again or ask to adjust the exercises."
                .to_string(),
        )
    })?;

    let assistant_text = format!(
        "I've generated your structured weekly plan preview (\"{}\") on the right. Review the days and targets, ask for any tweaks, or click Save to My Plans when you're ready!",
        draft.name
    );
    let draft_json_val = serde_json::to_value(&draft).ok();

    let message = sqlx::query_as::<_, AiMessageRow>(
        r#"
        INSERT INTO public.ai_messages (
            conversation_id, user_id, role, content, draft_plan,
            prompt_tokens, completion_tokens, created_at
        )
        VALUES ($1, $2, 'assistant', $3, $4, $5, $6, now())
        RETURNING id, conversation_id, role, content, draft_plan, created_at
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .bind(&assistant_text)
    .bind(&draft_json_val)
    .bind(outcome.usage.prompt_tokens)
    .bind(outcome.usage.completion_tokens)
    .fetch_one(&state.db)
    .await?;

    let next_title = if conv.target_client_id.is_none() {
        Some(draft.name.clone())
    } else {
        None
    };

    sqlx::query(
        r#"
        UPDATE public.ai_conversations
        SET latest_draft_plan = $1,
            model_used = $2,
            title = COALESCE($3, title),
            updated_at = now()
        WHERE id = $4
        "#,
    )
    .bind(&draft_json_val)
    .bind(&state.ai_config.llm_model)
    .bind(next_title)
    .bind(conversation_id)
    .execute(&state.db)
    .await?;

    let new_daily_used = user_daily_used + 1;
    let new_turn_count = existing_turns + 1;

    Ok(Json(AiGeneratePlanResponse {
        draft,
        message,
        daily_used: new_daily_used,
        daily_limit: user_daily_limit,
        remaining: (user_daily_limit - new_daily_used).max(0),
        user_turn_count: new_turn_count,
    }))
}

/// `POST /ai/conversations/{id}/save` — Explicitly saves the conversation's latest validated draft
/// into the caller's `saved_plans` labeled `From AI Coach`.
pub async fn save_conversation_draft(
    ai_user: AiAccessUser,
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
    Json(payload): Json<SaveAiDraftRequest>,
) -> Result<(StatusCode, Json<SavedPlanWithExercises>), AppError> {
    let conv = sqlx::query_as::<_, AiConversationRow>(
        r#"
        SELECT id, user_id, target_client_id, title, latest_draft_plan, saved_plan_id,
               model_used, created_at, updated_at
        FROM public.ai_conversations
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(conversation_id)
    .bind(ai_user.auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("AI conversation {} not found", conversation_id)))?;

    let draft_val = conv.latest_draft_plan.ok_or_else(|| {
        AppError::BadRequest(
            "No weekly plan draft has been generated in this conversation yet.".to_string(),
        )
    })?;

    let draft: AiPlanDraft = serde_json::from_value(draft_val).map_err(|e| {
        tracing::error!("Stored AI draft failed to deserialize: {:?}", e);
        AppError::InternalError("Stored AI plan draft is invalid".to_string())
    })?;

    let name = payload
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| draft.name.clone());

    let description = payload
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| draft.description.clone());

    let mut exercises: Vec<SavePlanExerciseInput> = Vec::new();
    for day in &draft.days {
        for (idx, ex) in day.exercises.iter().enumerate() {
            let is_cardio = ex.exercise_type.eq_ignore_ascii_case("cardio");
            exercises.push(SavePlanExerciseInput {
                exercise_id: json!(ex.exercise_id.to_string()),
                day_label: day.day_label.clone(),
                day_index: day.day_index,
                exercise_order: (idx + 1) as i32,
                target_sets: if is_cardio { None } else { ex.target_sets },
                target_reps: if is_cardio { None } else { ex.target_reps.clone() },
                target_weight_kg: if is_cardio { None } else { ex.target_weight_kg },
                target_duration_minutes: if is_cardio {
                    ex.target_duration_minutes
                } else {
                    None
                },
                target_distance_km: if is_cardio { ex.target_distance_km } else { None },
                target_intensity: if is_cardio {
                    ex.target_intensity.clone()
                } else {
                    None
                },
                coaching_notes: ex.coaching_notes.clone(),
                superset_group: ex.superset_group.clone(),
                rest_seconds: ex.rest_seconds,
            });
        }
    }

    let save_req = SavePlanRequest {
        name,
        description,
        split_type: draft.split_type.clone(),
        exercises,
        metadata: Some(json!({
            "source": "ai_coach",
            "conversation_id": conv.id,
            "model": conv.model_used.unwrap_or_else(|| state.ai_config.llm_model.clone()),
            "target_client_id": conv.target_client_id,
        })),
    };

    let (clean_name, clean_desc, clean_split) = validate_save_plan_payload(&save_req)?;
    let metadata = save_req.metadata.unwrap_or_else(|| json!({}));

    let mut tx = state.db.begin().await?;
    enforce_saved_plan_quota_in_tx(&mut tx, ai_user.auth.user_id, None).await?;

    let new_saved_id = sqlx::query_scalar::<_, Uuid>(
        r#"
        INSERT INTO public.saved_plans (
            user_id, name, description, split_type, visibility, created_by, metadata, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, 'private', $5, $6, now(), now())
        RETURNING id
        "#,
    )
    .bind(ai_user.auth.user_id)
    .bind(&clean_name)
    .bind(&clean_desc)
    .bind(&clean_split)
    .bind(AI_COACH_CREATED_BY)
    .bind(&metadata)
    .fetch_one(&mut *tx)
    .await?;

    insert_saved_plan_exercises(&mut tx, new_saved_id, &save_req.exercises).await?;

    sqlx::query(
        "UPDATE public.ai_conversations SET saved_plan_id = $1, updated_at = now() WHERE id = $2",
    )
    .bind(new_saved_id)
    .bind(conv.id)
    .execute(&mut *tx)
    .await?;

    let plan = fetch_saved_plan_by_id(&mut *tx, new_saved_id, ai_user.auth.user_id)
        .await?
        .ok_or_else(|| AppError::InternalError("Failed to fetch created saved plan".to_string()))?;
    let saved_exercises = fetch_saved_plan_exercises(&mut *tx, plan.id).await?;

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(SavedPlanWithExercises {
            plan,
            exercises: saved_exercises,
        }),
    ))
}
