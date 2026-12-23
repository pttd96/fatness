//! OpenAI-compatible streaming LLM client (defaulting to Google Gemini API)
//! and incremental `<plan_json>...</plan_json>` stream splitter.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use crate::{config::AiConfig, errors::AppError, services::ai_prompt::LlmChatMessage};

const OPEN_TAG: &str = "<plan_json>";
const CLOSE_TAG: &str = "</plan_json>";

#[derive(Debug, Clone, Default)]
pub struct TokenUsage {
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamEventOut {
    Token(String),
    DraftStarted,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitResult {
    pub assistant_text: String,
    pub raw_plan_json: Option<String>,
}

/// Incremental UTF-8-safe state machine that streams prose before `<plan_json>`
/// while buffering JSON payload silently inside `<plan_json>...</plan_json>`.
#[derive(Debug, Default)]
pub struct PlanStreamSplitter {
    in_plan_block: bool,
    plan_closed: bool,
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
        if delta.is_empty() {
            return events;
        }

        if self.plan_closed {
            // Ignore any stray trailing text after </plan_json> (or keep quiet)
            return events;
        }

        self.pending.push_str(delta);

        loop {
            if !self.in_plan_block {
                if let Some(pos) = self.pending.find(OPEN_TAG) {
                    let before = self.pending[..pos].to_string();
                    if !before.is_empty() {
                        self.assistant_text.push_str(&before);
                        events.push(StreamEventOut::Token(before));
                    }
                    let after_idx = pos + OPEN_TAG.len();
                    let rest = self.pending[after_idx..].to_string();
                    self.pending = rest;
                    self.in_plan_block = true;
                    events.push(StreamEventOut::DraftStarted);
                    continue;
                }

                // Keep a trailing window up to OPEN_TAG.len() - 1 bytes on a UTF-8 char boundary
                // in case `<plan_json>` is split across chunk boundaries.
                let keep_bytes = OPEN_TAG.len().saturating_sub(1);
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
            if !self.pending.is_empty() {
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

#[derive(Debug)]
pub struct StreamCompletionOutcome {
    pub split: SplitResult,
    pub usage: TokenUsage,
}

/// Streams a chat completion from the configured OpenAI-compatible LLM endpoint
/// (defaulting to Google Gemini API), forwarding incremental `StreamEventOut` items
/// over `tx` and returning the complete prose + optional `<plan_json>` payload.
pub async fn stream_chat_completion(
    http_client: &reqwest::Client,
    ai_config: &AiConfig,
    messages: &[LlmChatMessage],
    tx: &mpsc::Sender<StreamEventOut>,
) -> Result<StreamCompletionOutcome, AppError> {
    let api_key = ai_config
        .llm_api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::ServiceUnavailable(
                "AI Plan Builder is not configured on the server yet (missing LLM_API_KEY)."
                    .to_string(),
            )
        })?;

    let payload = ChatCompletionRequest {
        model: &ai_config.llm_model,
        messages,
        stream: true,
        max_tokens: ai_config.max_output_tokens,
        temperature: 0.4,
    };

    let response = http_client
        .post(&ai_config.llm_base_url)
        .bearer_auth(api_key)
        .header(reqwest::header::ACCEPT, "text/event-stream")
        .json(&payload)
        .send()
        .await
        .map_err(|e| {
            tracing::error!("Failed to connect to LLM provider: {:?}", e);
            AppError::ServiceUnavailable(
                "Could not reach the AI service. Please try again in a moment.".to_string(),
            )
        })?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        tracing::error!(
            status = %status,
            body = %body.chars().take(500).collect::<String>(),
            "LLM provider returned error status"
        );
        return Err(if status.as_u16() == 429 {
            AppError::TooManyRequests(
                "The AI provider is temporarily rate-limited. Please retry shortly.".to_string(),
            )
        } else {
            AppError::ServiceUnavailable(
                "The AI service returned an error. Please try again shortly.".to_string(),
            )
        });
    }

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

    // Flush any remaining partial SSE line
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

    Ok(StreamCompletionOutcome { split, usage })
}

#[cfg(test)]
mod tests {
    use super::{PlanStreamSplitter, StreamEventOut};

    #[test]
    fn streams_prose_only_without_plan_block() {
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
        let full = "Kế hoạch tập luyện 💪<plan_json>{\"ok\":true}</plan_json>";
        let mut splitter = PlanStreamSplitter::new();
        let mut emitted = String::new();

        for evt in splitter.push("Kế hoạch ") {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }
        for evt in splitter.push("tập luyện 💪<plan_") {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }
        for evt in splitter.push("json>{\"ok\":true}</plan_json>") {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }
        let (tail, result) = splitter.finish();
        for evt in tail {
            if let StreamEventOut::Token(t) = evt {
                emitted.push_str(&t);
            }
        }

        assert_eq!(emitted, "Kế hoạch tập luyện 💪");
        assert_eq!(result.assistant_text, "Kế hoạch tập luyện 💪");
        assert_eq!(result.raw_plan_json.as_deref(), Some("{\"ok\":true}"));
        let _ = full;
    }
}
