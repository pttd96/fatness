use std::{net::SocketAddr, time::Duration};

use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderValue, Method},
    middleware as axum_middleware,
    routing::{delete, get, patch, post, put},
    Router,
};
use sqlx::postgres::PgPoolOptions;
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

mod config;
mod errors;
mod handlers;
mod middleware;
mod models;
mod services;

use config::{AiConfig, Config};
use handlers::ai::{new_active_ai_streams, ActiveAiStreams};
use middleware::{
    auth::{new_token_cache, TokenCache},
    security::{rate_limit_middleware, security_headers_middleware, IpRateLimiter},
};

const MAX_REQUEST_BODY_BYTES: usize = 1024 * 1024; // 1 MiB

#[derive(Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub supabase_url: String,
    pub supabase_anon_key: String,
    pub legacy_jwt_secret: Option<String>,
    pub gcp_project_id: Option<String>,
    pub http_client: reqwest::Client,
    pub llm_http_client: reqwest::Client,
    pub token_cache: TokenCache,
    pub ai_config: AiConfig,
    pub active_ai_streams: ActiveAiStreams,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();

    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "fatness_backend=debug,tower_http=debug,axum=trace".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env().map_err(|e| {
        tracing::error!("Configuration error: {}", e);
        e
    })?;

    tracing::info!("Connecting to PostgreSQL database...");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&config.database_url)
        .await
        .map_err(|e| {
            tracing::error!("Failed to connect to database: {}", e);
            e
        })?;
    tracing::info!("Database connection established");

    let http_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()?;

    let llm_http_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?;

    let allowed_origins: Vec<HeaderValue> = config
        .allowed_origins
        .iter()
        .map(|origin| {
            HeaderValue::from_str(origin)
                .map_err(|_| format!("Invalid CORS origin header value: {}", origin))
        })
        .collect::<Result<_, _>>()?;

    tracing::info!(
        allowed_origins = ?config.allowed_origins,
        rate_limit_rpm = config.rate_limit_rpm,
        rate_limit_burst = config.rate_limit_burst,
        feature_ai_planner = config.ai.feature_ai_planner,
        llm_model = %config.ai.llm_model,
        llm_fallback_models = ?config.ai.llm_fallback_models,
        llm_configured = config.ai.is_llm_configured(),
        "Initialized API security and AI policy"
    );

    let state = AppState {
        db: pool,
        supabase_url: config.supabase_url,
        supabase_anon_key: config.supabase_anon_key,
        legacy_jwt_secret: config.legacy_jwt_secret,
        gcp_project_id: config.gcp_project_id,
        http_client,
        llm_http_client,
        token_cache: new_token_cache(),
        ai_config: config.ai,
        active_ai_streams: new_active_ai_streams(),
    };

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed_origins))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
        .max_age(Duration::from_secs(3600));

    let rate_limiter = IpRateLimiter::new(config.rate_limit_rpm, config.rate_limit_burst);

    let app = Router::new()
        // Health check
        .route("/health", get(|| async { "OK" }))
        // Profile routes
        .route(
            "/profile",
            get(handlers::profile::get_profile)
                .post(handlers::profile::create_profile)
                .put(handlers::profile::update_profile),
        )
        // Exercise catalog routes
        .route(
            "/exercises",
            get(handlers::exercises::list_exercises).post(handlers::exercises::create_exercise),
        )
        .route(
            "/exercises/{id}",
            get(handlers::exercises::get_exercise)
                .put(handlers::exercises::update_exercise)
                .delete(handlers::exercises::delete_exercise),
        )
        // Weekly plan routes
        .route(
            "/plans",
            get(handlers::plans::list_plans).post(handlers::plans::create_plan),
        )
        .route("/plans/current", get(handlers::plans::get_current_plan))
        .route("/plans/rollover", post(handlers::plans::rollover_plan))
        .route(
            "/plans/{id}",
            get(handlers::plans::get_plan)
                .put(handlers::plans::update_plan)
                .delete(handlers::plans::delete_plan),
        )
        .route(
            "/plans/{id}/exercises",
            post(handlers::plans::add_planned_exercise),
        )
        .route(
            "/plans/{id}/reorder",
            put(handlers::plans::reorder_planned_exercises),
        )
        .route(
            "/plans/{id}/logs",
            put(handlers::logs::batch_log_exercises),
        )
        .route("/plans/generate", post(handlers::plans::generate_plan))
        // AI Weekly Plan Builder routes (gated by FEATURE_AI_PLANNER + VIP_USER/ADMIN role)
        .route("/ai/status", get(handlers::ai::get_ai_status))
        .route(
            "/ai/conversations",
            get(handlers::ai::list_conversations).post(handlers::ai::create_conversation),
        )
        .route(
            "/ai/conversations/{id}",
            get(handlers::ai::get_conversation).delete(handlers::ai::delete_conversation),
        )
        .route(
            "/ai/conversations/{id}/messages",
            post(handlers::ai::send_message),
        )
        .route(
            "/ai/conversations/{id}/generate-plan",
            post(handlers::ai::generate_conversation_plan),
        )
        .route(
            "/ai/conversations/{id}/save",
            post(handlers::ai::save_conversation_draft),
        )
        // Saved plan collection routes
        .route(
            "/saved-plans",
            get(handlers::saved_plans::list_saved_plans)
                .post(handlers::saved_plans::create_saved_plan),
        )
        .route(
            "/saved-plans/{id}",
            get(handlers::saved_plans::get_saved_plan)
                .put(handlers::saved_plans::update_saved_plan)
                .delete(handlers::saved_plans::delete_saved_plan),
        )
        .route(
            "/saved-plans/{id}/share",
            post(handlers::saved_plans::share_saved_plan),
        )
        // Planned exercise routes
        .route(
            "/planned-exercises/{id}",
            delete(handlers::logs::delete_planned_exercise),
        )
        .route(
            "/planned-exercises/{id}/log",
            patch(handlers::logs::log_exercise),
        )
        // Notification routes
        .route(
            "/notifications",
            get(handlers::notifications::get_recent_notifications),
        )
        .route(
            "/notifications/{id}/read",
            patch(handlers::notifications::mark_as_read),
        )
        .route(
            "/notifications/read-all",
            post(handlers::notifications::mark_all_read),
        )
        // Coach routes (Require COACH role)
        .route(
            "/coach/clients",
            get(handlers::coach::list_coach_clients),
        )
        .route(
            "/coach/clients/lookup",
            get(handlers::coach::lookup_client),
        )
        .route(
            "/coach/clients/{client_id}",
            get(handlers::coach::get_coach_client),
        )
        .route(
            "/coach/clients/{client_id}/plan",
            post(handlers::coach::create_or_update_client_plan),
        )
        .route(
            "/coach/clients/{client_id}/plan/{plan_id}",
            put(handlers::coach::update_client_plan),
        )
        .route(
            "/coach/clients/{client_id}/plan/rollover",
            post(handlers::coach::rollover_client_plan),
        )
        .route(
            "/coach/clients/{client_id}/plan/exercises",
            post(handlers::coach::add_client_planned_exercise),
        )
        .route(
            "/coach/clients/{client_id}/plan/reorder",
            put(handlers::coach::reorder_client_plan_exercises),
        )
        .route(
            "/coach/clients/{client_id}/plan/days/{day_index}",
            patch(handlers::coach::update_client_plan_day),
        )
        .route(
            "/coach/clients/{client_id}/planned-exercises/{planned_id}",
            patch(handlers::coach::update_client_planned_exercise)
                .delete(handlers::coach::delete_client_planned_exercise),
        )
        .layer(DefaultBodyLimit::max(MAX_REQUEST_BODY_BYTES))
        .layer(axum_middleware::from_fn_with_state(
            rate_limiter,
            rate_limit_middleware,
        ))
        .layer(cors)
        .layer(axum_middleware::from_fn(security_headers_middleware))
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    tracing::info!("Backend server listening on {}", addr);

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;

    Ok(())
}
