//! OpenAI-compatible LLM client (defaulting to Google Gemini API):
//!   - Streaming conversational completion + `<ready_for_plan/>` & `<plan_json>` stream splitter
//!   - Dedicated structured-output JSON plan generation (`response_format: json_schema` with
//!     automatic `json_object` fallback and `finish_reason == "length"` truncation detection)

use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::{config::AiConfig, errors::AppError, services::ai_prompt::LlmChatMessage};

const OPEN_TAG: &str = "<plan_json>";
const CLOSE_TAG: &str = "</plan_json>";
const READY_TAG: &str = "<ready_for_plan/>";
const MAX_CONTROL_TAG_LEN: usize = READY_TAG.len();

fn is_failover_status(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 404 | 429 | 500 | 502 | 503 | 504)
}

fn map_upstream_error(status: reqwest::StatusCode) -> AppError {
    match status.as_u16() {
        429 => AppError::TooManyRequests(
            "The AI provider is temporarily rate-limited. Please retry shortly.".to_string(),
        ),
        503 => AppError::ServiceUnavailable(
            "The AI model is experiencing high demand right now. Please try again in a few seconds."
                .to_string(),
        ),
        _ => AppError::ServiceUnavailable(
            "The AI service returned an error. Please try again shortly.".to_string(),
        ),
    }
}

