use std::{
    collections::HashMap,
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};

use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts},
};
use jsonwebtoken::{decode, Algorithm, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{errors::AppError, models::ai::AccessRole, AppState};

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub email: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CoachUser(pub AuthUser);

#[derive(Debug, Clone)]
pub struct AiAccessUser {
    pub auth: AuthUser,
    pub access_role: AccessRole,
}

pub async fn fetch_user_access_role(
    db: &sqlx::PgPool,
    user_id: Uuid,
) -> Result<AccessRole, AppError> {
    let raw_role = sqlx::query_scalar::<_, String>(
        "SELECT role FROM public.user_roles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
    .map_err(|e| {
        tracing::error!("Failed to check user access role: {:?}", e);
        AppError::InternalError("Failed to verify user access permissions".to_string())
    })?;

    Ok(AccessRole::from_db_str(raw_role.as_deref()))
}

#[derive(Debug, Serialize, Deserialize)]
struct LegacyClaims {
    pub sub: String,
    pub email: Option<String>,
    pub exp: usize,
}

#[derive(Debug, Deserialize)]
struct SupabaseUserResponse {
    pub id: Uuid,
    pub email: Option<String>,
}

pub type TokenCache = Arc<RwLock<HashMap<String, (Uuid, Option<String>, Instant)>>>;

const TOKEN_CACHE_TTL: Duration = Duration::from_secs(60);
const TOKEN_CACHE_PRUNE_THRESHOLD: usize = 1_000;
const TOKEN_CACHE_MAX_ENTRIES: usize = 5_000;
const MAX_TOKEN_LEN: usize = 8_192;

pub fn new_token_cache() -> TokenCache {
    Arc::new(RwLock::new(HashMap::new()))
}

fn insert_cached_token(
    cache: &TokenCache,
    token: &str,
    user_id: Uuid,
    email: Option<String>,
) {
    let Ok(mut map) = cache.write() else {
        return;
    };
    let now = Instant::now();
    if map.len() >= TOKEN_CACHE_PRUNE_THRESHOLD {
        map.retain(|_, (_, _, cached_at)| now.saturating_duration_since(*cached_at) < TOKEN_CACHE_TTL);
    }
    if map.len() >= TOKEN_CACHE_MAX_ENTRIES {
        let mut by_age: Vec<(String, Instant)> = map
            .iter()
            .map(|(k, (_, _, ts))| (k.clone(), *ts))
            .collect();
        by_age.sort_by_key(|(_, ts)| *ts);
        let to_drop = TOKEN_CACHE_MAX_ENTRIES / 4;
        for (old_key, _) in by_age.into_iter().take(to_drop) {
            map.remove(&old_key);
        }
    }
    map.insert(token.to_string(), (user_id, email, now));
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth_header = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|val| val.to_str().ok())
            .ok_or_else(|| AppError::Unauthorized("Missing Authorization header".to_string()))?;

        let token = auth_header
            .strip_prefix("Bearer ")
            .ok_or_else(|| AppError::Unauthorized("Invalid Authorization header format".to_string()))?
            .trim();

        if token.is_empty() || token.len() > MAX_TOKEN_LEN {
            return Err(AppError::Unauthorized(
                "Invalid Authorization token".to_string(),
            ));
        }

        // 1. Check in-memory fast cache (valid for 60 seconds)
        if let Ok(cache) = state.token_cache.read() {
            if let Some((cached_id, cached_email, cached_at)) = cache.get(token) {
                if cached_at.elapsed() < TOKEN_CACHE_TTL {
                    return Ok(AuthUser {
                        user_id: *cached_id,
                        email: cached_email.clone(),
                    });
                }
            }
        }

        // 2. Try legacy HS256 JWT decoding if legacy secret is configured
        if let Some(secret) = &state.legacy_jwt_secret {
            let mut validation = Validation::new(Algorithm::HS256);
            validation.validate_exp = true;

            if let Ok(token_data) = decode::<LegacyClaims>(
                token,
                &DecodingKey::from_secret(secret.as_bytes()),
                &validation,
            ) {
                if let Ok(user_id) = Uuid::parse_str(&token_data.claims.sub) {
                    let email = token_data.claims.email.clone();
                    insert_cached_token(&state.token_cache, token, user_id, email.clone());
                    return Ok(AuthUser { user_id, email });
                }
            }
        }

        // 3. Verify with Supabase Auth API (compatible with new ES256 Asymmetric Signing Keys)
        let endpoint = format!("{}/auth/v1/user", state.supabase_url.trim_end_matches('/'));
        let mut req = state
            .http_client
            .get(&endpoint)
            .header(header::AUTHORIZATION, format!("Bearer {}", token));

        if !state.supabase_anon_key.is_empty() {
            req = req.header("apikey", &state.supabase_anon_key);
        }

        let resp = req.send().await.map_err(|e| {
            tracing::error!("Failed to contact Supabase Auth API: {:?}", e);
            AppError::InternalError("Failed to verify user credentials".to_string())
        })?;

        if !resp.status().is_success() {
            return Err(AppError::Unauthorized(
                "Invalid, expired, or revoked session token".to_string(),
            ));
        }

        let user: SupabaseUserResponse = resp.json().await.map_err(|e| {
            tracing::error!("Failed to parse Supabase Auth response: {:?}", e);
            AppError::Unauthorized("Invalid auth response from identity provider".to_string())
        })?;

        // Cache the verified user ID and email (bounded with expired entry pruning)
        insert_cached_token(&state.token_cache, token, user.id, user.email.clone());

        Ok(AuthUser {
            user_id: user.id,
            email: user.email,
        })
    }
}

