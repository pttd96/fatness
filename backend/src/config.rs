use std::env;

pub const DEFAULT_ALLOWED_ORIGINS: &[&str] = &[
    "https://fatness-514604.web.app",
    "https://fatness-514604.firebaseapp.com",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
];

pub const DEFAULT_RATE_LIMIT_RPM: u32 = 120;
pub const DEFAULT_RATE_LIMIT_BURST: u32 = 40;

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

        let rate_limit_rpm = env::var("RATE_LIMIT_RPM")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                s.trim()
                    .parse::<u32>()
                    .map_err(|_| "RATE_LIMIT_RPM must be a positive integer".to_string())
            })
            .transpose()?
            .unwrap_or(DEFAULT_RATE_LIMIT_RPM);
        if rate_limit_rpm == 0 {
            return Err("RATE_LIMIT_RPM must be at least 1".to_string());
        }

        let rate_limit_burst = env::var("RATE_LIMIT_BURST")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                s.trim()
                    .parse::<u32>()
                    .map_err(|_| "RATE_LIMIT_BURST must be a positive integer".to_string())
            })
            .transpose()?
            .unwrap_or(DEFAULT_RATE_LIMIT_BURST);
        if rate_limit_burst == 0 {
            return Err("RATE_LIMIT_BURST must be at least 1".to_string());
        }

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
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_allowed_origins, DEFAULT_ALLOWED_ORIGINS};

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
}