#[derive(Debug, Clone, Default)]
pub struct TokenUsage {
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamEventOut {
    Token(String),
    DraftStarted,
    PlanReady,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitResult {
    pub assistant_text: String,
    pub raw_plan_json: Option<String>,
    pub plan_ready: bool,
}

/// Incremental UTF-8-safe state machine that streams prose while stripping
/// `<ready_for_plan/>` and buffering any `<plan_json>...</plan_json>` payload silently.
#[derive(Debug, Default)]
pub struct PlanStreamSplitter {
    in_plan_block: bool,
    plan_closed: bool,
    plan_ready: bool,
    pending: String,
    assistant_text: String,
    plan_buffer: String,
}

impl PlanStreamSplitter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feeds an incoming text delta and returns zero or more outbound events.
    pub fn push(&mut self, delta: &str) -> Vec<StreamEventOut> {
        let mut events = Vec::new();
        if delta.is_empty() || self.plan_closed {
            return events;
        }

        self.pending.push_str(delta);

        loop {
            if !self.in_plan_block {
                let ready_pos = self.pending.find(READY_TAG);
                let plan_pos = self.pending.find(OPEN_TAG);

                match (ready_pos, plan_pos) {
                    (Some(r_pos), p_opt) if p_opt.map(|p| r_pos < p).unwrap_or(true) => {
                        let before = self.pending[..r_pos].to_string();
                        if !before.is_empty() {
                            self.assistant_text.push_str(&before);
                            events.push(StreamEventOut::Token(before));
                        }
                        self.pending = self.pending[r_pos + READY_TAG.len()..].to_string();
                        if !self.plan_ready {
                            self.plan_ready = true;
                            events.push(StreamEventOut::PlanReady);
                        }
                        continue;
                    }
                    (_, Some(p_pos)) => {
                        let before = self.pending[..p_pos].to_string();
                        if !before.is_empty() {
                            self.assistant_text.push_str(&before);
                            events.push(StreamEventOut::Token(before));
                        }
                        self.pending = self.pending[p_pos + OPEN_TAG.len()..].to_string();
                        self.in_plan_block = true;
                        events.push(StreamEventOut::DraftStarted);
                        continue;
                    }
                    _ => {}
                }

                // Keep a trailing window up to MAX_CONTROL_TAG_LEN - 1 bytes on a UTF-8 char boundary
                // so tags split across chunks never leak into the chat stream.
                let keep_bytes = MAX_CONTROL_TAG_LEN.saturating_sub(1);
                if self.pending.len() > keep_bytes {
                    let mut split_at = self.pending.len() - keep_bytes;
                    while split_at > 0 && !self.pending.is_char_boundary(split_at) {
                        split_at -= 1;
                    }
                    if split_at > 0 {
                        let emit = self.pending[..split_at].to_string();
                        self.pending = self.pending[split_at..].to_string();
                        self.assistant_text.push_str(&emit);
                        events.push(StreamEventOut::Token(emit));
                    }
                }
                break;
            } else {
                if let Some(pos) = self.pending.find(CLOSE_TAG) {
                    self.plan_buffer.push_str(&self.pending[..pos]);
                    self.pending.clear();
                    self.plan_closed = true;
                    break;
                }

                let keep_bytes = CLOSE_TAG.len().saturating_sub(1);
                if self.pending.len() > keep_bytes {
                    let mut split_at = self.pending.len() - keep_bytes;
                    while split_at > 0 && !self.pending.is_char_boundary(split_at) {
                        split_at -= 1;
                    }
                    if split_at > 0 {
                        self.plan_buffer.push_str(&self.pending[..split_at]);
                        self.pending = self.pending[split_at..].to_string();
                    }
                }
                break;
            }
        }

        events
    }

    /// Flushes any buffered bytes at stream EOF and returns the final split result.
    pub fn finish(mut self) -> (Vec<StreamEventOut>, SplitResult) {
        let mut events = Vec::new();
        if !self.in_plan_block {
            if let Some(r_pos) = self.pending.find(READY_TAG) {
                let before = self.pending[..r_pos].to_string();
                let after = self.pending[r_pos + READY_TAG.len()..].to_string();
                let combined = format!("{}{}", before, after);
                self.pending.clear();
                if !combined.is_empty() {
                    self.assistant_text.push_str(&combined);
                    events.push(StreamEventOut::Token(combined));
                }
                if !self.plan_ready {
                    self.plan_ready = true;
                    events.push(StreamEventOut::PlanReady);
                }
            } else if !self.pending.is_empty() {
                let tail = std::mem::take(&mut self.pending);
                self.assistant_text.push_str(&tail);
                events.push(StreamEventOut::Token(tail));
            }
        } else if !self.plan_closed && !self.pending.is_empty() {
            self.plan_buffer.push_str(&self.pending);
            self.pending.clear();
        }

        let raw_plan_json = if self.in_plan_block {
            let trimmed = self.plan_buffer.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        } else {
            None
        };

        (
            events,
            SplitResult {
                assistant_text: self.assistant_text.trim().to_string(),
                raw_plan_json,
                plan_ready: self.plan_ready,
            },
        )
    }
}

#[derive(Debug, Serialize)]
struct ChatCompletionRequest<'a> {
    model: &'a str,
    messages: &'a [LlmChatMessage],
    stream: bool,
    max_tokens: u32,
    temperature: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    response_format: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionChunk {
    #[serde(default)]
    choices: Vec<ChunkChoice>,
    #[serde(default)]
    usage: Option<ChunkUsage>,
}

#[derive(Debug, Deserialize)]
struct ChunkChoice {
    #[serde(default)]
    delta: ChunkDelta,
}

#[derive(Debug, Default, Deserialize)]
struct ChunkDelta {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChunkUsage {
    prompt_tokens: Option<i32>,
    completion_tokens: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct NonStreamCompletionResponse {
    #[serde(default)]
    choices: Vec<NonStreamChoice>,
    #[serde(default)]
    usage: Option<ChunkUsage>,
}

#[derive(Debug, Deserialize)]
struct NonStreamChoice {
    #[serde(default)]
    message: NonStreamMessage,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct NonStreamMessage {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug)]
pub struct StreamCompletionOutcome {
    pub split: SplitResult,
    pub usage: TokenUsage,
    pub model_used: String,
}

#[derive(Debug)]
pub struct StructuredPlanOutcome {
    pub raw_json: String,
    pub usage: TokenUsage,
    pub model_used: String,
}

/// Gemini OpenAI-compatible strict JSON Schema for a weekly plan draft.
/// Uses simple primitive types and omits optional fields from `required` (avoiding
/// union/anyOf keywords that Gemini's OpenAI compatibility wrapper rejects).
pub fn weekly_plan_response_format_schema() -> Value {
    json!({
        "type": "json_schema",
        "json_schema": {
            "name": "weekly_plan_draft",
            "schema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "description": { "type": "string" },
                    "split_type": {
                        "type": "string",
                        "enum": ["push_pull_legs", "upper_lower", "bro_split", "full_body", "custom"]
                    },
                    "days": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "day_index": { "type": "integer" },
                                "day_label": { "type": "string" },
                                "exercises": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "exercise_id": { "type": "string" },
                                            "exercise_name": { "type": "string" },
                                            "target_sets": { "type": "integer" },
                                            "target_reps": { "type": "string" },
                                            "target_weight_kg": { "type": "number" },
                                            "target_duration_minutes": { "type": "integer" },
                                            "target_distance_km": { "type": "number" },
                                            "target_intensity": { "type": "string" },
                                            "superset_group": { "type": "string" },
                                            "rest_seconds": { "type": "integer" },
                                            "coaching_notes": { "type": "string" }
                                        },
                                        "required": ["exercise_id", "exercise_name"],
                                        "additionalProperties": false
                                    }
                                }
                            },
                            "required": ["day_index", "day_label", "exercises"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["name", "split_type", "days"],
                "additionalProperties": false
            }
        }
    })
}

