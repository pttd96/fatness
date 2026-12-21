use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

const MAX_TRACKED_IPS: usize = 10_000;
const PRUNE_THRESHOLD: usize = 2_000;
const STALE_BUCKET_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
struct TokenBucket {
    tokens: f64,
    last_refill: Instant,
}

#[derive(Debug, Clone)]
pub struct RateLimitDecision {
    pub allowed: bool,
    pub remaining: u32,
    pub retry_after_secs: u64,
    pub limit_rpm: u32,
}

/// Bounded in-memory per-IP token-bucket rate limiter.
#[derive(Clone)]
pub struct IpRateLimiter {
    buckets: Arc<Mutex<HashMap<String, TokenBucket>>>,
    refill_per_sec: f64,
    burst_capacity: f64,
    limit_rpm: u32,
}

impl IpRateLimiter {
    pub fn new(requests_per_minute: u32, burst_capacity: u32) -> Self {
        let rpm = requests_per_minute.max(1);
        let burst = burst_capacity.max(1);
        Self {
            buckets: Arc::new(Mutex::new(HashMap::new())),
            refill_per_sec: f64::from(rpm) / 60.0,
            burst_capacity: f64::from(burst),
            limit_rpm: rpm,
        }
    }

    pub fn check(&self, key: &str) -> RateLimitDecision {
        self.check_at(key, Instant::now())
    }

    fn check_at(&self, key: &str, now: Instant) -> RateLimitDecision {
        let Ok(mut map) = self.buckets.lock() else {
            return RateLimitDecision {
                allowed: true,
                remaining: self.burst_capacity as u32,
                retry_after_secs: 0,
                limit_rpm: self.limit_rpm,
            };
        };

        // Prune stale buckets periodically to keep memory strictly bounded
        if map.len() >= PRUNE_THRESHOLD {
            map.retain(|_, b| now.saturating_duration_since(b.last_refill) < STALE_BUCKET_TTL);
        }

        if !map.contains_key(key) && map.len() >= MAX_TRACKED_IPS {
            // Hard cap under DDoS: drop oldest 25% of entries
            let mut by_age: Vec<(String, Instant)> = map
                .iter()
                .map(|(k, b)| (k.clone(), b.last_refill))
                .collect();
            by_age.sort_by_key(|(_, ts)| *ts);
            let to_drop = MAX_TRACKED_IPS / 4;
            for (old_key, _) in by_age.into_iter().take(to_drop) {
                map.remove(&old_key);
            }
        }

        let bucket = map.entry(key.to_string()).or_insert_with(|| TokenBucket {
            tokens: self.burst_capacity,
            last_refill: now,
        });

        let elapsed = now.saturating_duration_since(bucket.last_refill).as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * self.refill_per_sec).min(self.burst_capacity);
        bucket.last_refill = now;

        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            RateLimitDecision {
                allowed: true,
                remaining: bucket.tokens.floor() as u32,
                retry_after_secs: 0,
                limit_rpm: self.limit_rpm,
            }
        } else {
            let deficit = 1.0 - bucket.tokens;
            let wait_secs = (deficit / self.refill_per_sec).ceil().max(1.0) as u64;
            RateLimitDecision {
                allowed: false,
                remaining: 0,
                retry_after_secs: wait_secs,
                limit_rpm: self.limit_rpm,
            }
        }
    }
}

/// Extracts the client IP address, honoring `X-Forwarded-For` set by Google Cloud Run's GFE
/// and falling back to the TCP peer address.
pub fn extract_client_ip(
    headers: &axum::http::HeaderMap,
    connect_info: Option<SocketAddr>,
) -> String {
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xff.split(',').next().map(str::trim) {
            if let Ok(ip) = first.parse::<IpAddr>() {
                return ip.to_string();
            }
        }
    }

    if let Some(addr) = connect_info {
        return addr.ip().to_string();
    }

    "unknown".to_string()
}

