use std::env;

pub const DEFAULT_ALLOWED_ORIGINS: &[&str] = &[
    "https://fatness-514604.web.app",
    "https://fatness-514604.firebaseapp.com",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
];

pub const DEFAULT_RATE_LIMIT_RPM: u32 = 120;
pub const DEFAULT_RATE_LIMIT_BURST: u32 = 40;

pub const DEFAULT_LLM_BASE_URL: &str =
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
pub const DEFAULT_LLM_MODEL: &str = "gemini-4-hydrogen";
pub const DEFAULT_LLM_FALLBACK_MODELS: &[&str] = &["gemini-3.8-flash", "gemini-3.5-flash-lite"];
pub const DEFAULT_LLM_REASONING_EFFORT: &str = "low";
pub const DEFAULT_AI_MAX_OUTPUT_TOKENS: u32 = 8192;
pub const DEFAULT_AI_DAILY_LIMIT_VIP: i64 = 20;
pub const DEFAULT_AI_DAILY_LIMIT_ADMIN: i64 = 100;
pub const DEFAULT_AI_GLOBAL_DAILY_LIMIT: i64 = 200;
pub const DEFAULT_AI_MAX_TURNS_PER_CONVERSATION: i64 = 20;
pub const DEFAULT_AI_MAX_MESSAGE_CHARS: usize = 1500;
pub const DEFAULT_AI_MAX_CONVERSATIONS_PER_USER: i64 = 10;

#[derive(Clone, Debug)]
pub struct AiConfig {
    pub feature_ai_planner: bool,
    pub llm_base_url: String,
    pub llm_api_key: Option<String>,
    pub llm_model: String,
    pub llm_fallback_models: Vec<String>,
    pub llm_reasoning_effort: Option<String>,
    pub max_output_tokens: u32,
    pub daily_limit_vip: i64,
    pub daily_limit_admin: i64,
    pub global_daily_limit: i64,
    pub max_turns_per_conversation: i64,
    pub max_message_chars: usize,
    pub max_conversations_per_user: i64,
}

impl AiConfig {
    pub fn is_llm_configured(&self) -> bool {
        self.llm_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some()
    }

    /// Returns the ordered, deduplicated list of models to try: `[primary, ...fallbacks]`.
    pub fn candidate_models(&self) -> Vec<String> {
        let mut models = Vec::with_capacity(1 + self.llm_fallback_models.len());
        models.push(self.llm_model.clone());
        for fb in &self.llm_fallback_models {
            if !models.iter().any(|m| m.eq_ignore_ascii_case(fb)) {
                models.push(fb.clone());
            }
        }
        models
    }
}

pub fn parse_reasoning_effort(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(Some(DEFAULT_LLM_REASONING_EFFORT.to_string()));
    };
    let lower = val.to_ascii_lowercase();
    match lower.as_str() {
        "default" | "unset" => Ok(None),
        "none" | "minimal" | "low" | "medium" | "high" => Ok(Some(lower)),
        _ => Err(format!(
            "LLM_REASONING_EFFORT must be one of none, minimal, low, medium, high, or default (got '{}')",
            val
        )),
    }
}

pub fn parse_fallback_models(raw: Option<&str>, primary_model: &str) -> Vec<String> {
    let raw_trimmed = raw.map(str::trim);
    let entries: Vec<String> = match raw_trimmed {
        None | Some("") => DEFAULT_LLM_FALLBACK_MODELS
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        Some(val) if val.eq_ignore_ascii_case("none") => Vec::new(),
        Some(val) => val
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect(),
    };

    let mut result = Vec::new();
    for model in entries {
        if model.eq_ignore_ascii_case(primary_model) {
            continue;
        }
        if !result.iter().any(|m: &String| m.eq_ignore_ascii_case(&model)) {
            result.push(model);
        }
    }
    result
}

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub supabase_url: String,
    pub supabase_anon_key: String,
    pub legacy_jwt_secret: Option<String>,
    pub port: u16,
    pub gcp_project_id: Option<String>,
    pub allowed_origins: Vec<String>,
    pub rate_limit_rpm: u32,
    pub rate_limit_burst: u32,
    pub ai: AiConfig,
}

pub fn parse_binary_feature_flag(name: &str, raw: Option<&str>) -> Result<bool, String> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(false);
    };
    match val {
        "1" => Ok(true),
        "0" => Ok(false),
        other => Err(format!(
            "{} must be '0' or '1' (got '{}')",
            name, other
        )),
    }
}