fn require_api_key(ai_config: &AiConfig) -> Result<&str, AppError> {
    ai_config
        .llm_api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::ServiceUnavailable(
                "AI Plan Builder is not configured on the server yet (missing LLM_API_KEY)."
                    .to_string(),
            )
        })
}

/// Step 1: Streams a conversational chat completion from the configured OpenAI-compatible
/// LLM endpoint (defaulting to Google Gemini API), automatically failing over across
/// `LLM_FALLBACK_MODELS` on transient `503`/`429`/`5xx`/`404` responses.
pub async fn stream_chat_completion(
    http_client: &reqwest::Client,
    ai_config: &AiConfig,
    messages: &[LlmChatMessage],
    tx: &mpsc::Sender<StreamEventOut>,
) -> Result<StreamCompletionOutcome, AppError> {
    let api_key = require_api_key(ai_config)?;
    let candidates = ai_config.candidate_models();
    let started_at = Instant::now();

    let mut selected_response: Option<(String, reqwest::Response)> = None;
    let mut last_error: Option<AppError> = None;

    for (idx, model) in candidates.iter().enumerate() {
        let has_more = idx + 1 < candidates.len();
        let mut reasoning_effort = ai_config.llm_reasoning_effort.as_deref();

        let mut resp_res = http_client
            .post(&ai_config.llm_base_url)
            .bearer_auth(api_key)
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .json(&ChatCompletionRequest {
                model,
                messages,
                stream: true,
                max_tokens: ai_config.max_output_tokens,
                temperature: 0.4,
                reasoning_effort,
                response_format: None,
            })
            .send()
            .await;

        // If a model does not accept `reasoning_effort`, retry immediately without it.
        if let Ok(ref resp) = resp_res {
            if resp.status().as_u16() == 400 && reasoning_effort.is_some() {
                tracing::warn!(
                    model = %model,
                    effort = ?reasoning_effort,
                    "Model rejected reasoning_effort on chat stream; retrying without reasoning_effort"
                );
                reasoning_effort = None;
                resp_res = http_client
                    .post(&ai_config.llm_base_url)
                    .bearer_auth(api_key)
                    .header(reqwest::header::ACCEPT, "text/event-stream")
                    .json(&ChatCompletionRequest {
                        model,
                        messages,
                        stream: true,
                        max_tokens: ai_config.max_output_tokens,
                        temperature: 0.4,
                        reasoning_effort,
                        response_format: None,
                    })
                    .send()
                    .await;
            }
        }

        match resp_res {
            Ok(resp) if resp.status().is_success() => {
                selected_response = Some((model.clone(), resp));
                break;
            }
            Ok(resp) => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                tracing::warn!(
                    model = %model,
                    status = %status,
                    body = %body.chars().take(500).collect::<String>(),
                    has_fallback = has_more,
                    "LLM provider returned error status during chat stream"
                );
                last_error = Some(map_upstream_error(status));
                if has_more && is_failover_status(status) {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    continue;
                }
                break;
            }
            Err(e) => {
                tracing::warn!(
                    model = %model,
                    error = ?e,
                    has_fallback = has_more,
                    "Failed to connect to LLM provider during chat stream"
                );
                last_error = Some(AppError::ServiceUnavailable(
                    "Could not reach the AI service. Please try again in a moment.".to_string(),
                ));
                if has_more {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    continue;
                }
                break;
            }
        }
    }

    let (model_used, response) = match selected_response {
        Some(pair) => pair,
        None => {
            return Err(last_error.unwrap_or_else(|| {
                AppError::ServiceUnavailable(
                    "The AI service is temporarily unavailable. Please try again shortly."
                        .to_string(),
                )
            }));
        }
    };

    let mut splitter = PlanStreamSplitter::new();
    let mut usage = TokenUsage::default();
    let mut line_buf = String::new();
    let mut byte_stream = response.bytes_stream();

    while let Some(chunk_res) = byte_stream.next().await {
        let bytes = chunk_res.map_err(|e| {
            tracing::error!("Error reading LLM stream chunk: {:?}", e);
            AppError::ServiceUnavailable("AI response stream was interrupted.".to_string())
        })?;

        let text = String::from_utf8_lossy(&bytes);
        line_buf.push_str(&text);

        while let Some(newline_pos) = line_buf.find('\n') {
            let line = line_buf[..newline_pos].trim_end_matches('\r').to_string();
            line_buf.drain(..=newline_pos);

            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(':') {
                continue;
            }

            let Some(data) = trimmed.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                continue;
            }

            if let Ok(parsed) = serde_json::from_str::<ChatCompletionChunk>(data) {
                if let Some(u) = parsed.usage {
                    if u.prompt_tokens.is_some() {
                        usage.prompt_tokens = u.prompt_tokens;
                    }
                    if u.completion_tokens.is_some() {
                        usage.completion_tokens = u.completion_tokens;
                    }
                }
                for choice in parsed.choices {
                    if let Some(content) = choice.delta.content {
                        for evt in splitter.push(&content) {
                            let _ = tx.send(evt).await;
                        }
                    }
                }
            }
        }
    }

    let trailing = line_buf.trim();
    if let Some(data) = trailing.strip_prefix("data:") {
        let data = data.trim();
        if data != "[DONE]" {
            if let Ok(parsed) = serde_json::from_str::<ChatCompletionChunk>(data) {
                for choice in parsed.choices {
                    if let Some(content) = choice.delta.content {
                        for evt in splitter.push(&content) {
                            let _ = tx.send(evt).await;
                        }
                    }
                }
            }
        }
    }

    let (final_events, split) = splitter.finish();
    for evt in final_events {
        let _ = tx.send(evt).await;
    }

    tracing::info!(
        model = %model_used,
        elapsed_ms = started_at.elapsed().as_millis() as u64,
        prompt_tokens = ?usage.prompt_tokens,
        completion_tokens = ?usage.completion_tokens,
        "Completed AI chat stream"
    );

    Ok(StreamCompletionOutcome {
        split,
        usage,
        model_used,
    })
}