impl FromRequestParts<AppState> for CoachUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth_user = AuthUser::from_request_parts(parts, state).await?;

        let role = sqlx::query_scalar::<_, String>(
            "SELECT role FROM public.user_profiles WHERE user_id = $1",
        )
        .bind(auth_user.user_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| {
            tracing::error!("Failed to check user role: {:?}", e);
            AppError::InternalError("Failed to verify user authorization".to_string())
        })?
        .unwrap_or_else(|| "CLIENT".to_string());

        if role != "COACH" {
            return Err(AppError::Forbidden(
                "Only users with the COACH role can perform this action".to_string(),
            ));
        }

        Ok(CoachUser(auth_user))
    }
}

impl FromRequestParts<AppState> for AiAccessUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if !state.ai_config.feature_ai_planner {
            return Err(AppError::Forbidden(
                "AI Plan Builder is currently disabled".to_string(),
            ));
        }

        let auth = AuthUser::from_request_parts(parts, state).await?;
        let access_role = fetch_user_access_role(&state.db, auth.user_id).await?;

        if !access_role.has_ai_access() {
            return Err(AppError::Forbidden(
                "AI Plan Builder is restricted to VIP and Admin users".to_string(),
            ));
        }

        Ok(AiAccessUser { auth, access_role })
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use uuid::Uuid;

    use super::{insert_cached_token, new_token_cache, TOKEN_CACHE_PRUNE_THRESHOLD};

    #[test]
    fn prunes_expired_tokens_when_threshold_reached() {
        let cache = new_token_cache();
        let expired_time = Instant::now() - Duration::from_secs(120);
        {
            let mut map = cache.write().unwrap();
            for i in 0..TOKEN_CACHE_PRUNE_THRESHOLD {
                map.insert(
                    format!("expired-token-{}", i),
                    (Uuid::new_v4(), None, expired_time),
                );
            }
        }

        insert_cached_token(
            &cache,
            "fresh-token",
            Uuid::new_v4(),
            Some("user@example.com".to_string()),
        );

        let map = cache.read().unwrap();
        assert_eq!(map.len(), 1);
        assert!(map.contains_key("fresh-token"));
    }
}