/// Enforces per-IP rate limiting while exempting CORS preflight (`OPTIONS`) and `/health` probes.
pub async fn rate_limit_middleware(
    State(limiter): State<IpRateLimiter>,
    request: Request,
    next: Next,
) -> Response {
    if request.method() == Method::OPTIONS || request.uri().path() == "/health" {
        return next.run(request).await;
    }

    let peer_addr = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0);
    let client_ip = extract_client_ip(request.headers(), peer_addr);
    let decision = limiter.check(&client_ip);

    if !decision.allowed {
        tracing::warn!(
            client_ip = %client_ip,
            path = %request.uri().path(),
            retry_after_secs = decision.retry_after_secs,
            "Rate limit exceeded"
        );
        let mut resp = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "error": "Too many requests. Please slow down and try again shortly."
            })),
        )
            .into_response();
        let headers = resp.headers_mut();
        if let Ok(val) = HeaderValue::from_str(&decision.retry_after_secs.to_string()) {
            headers.insert(header::RETRY_AFTER, val);
        }
        if let Ok(val) = HeaderValue::from_str(&decision.limit_rpm.to_string()) {
            headers.insert(HeaderName::from_static("x-ratelimit-limit"), val);
        }
        headers.insert(
            HeaderName::from_static("x-ratelimit-remaining"),
            HeaderValue::from_static("0"),
        );
        return resp;
    }

    let mut resp = next.run(request).await;
    let headers = resp.headers_mut();
    if let Ok(val) = HeaderValue::from_str(&decision.limit_rpm.to_string()) {
        headers.insert(HeaderName::from_static("x-ratelimit-limit"), val);
    }
    if let Ok(val) = HeaderValue::from_str(&decision.remaining.to_string()) {
        headers.insert(HeaderName::from_static("x-ratelimit-remaining"), val);
    }
    resp
}

/// Attaches defensive security headers to every HTTP response.
pub async fn security_headers_middleware(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();

    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::STRICT_TRANSPORT_SECURITY,
        HeaderValue::from_static("max-age=31536000; includeSubDomains"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert_with(|| HeaderValue::from_static("no-store"));

    response
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};
    use std::time::{Duration, Instant};

    use axum::http::{HeaderMap, HeaderValue};

    use super::{extract_client_ip, IpRateLimiter};

    #[test]
    fn token_bucket_enforces_burst_and_refills() {
        let limiter = IpRateLimiter::new(60, 3); // 1 req/sec, burst 3
        let t0 = Instant::now();

        assert!(limiter.check_at("203.0.113.10", t0).allowed);
        assert!(limiter.check_at("203.0.113.10", t0).allowed);
        assert!(limiter.check_at("203.0.113.10", t0).allowed);

        // 4th immediate request should be rejected
        let denied = limiter.check_at("203.0.113.10", t0);
        assert!(!denied.allowed);
        assert_eq!(denied.remaining, 0);
        assert!(denied.retry_after_secs >= 1);

        // Different IP still has full burst
        assert!(limiter.check_at("203.0.113.11", t0).allowed);

        // After 1 second, 1 token has refilled
        let after_refill = limiter.check_at("203.0.113.10", t0 + Duration::from_secs(1));
        assert!(after_refill.allowed);
    }

    #[test]
    fn extracts_client_ip_from_xff_or_peer_addr() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("198.51.100.42, 34.120.1.2"),
        );
        let peer = Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 55555));
        assert_eq!(extract_client_ip(&headers, peer), "198.51.100.42");

        // Falls back to peer socket addr when XFF is missing or invalid
        headers.insert("x-forwarded-for", HeaderValue::from_static("not-an-ip"));
        assert_eq!(extract_client_ip(&headers, peer), "127.0.0.1");

        // Falls back to "unknown" when neither is present
        assert_eq!(extract_client_ip(&HeaderMap::new(), None), "unknown");
    }
}