async fn send_structured_request(
    http_client: &reqwest::Client,
    llm_base_url: &str,
    api_key: &str,
    model: &str,
    max_output_tokens: u32,
    reasoning_effort: Option<&str>,
    messages: &[LlmChatMessage],
    response_format: Value,
) -> Result<reqwest::Response, AppError> {
    let payload = ChatCompletionRequest {
        model,
        messages,
        stream: false,
        max_tokens: max_output_tokens,
        temperature: 0.1,
        reasoning_effort,
        response_format: Some(response_format),
    };

    http_client
        .post(llm_base_url)
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            tracing::warn!(model = %model, error = ?e, "Failed to connect to LLM provider for structured plan");
            AppError::ServiceUnavailable(
                "Could not reach the AI service to generate the plan preview. Please try again."
                    .to_string(),
            )
        })
}

/// Step 2: Dedicated JSON-only structured output request (`response_format: json_schema`,
/// automatically falling back to `json_object` on HTTP 400 and failing over across
/// `LLM_FALLBACK_MODELS` on transient `503`/`429`/`5xx`/`404` responses).
pub async fn generate_structured_plan_json(
    http_client: &reqwest::Client,
    ai_config: &AiConfig,
    messages: &[LlmChatMessage],
) -> Result<StructuredPlanOutcome, AppError> {
    let api_key = require_api_key(ai_config)?;
    let candidates = ai_config.candidate_models();
    let started_at = Instant::now();

    let mut selected: Option<(String, reqwest::Response)> = None;
    let mut last_error: Option<AppError> = None;

    for (idx, model) in candidates.iter().enumerate() {
        let has_more = idx + 1 < candidates.len();

        let resp_res = send_structured_request(
            http_client,
            &ai_config.llm_base_url,
            api_key,
            model,
            ai_config.max_output_tokens,
            ai_config.llm_reasoning_effort.as_deref(),
            messages,
            weekly_plan_response_format_schema(),
        )
        .await;

        let mut response = match resp_res {
            Ok(r) => r,
            Err(err) => {
                last_error = Some(err);
                if has_more {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    continue;
                }
                break;
            }
        };

        // Automatic portability fallback if an upstream model rejects `json_schema` or `reasoning_effort` with 400
        if response.status().as_u16() == 400 {
            let first_err = response.text().await.unwrap_or_default();
            tracing::warn!(
                model = %model,
                body = %first_err.chars().take(400).collect::<String>(),
                "Upstream rejected json_schema/reasoning_effort; retrying with json_object and default effort"
            );
            match send_structured_request(
                http_client,
                &ai_config.llm_base_url,
                api_key,
                model,
                ai_config.max_output_tokens,
                None,
                messages,
                json!({ "type": "json_object" }),
            )
            .await
            {
                Ok(r) => response = r,
                Err(err) => {
                    last_error = Some(err);
                    if has_more {
                        tokio::time::sleep(Duration::from_millis(350)).await;
                        continue;
                    }
                    break;
                }
            }
        }

        if response.status().is_success() {
            selected = Some((model.clone(), response));
            break;
        }

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        tracing::warn!(
            model = %model,
            status = %status,
            body = %body.chars().take(500).collect::<String>(),
            has_fallback = has_more,
            "LLM provider returned error status during structured plan generation"
        );
        last_error = Some(map_upstream_error(status));
        if has_more && is_failover_status(status) {
            tokio::time::sleep(Duration::from_millis(350)).await;
            continue;
        }
        break;
    }

    let (model_used, response) = match selected {
        Some(pair) => pair,
        None => {
            return Err(last_error.unwrap_or_else(|| {
                AppError::ServiceUnavailable(
                    "The AI service returned an error while generating the plan preview."
                        .to_string(),
                )
            }));
        }
    };

    let parsed: NonStreamCompletionResponse = response.json().await.map_err(|e| {
        tracing::error!("Failed to decode structured LLM JSON response: {:?}", e);
        AppError::ServiceUnavailable("Failed to decode AI plan preview response.".to_string())
    })?;

    let choice = parsed.choices.into_iter().next().ok_or_else(|| {
        AppError::ServiceUnavailable("AI service returned an empty plan response.".to_string())
    })?;

    if choice.finish_reason.as_deref() == Some("length") {
        tracing::warn!(model = %model_used, "Structured plan generation stopped due to max_tokens length limit");
        return Err(AppError::BadRequest(
            "The generated plan was too large for the token limit. Ask the AI for slightly fewer exercises or shorter notes and try generating again."
                .to_string(),
        ));
    }

    let raw_json = choice
        .message
        .content
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::ServiceUnavailable("AI service returned empty plan content.".to_string())
        })?;

    let usage = TokenUsage {
        prompt_tokens: parsed.usage.as_ref().and_then(|u| u.prompt_tokens),
        completion_tokens: parsed.usage.as_ref().and_then(|u| u.completion_tokens),
    };

    tracing::info!(
        model = %model_used,
        elapsed_ms = started_at.elapsed().as_millis() as u64,
        prompt_tokens = ?usage.prompt_tokens,
        completion_tokens = ?usage.completion_tokens,
        "Completed structured AI plan generation"
    );

    Ok(StructuredPlanOutcome {
        raw_json,
        usage,
        model_used,
    })
}