fn parse_positive_env<T>(name: &str, default: T) -> Result<T, String>
where
    T: std::str::FromStr + PartialOrd + From<u8>,
{
    let Some(raw) = env::var(name).ok().filter(|s| !s.trim().is_empty()) else {
        return Ok(default);
    };
    let parsed = raw
        .trim()
        .parse::<T>()
        .map_err(|_| format!("{} must be a positive integer", name))?;
    if parsed < T::from(1u8) {
        return Err(format!("{} must be at least 1", name));
    }
    Ok(parsed)
}

pub fn parse_allowed_origins(raw: Option<&str>) -> Result<Vec<String>, String> {
    let Some(raw_str) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(DEFAULT_ALLOWED_ORIGINS
            .iter()
            .map(|s| (*s).to_string())
            .collect());
    };

    let mut origins = Vec::new();
    for entry in raw_str.split(',') {
        let cleaned = entry.trim().trim_end_matches('/');
        if cleaned.is_empty() {
            continue;
        }
        if cleaned == "*" {
            return Err(
                "ALLOWED_ORIGINS cannot contain wildcard '*'; specify explicit origins"
                    .to_string(),
            );
        }
        if !cleaned.starts_with("http://") && !cleaned.starts_with("https://") {
            return Err(format!(
                "Invalid origin '{}' in ALLOWED_ORIGINS: must start with http:// or https://",
                cleaned
            ));
        }
        origins.push(cleaned.to_string());
    }

    if origins.is_empty() {
        return Err("ALLOWED_ORIGINS resolved to an empty list".to_string());
    }

    Ok(origins)
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let database_url = env::var("DATABASE_URL")
            .map_err(|_| "DATABASE_URL environment variable must be set".to_string())?;

        // Support new Supabase Asymmetric Auth (SUPABASE_URL + SUPABASE_ANON_KEY)
        let supabase_url = env::var("SUPABASE_URL")
            .unwrap_or_else(|_| "https://ppjpvyuhegqjqoyjwljx.supabase.co".to_string());

        let supabase_anon_key = env::var("SUPABASE_ANON_KEY")
            .unwrap_or_else(|_| env::var("VITE_SUPABASE_ANON_KEY").unwrap_or_default());

        let legacy_jwt_secret = env::var("SUPABASE_JWT_SECRET").ok();

        let port = env::var("PORT")
            .unwrap_or_else(|_| "8080".to_string())
            .parse::<u16>()
            .map_err(|_| "PORT must be a valid port number".to_string())?;

        let gcp_project_id = env::var("GCP_PROJECT_ID").ok();

        let allowed_origins = parse_allowed_origins(env::var("ALLOWED_ORIGINS").ok().as_deref())?;

        let rate_limit_rpm = parse_positive_env("RATE_LIMIT_RPM", DEFAULT_RATE_LIMIT_RPM)?;
        let rate_limit_burst = parse_positive_env("RATE_LIMIT_BURST", DEFAULT_RATE_LIMIT_BURST)?;

        let feature_ai_planner = parse_binary_feature_flag(
            "FEATURE_AI_PLANNER",
            env::var("FEATURE_AI_PLANNER").ok().as_deref(),
        )?;

        let llm_base_url = env::var("LLM_BASE_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_LLM_BASE_URL.to_string());

        if !llm_base_url.starts_with("http://") && !llm_base_url.starts_with("https://") {
            return Err("LLM_BASE_URL must start with http:// or https://".to_string());
        }

        let llm_api_key = env::var("LLM_API_KEY")
            .ok()
            .or_else(|| env::var("GEMINI_API_KEY").ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let llm_model = env::var("LLM_MODEL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_LLM_MODEL.to_string());

        let llm_fallback_models = parse_fallback_models(
            env::var("LLM_FALLBACK_MODELS").ok().as_deref(),
            &llm_model,
        );

        let llm_reasoning_effort = parse_reasoning_effort(
            env::var("LLM_REASONING_EFFORT").ok().as_deref(),
        )?;

        let max_output_tokens =
            parse_positive_env("AI_MAX_OUTPUT_TOKENS", DEFAULT_AI_MAX_OUTPUT_TOKENS)?;
        let daily_limit_vip =
            parse_positive_env("AI_DAILY_LIMIT_VIP", DEFAULT_AI_DAILY_LIMIT_VIP)?;
        let daily_limit_admin =
            parse_positive_env("AI_DAILY_LIMIT_ADMIN", DEFAULT_AI_DAILY_LIMIT_ADMIN)?;
        let global_daily_limit =
            parse_positive_env("AI_GLOBAL_DAILY_LIMIT", DEFAULT_AI_GLOBAL_DAILY_LIMIT)?;
        let max_turns_per_conversation = parse_positive_env(
            "AI_MAX_TURNS_PER_CONVERSATION",
            DEFAULT_AI_MAX_TURNS_PER_CONVERSATION,
        )?;
        let max_message_chars =
            parse_positive_env("AI_MAX_MESSAGE_CHARS", DEFAULT_AI_MAX_MESSAGE_CHARS)?;
        let max_conversations_per_user = parse_positive_env(
            "AI_MAX_CONVERSATIONS_PER_USER",
            DEFAULT_AI_MAX_CONVERSATIONS_PER_USER,
        )?;

        let ai = AiConfig {
            feature_ai_planner,
            llm_base_url,
            llm_api_key,
            llm_model,
            llm_fallback_models,
            llm_reasoning_effort,
            max_output_tokens,
            daily_limit_vip,
            daily_limit_admin,
            global_daily_limit,
            max_turns_per_conversation,
            max_message_chars,
            max_conversations_per_user,
        };

        Ok(Self {
            database_url,
            supabase_url,
            supabase_anon_key,
            legacy_jwt_secret,
            port,
            gcp_project_id,
            allowed_origins,
            rate_limit_rpm,
            rate_limit_burst,
            ai,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{
        parse_allowed_origins, parse_binary_feature_flag, parse_fallback_models,
        parse_reasoning_effort, DEFAULT_ALLOWED_ORIGINS, DEFAULT_LLM_MODEL,
    };

    #[test]
    fn defaults_to_firebase_and_localhost_origins() {
        let origins = parse_allowed_origins(None).unwrap();
        assert_eq!(origins.len(), DEFAULT_ALLOWED_ORIGINS.len());
        assert!(origins.contains(&"https://fatness-514604.web.app".to_string()));
        assert!(origins.contains(&"http://localhost:5173".to_string()));
    }

    #[test]
    fn parses_custom_allowed_origins_and_strips_trailing_slashes() {
        let origins = parse_allowed_origins(Some(
            " https://app.example.com/ , https://fatness-514604.web.app ",
        ))
        .unwrap();
        assert_eq!(
            origins,
            vec![
                "https://app.example.com".to_string(),
                "https://fatness-514604.web.app".to_string()
            ]
        );
    }

    #[test]
    fn rejects_wildcard_and_schemeless_origins() {
        assert!(parse_allowed_origins(Some("*")).is_err());
        assert!(parse_allowed_origins(Some("https://app.example.com, *")).is_err());
        assert!(parse_allowed_origins(Some("fatness-514604.web.app")).is_err());
    }

    #[test]
    fn parses_binary_feature_flag_strictly() {
        assert!(!parse_binary_feature_flag("FEATURE_AI_PLANNER", None).unwrap());
        assert!(!parse_binary_feature_flag("FEATURE_AI_PLANNER", Some("")).unwrap());
        assert!(!parse_binary_feature_flag("FEATURE_AI_PLANNER", Some("0")).unwrap());
        assert!(parse_binary_feature_flag("FEATURE_AI_PLANNER", Some("1")).unwrap());
        assert!(parse_binary_feature_flag("FEATURE_AI_PLANNER", Some(" 1 ")).unwrap());
        assert!(parse_binary_feature_flag("FEATURE_AI_PLANNER", Some("true")).is_err());
        assert!(parse_binary_feature_flag("FEATURE_AI_PLANNER", Some("2")).is_err());
    }

    #[test]
    fn default_llm_model_is_gemini_4_hydrogen() {
        assert_eq!(DEFAULT_LLM_MODEL, "gemini-4-hydrogen");
    }

    #[test]
    fn parses_fallback_models_and_deduplicates_primary() {
        let defaults = parse_fallback_models(None, "gemini-4-hydrogen");
        assert_eq!(defaults, vec!["gemini-3.8-flash", "gemini-3.5-flash-lite"]);

        let custom = parse_fallback_models(
            Some("gemini-3.8-flash, gemini-2.5-flash, gemini-3.8-flash"),
            "gemini-3.8-flash",
        );
        assert_eq!(custom, vec!["gemini-2.5-flash"]);

        let disabled = parse_fallback_models(Some("none"), "gemini-4-hydrogen");
        assert!(disabled.is_empty());
    }

    #[test]
    fn parses_reasoning_effort_with_low_default() {
        assert_eq!(parse_reasoning_effort(None).unwrap().as_deref(), Some("low"));
        assert_eq!(parse_reasoning_effort(Some("high")).unwrap().as_deref(), Some("high"));
        assert_eq!(parse_reasoning_effort(Some("default")).unwrap(), None);
        assert!(parse_reasoning_effort(Some("turbo")).is_err());
    }
}