#[cfg(test)]
mod tests {
    use super::{weekly_plan_response_format_schema, PlanStreamSplitter, StreamEventOut};

    #[test]
    fn streams_prose_only_without_control_tags() {
        let mut splitter = PlanStreamSplitter::new();
        let mut emitted = String::new();

        for piece in ["Hello! ", "What days ", "can you train? 🏋️"] {
            for evt in splitter.push(piece) {
                if let StreamEventOut::Token(t) = evt {
                    emitted.push_str(&t);
                }
            }
        }
        let (tail, result) = splitter.finish();
        for evt in tail {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }

        assert_eq!(emitted, "Hello! What days can you train? 🏋️");
        assert_eq!(result.assistant_text, "Hello! What days can you train? 🏋️");
        assert_eq!(result.raw_plan_json, None);
        assert!(!result.plan_ready);
    }

    #[test]
    fn strips_ready_for_plan_tag_even_across_single_char_chunks() {
        let full = "Would you like me to generate the plan preview?\n<ready_for_plan/>";
        let mut splitter = PlanStreamSplitter::new();
        let mut emitted = String::new();
        let mut ready_events = 0;

        for ch in full.chars() {
            for evt in splitter.push(&ch.to_string()) {
                match evt {
                    StreamEventOut::Token(t) => emitted.push_str(&t),
                    StreamEventOut::PlanReady => ready_events += 1,
                    StreamEventOut::DraftStarted => {}
                }
            }
        }
        let (tail, result) = splitter.finish();
        for evt in tail {
            match evt {
                StreamEventOut::Token(t) => emitted.push_str(&t),
                StreamEventOut::PlanReady => ready_events += 1,
                StreamEventOut::DraftStarted => {}
            }
        }

        assert_eq!(ready_events, 1);
        assert!(result.plan_ready);
        assert!(!emitted.contains("<ready_for_plan/>"));
        assert_eq!(
            result.assistant_text,
            "Would you like me to generate the plan preview?"
        );
    }

    #[test]
    fn splits_plan_json_cleanly_even_with_one_char_chunks() {
        let full = "Here is your plan!\n<plan_json>{\"name\":\"PPL\",\"days\":[]}</plan_json>";
        let mut splitter = PlanStreamSplitter::new();
        let mut emitted = String::new();
        let mut draft_started_count = 0;

        for ch in full.chars() {
            let s = ch.to_string();
            for evt in splitter.push(&s) {
                match evt {
                    StreamEventOut::Token(t) => emitted.push_str(&t),
                    StreamEventOut::DraftStarted => draft_started_count += 1,
                    StreamEventOut::PlanReady => {}
                }
            }
        }
        let (tail, result) = splitter.finish();
        for evt in tail {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }

        assert_eq!(draft_started_count, 1);
        assert_eq!(emitted.trim(), "Here is your plan!");
        assert!(!emitted.contains("<plan_json>"));
        assert!(!emitted.contains("PPL"));
        assert_eq!(result.assistant_text, "Here is your plan!");
        assert_eq!(
            result.raw_plan_json.as_deref(),
            Some("{\"name\":\"PPL\",\"days\":[]}")
        );
    }

    #[test]
    fn handles_multibyte_utf8_near_tag_boundary() {
        let mut splitter = PlanStreamSplitter::new();
        let mut emitted = String::new();

        for piece in ["Kế hoạch ", "tập luyện 💪<ready_", "for_plan/>"] {
            for evt in splitter.push(piece) {
                if let StreamEventOut::Token(t) = evt {
                    emitted.push_str(&t);
                }
            }
        }
        let (tail, result) = splitter.finish();
        for evt in tail {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }

        assert_eq!(emitted, "Kế hoạch tập luyện 💪");
        assert!(result.plan_ready);
    }

    #[test]
    fn structured_json_schema_has_no_union_types() {
        let schema = weekly_plan_response_format_schema();
        let serialized = schema.to_string();
        assert_eq!(schema["type"], "json_schema");
        assert!(!serialized.contains("anyOf"));
        assert!(!serialized.contains("[\"string\",\"null\"]"));
    }
}
