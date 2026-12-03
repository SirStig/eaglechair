"""
EagleChair Core Configuration Module

Manages application settings using Pydantic BaseSettings for .env file integration
"""

import json
import logging
import os
from functools import lru_cache
from typing import Optional

from dotenv import load_dotenv
from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def load_environment_file():
    """
    Load environment-specific .env file based on ENVIRONMENT variable

    If FILL_SCRIPT_ENV_FILE is set (by fill_products_from_catalog --env-file), only
    that file is loaded so production values are not overridden by backend/.env.local.

    Otherwise priority order:
    1. backend/.env.local (highest priority - for local overrides)
    2. backend/.env.{ENVIRONMENT} (e.g., .env.development, .env.production)
    3. backend/.env (fallback)
    """
    fill_env = os.environ.get("FILL_SCRIPT_ENV_FILE")
    if fill_env and os.path.isfile(fill_env):
        load_dotenv(fill_env, override=True)
        return

    # The test suite configures everything through the process environment
    # (tests/conftest.py). A developer's backend/.env.local (local Postgres,
    # Redis, DEBUG, CORS, ...) must never leak into test settings.
    if os.environ.get("TESTING", "").strip().lower() in ("1", "true", "yes"):
        return

    # Preserve variables that were already set in the process environment
    # (e.g. by tests via os.environ[...] before app import) so that values
    # from .env files never clobber them, regardless of file priority order.
    preexisting_env = dict(os.environ)

    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    environment = os.getenv("ENVIRONMENT", "development")
    env_files = [
        os.path.join(backend_dir, ".env.local"),
        os.path.join(backend_dir, f".env.{environment}"),
        os.path.join(backend_dir, ".env"),
    ]
    for env_file in reversed(env_files):
        if os.path.exists(env_file):
            load_dotenv(env_file, override=True)
            print(f"Loaded environment file: {env_file}")

    # Restore any variables that were already present in the process
    # environment before we started loading files - the process env should
    # always win over .env file values.
    for key, value in preexisting_env.items():
        os.environ[key] = value


# Load environment files before creating Settings
load_environment_file()


class Settings(BaseSettings):
    """
    Application Settings

    All configuration values can be set via environment variables or .env file
    """

    # Application Info
    APP_NAME: str = "EagleChair API"
    APP_VERSION: str = "1.0.0"
    APP_DESCRIPTION: str = "Premium Chair Company Backend API"
    ENVIRONMENT: str = "development"
    DEBUG: bool = False

    # API Configuration
    API_V1_PREFIX: str = "/api/v1"
    API_V2_PREFIX: str = "/api/v2"

    # Server Configuration
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    RELOAD: bool = True

    # CORS Configuration
    # These are read as plain strings (not list[str]) on purpose: pydantic-settings
    # auto-JSON-decodes any env value bound to a list-typed field *before* any
    # field_validator runs, and raises an uncaught SettingsError - crashing the
    # whole app - if that value isn't valid JSON. Keeping the raw field a str and
    # parsing it ourselves via the properties below lets a malformed value fail
    # gracefully (falls back to comma-split, or a single-item list) instead of
    # taking down the process.
    CORS_ORIGINS_STR: str = Field(
        default='["http://localhost:3000","http://localhost:5173","https://eaglechair.com","https://joshua.eaglechair.com","https://www.eaglechair.com"]',
        validation_alias="CORS_ORIGINS",
    )
    CORS_ALLOW_CREDENTIALS: bool = True
    # Restricted methods for security - only allow necessary HTTP methods
    CORS_ALLOW_METHODS_STR: str = Field(
        default='["GET","POST","PUT","PATCH","DELETE","OPTIONS"]',
        validation_alias="CORS_ALLOW_METHODS",
    )
    # Restricted headers - only allow necessary headers
    CORS_ALLOW_HEADERS_STR: str = Field(
        default='["Authorization","Content-Type","X-Session-Token","X-Admin-Token","X-Request-ID"]',
        validation_alias="CORS_ALLOW_HEADERS",
    )

    @staticmethod
    def _parse_str_list(value: str) -> list[str]:
        """Parse a JSON array or comma-separated string into a list of strings"""
        value = value.strip()
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return [str(item) for item in parsed]
            return [str(parsed)]
        except json.JSONDecodeError:
            # Not valid JSON - fall back to comma-separated values, e.g.
            # CORS_ORIGINS=https://a.com,https://b.com or the unquoted-array
            # form CORS_ORIGINS=[https://a.com,https://b.com]
            value = value.strip().removeprefix("[").removesuffix("]")
            return [item.strip().strip('"').strip("'") for item in value.split(",") if item.strip()]

    @property
    def CORS_ORIGINS(self) -> list[str]:
        return self._parse_str_list(self.CORS_ORIGINS_STR)

    @property
    def CORS_ALLOW_METHODS(self) -> list[str]:
        return self._parse_str_list(self.CORS_ALLOW_METHODS_STR)

    @property
    def CORS_ALLOW_HEADERS(self) -> list[str]:
        return self._parse_str_list(self.CORS_ALLOW_HEADERS_STR)

    # Database Configuration
    DATABASE_URL: str = "postgresql://postgres:postgres@postgres:5432/eaglechair"
    DATABASE_POOL_SIZE: int = 20
    DATABASE_MAX_OVERFLOW: int = 10
    DATABASE_ECHO: bool = False

    # Redis Configuration (for caching)
    REDIS_URL: str = "redis://localhost:6379/0"
    REDIS_CACHE_TTL: int = 300  # 5 minutes default

    # Security Configuration
    SECRET_KEY: str = "your-secret-key-change-this-in-production"
    ALGORITHM: str = "HS256"

    # Token Expiration - Company Users (longer sessions for business users)
    COMPANY_ACCESS_TOKEN_EXPIRE_MINUTES: int = 60  # 1 hour
    COMPANY_REFRESH_TOKEN_EXPIRE_DAYS: int = 30  # 30 days

    # Token Expiration - Admin Users
    ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    ADMIN_REFRESH_TOKEN_EXPIRE_DAYS: int = 1
    ADMIN_REFRESH_TOKEN_EXPIRE_DAYS_STRONG: int = 30

    # Auth cookies (httpOnly). Production frontend (joshua.eaglechair.com) and
    # API (api.eaglechair.com) share the registrable domain eaglechair.com, so
    # they are same-site and SameSite=Lax cookies are sent on the frontend's
    # XHR/fetch calls. Set AUTH_COOKIE_SAMESITE=none only if the frontend is
    # served from a different registrable domain (requires HTTPS/Secure).
    AUTH_COOKIE_SAMESITE: str = "lax"  # "lax" | "strict" | "none"
    AUTH_COOKIE_DOMAIN: Optional[str] = None  # None = host-only cookie (recommended)
    AUTH_COOKIE_SECURE: Optional[bool] = None  # None = Secure in production only

    # Password Reset
    PASSWORD_RESET_TOKEN_EXPIRE_HOURS: int = 1  # 1 hour
    PASSWORD_MIN_LENGTH: int = 8

    # Email Verification
    EMAIL_VERIFICATION_TOKEN_EXPIRE_HOURS: int = 24  # 24 hours

    # Rate Limiting (increased for normal website usage with multiple parallel requests)
    RATE_LIMIT_PER_MINUTE: int = (
        120  # Increased from 60 to accommodate page loads with multiple API calls
    )
    RATE_LIMIT_ENABLED: bool = True  # Can be overridden by TESTING mode

    # Email Configuration (SMTP)
    # REQUIRED for sending emails:
    # - SMTP_HOST: SMTP server hostname (e.g., "smtp.gmail.com", "mail.yourdomain.com")
    # - SMTP_USER: SMTP username/email for authentication (e.g., "noreply@yourdomain.com")
    # - SMTP_PASSWORD: SMTP password for authentication (app-specific password for Gmail, etc.)
    # Optional:
    # - SMTP_PORT: SMTP port (default: 587 for STARTTLS, 465 for SSL)
    # - SMTP_TLS: Use STARTTLS (True, default) or SSL/TLS (False)
    SMTP_HOST: Optional[str] = None  # REQUIRED: SMTP server hostname
    SMTP_PORT: int = 587  # SMTP port (587 for STARTTLS, 465 for SSL)
    SMTP_USER: Optional[str] = None  # REQUIRED: SMTP username/email for authentication
    SMTP_PASSWORD: Optional[str] = None  # REQUIRED: SMTP password for authentication
    SMTP_FROM_EMAIL: Optional[str] = "noreply@eaglechair.com"  # From email address
    SMTP_FROM_NAME: Optional[str] = "EagleChair"  # From name
    SMTP_TLS: bool = True  # Use STARTTLS (True, default for port 587) or SSL/TLS (False, for port 465)
    ADMIN_EMAIL: str = "admin@eaglechair.com"  # For admin notifications

    # AI Configuration (Google Gemini)
    GEMINI_API_KEY: Optional[str] = None
    GEMINI_MODEL: str = "gemini-3.8-flash"  # chat agent + training document analysis
    GEMINI_FAST_MODEL: str = "gemini-3.5-flash-lite"  # chat titles + memory extraction
    GEMINI_THINKING_LEVEL: str = "high"  # medium | high (minimal/low are raised to high)

    # Eagle Bot, the public site chat (services/support_chat). Separate from the admin
    # assistant: the model only classifies free text into an allowlisted
    # action; every word customers see comes from fixed templates.
    SUPPORT_CHAT_ENABLED: bool = True
    # Without a key Eagle Bot still works: buttons, fields and keyword search
    # only, and ambiguous text goes straight to product search
    OPENROUTER_API_KEY: Optional[str] = None
    OPENROUTER_BASE_URL: str = "https://openrouter.ai/api/v1"
    # Pin one model that supports strict json_schema on ZDR endpoints
    SUPPORT_CHAT_MODEL: str = "google/gemini-2.5-flash-lite"
    SUPPORT_CHAT_MODEL_TIMEOUT: float = 8.0  # seconds; a timeout shows the fallback
    # Hard spend caps (model calls), on top of an OpenRouter budget alert
    SUPPORT_CHAT_MODEL_CALLS_PER_SESSION: int = 25
    SUPPORT_CHAT_MODEL_CALLS_PER_DAY: int = 3000
    SUPPORT_CHAT_SESSION_TTL_SECONDS: int = 1800
    SUPPORT_CHAT_TURNS_PER_IP: int = 120  # per 10 minutes, shared across workers
    SUPPORT_CHAT_EVENT_RETENTION_DAYS: int = 30

    # AWS Configuration (for media storage)
    AWS_ACCESS_KEY_ID: Optional[str] = None
    AWS_SECRET_ACCESS_KEY: Optional[str] = None
    AWS_REGION: str = "us-east-1"
    AWS_S3_BUCKET: Optional[str] = None

    # Payment Configuration (Stripe)
    STRIPE_PUBLIC_KEY: Optional[str] = None
    STRIPE_SECRET_KEY: Optional[str] = None
    STRIPE_WEBHOOK_SECRET: Optional[str] = None

    # DreamHost HTTPS Configuration
    HTTPS_REDIRECT: bool = False  # Disable - proxy handles HTTPS
    SECURE_SSL_REDIRECT: bool = False  # Disable - proxy handles HTTPS

    # Reverse Proxy Configuration (DreamHost VPS)
    # IMPORTANT: Set FORWARDED_ALLOW_IPS to your specific proxy IP(s) in production
    # Example: "127.0.0.1,::1" for local proxy, or "203.0.113.0/24" for CIDR notation
    # DO NOT use "*" in production - this trusts all proxies and is a security risk
    FORWARDED_ALLOW_IPS: str = (
        "*"  # Development default - MUST be overridden in production
    )
    ROOT_PATH: str = ""  # Set to "/api" if proxy strips path prefix
    ALLOWED_HOSTS: list[str] = ["*"]  # Or specify your domain
    PROXY_HEADERS: bool = True  # Enable proxy header support

    # Logging Configuration
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: str = "json"
    LOG_DIR: str = "logs"
    LOG_MAX_BYTES: int = 10 * 1024 * 1024
    LOG_BACKUP_COUNT: int = 5
    LOG_ERROR_TRACEBACK_ALWAYS: bool = True

    # Fuzzy Search Configuration
    FUZZY_SEARCH_THRESHOLD: int = 80  # Match threshold (0-100)

    # Frontend Configuration
    # Path to frontend root directory for serving temporary files
    # Dev: frontend, Prod: /home/dh_wmujeb/joshua.eaglechair.com
    FRONTEND_PATH: str = "frontend"
    FRONTEND_URL: str = "http://localhost:5173"  # Frontend URL for email links

    # Image Configuration
    IMAGE_BASE_URL: str = "https://www.eaglechair.com"  # Base URL for product images

    # SEO / sharing (keep in sync with VITE_SITE_URL / VITE_MEDIA_BASE_URL)
    # SITE_URL is the canonical public origin used in canonicals, og:url,
    # JSON-LD and the sitemap. MEDIA_BASE_URL is the origin that serves
    # /uploads (share images live in /uploads/og), which can differ from
    # SITE_URL while the new site runs on a staging host.
    SITE_URL: str = "https://www.eaglechair.com"
    MEDIA_BASE_URL: str = "https://joshua.eaglechair.com"
    # Background job that writes per-page HTML shells (_seo/) and share
    # images for crawlers that don't run JavaScript (see seo_prerender.py)
    SEO_PRERENDER_ENABLED: bool = True
    SEO_PRERENDER_INTERVAL_SECONDS: int = 60

    # Barstool "Change the base" on the public site (buttons, customize page,
    # base choice on quotes). Admin barstool screens work either way.
    BARSTOOL_CUSTOMIZER_PUBLIC: bool = False

    # Site analytics
    # Optional MaxMind GeoLite2 City/Country .mmdb file for visitor country /
    # region (needs the geoip2 package). Without it, country comes only from a
    # CDN header (CF-IPCountry etc.) when one is present.
    GEOIP_DB_PATH: Optional[str] = None

    # Admin device sessions: location (city, region, country, network) of
    # each sign-in's public IP via ipinfo.io, looked up when sessions are
    # listed and cached per IP. No local database. A free token raises the
    # unauthenticated limit; lookups are off in tests.
    IP_LOCATION_LOOKUP_ENABLED: bool = True
    IPINFO_TOKEN: Optional[str] = None
    # Weekly traffic digest email to staff (Mondays, UTC)
    ANALYTICS_DIGEST_ENABLED: bool = True
    ANALYTICS_DIGEST_RECIPIENTS: str = ""  # comma-separated; empty = ADMIN_EMAIL
    ANALYTICS_DIGEST_HOUR_UTC: int = 13

    # Time Machine (backend/services/history_service.py): history of admin
    # changes that super admins can revert, kept this many days. Deleted
    # upload images wait in UPLOAD_TRASH_DIR for the same time so restored
    # rows get their pictures back; empty = ".upload-trash" next to uploads/
    HISTORY_ENABLED: bool = True
    HISTORY_RETENTION_DAYS: int = Field(default=30, ge=1, le=365)
    UPLOAD_TRASH_DIR: str = ""

    # Performance Configuration
    ENABLE_CACHE: bool = True
    ENABLE_COMPRESSION: bool = True

    # Testing Configuration
    TESTING: bool = False
    TEST_DATABASE_URL: str = (
        "postgresql+asyncpg://user:password@localhost:5432/eaglechair_test"
    )

    model_config = SettingsConfigDict(
        env_file_encoding="utf-8", case_sensitive=True, extra="ignore"
    )

    @property
    def database_url_sync(self) -> str:
        """Get synchronous database URL for Alembic migrations"""
        return self.DATABASE_URL

    @property
    def database_url_async(self) -> str:
        """Get asynchronous database URL for async database operations"""
        # MySQL uses aiomysql for async operations
        if self.DATABASE_URL.startswith("mysql://"):
            return self.DATABASE_URL.replace("mysql://", "mysql+aiomysql://")
        elif self.DATABASE_URL.startswith("mysql+aiomysql://"):
            return self.DATABASE_URL
        # PostgreSQL uses asyncpg for async operations
        elif "+asyncpg" not in self.DATABASE_URL:
            return self.DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://")
        return self.DATABASE_URL

    @property
    def is_production(self) -> bool:
        """Check if running in production mode"""
        return not self.DEBUG and not self.TESTING

    @property
    def is_production_environment(self) -> bool:
        """ENVIRONMENT names production (independent of DEBUG)"""
        return self.ENVIRONMENT.strip().lower() in ("production", "prod")

    @property
    def docs_enabled(self) -> bool:
        """Swagger/ReDoc/OpenAPI: DEBUG only, and never when ENVIRONMENT=production"""
        return self.DEBUG and not self.is_production_environment

    @model_validator(mode="after")
    def validate_production_environment(self):
        """
        Checks keyed on ENVIRONMENT=production, so DEBUG=true can't bypass them.

        The public default SECRET_KEY raises (anyone could forge tokens). Other
        misconfigurations, including a short key, only log CRITICAL so a deploy
        doesn't take the site down.
        """
        if not self.is_production_environment:
            return self

        default_secret = "your-secret-key-change-this-in-production"
        if self.SECRET_KEY == default_secret:
            raise ValueError(
                "ENVIRONMENT=production requires SECRET_KEY to be set; the default "
                "value is public and would let anyone forge login tokens."
            )

        log = logging.getLogger(__name__)
        if len(self.SECRET_KEY) < 32:
            log.critical(
                "ENVIRONMENT=production with a SECRET_KEY shorter than 32 characters. "
                "Set a longer random value."
            )
        if self.DEBUG:
            log.critical(
                "ENVIRONMENT=production with DEBUG=true: API docs are disabled, but other "
                "debug behaviour is active. Set DEBUG=false."
            )
        if "*" in self.ALLOWED_HOSTS:
            log.critical(
                "ENVIRONMENT=production with ALLOWED_HOSTS containing '*': Host header is "
                "not validated. Set ALLOWED_HOSTS to your domain(s)."
            )
        local_origins = [
            o for o in self.CORS_ORIGINS if "localhost" in o or "127.0.0.1" in o
        ]
        if local_origins:
            log.critical(
                "ENVIRONMENT=production with localhost CORS origins %s. Set CORS_ORIGINS "
                "to your production domain(s).",
                local_origins,
            )
        return self

    @model_validator(mode="after")
    def validate_production_settings(self):
        """
        Validate that production environment is properly configured.

        This validator runs after all fields are set and ensures that:
        - SECRET_KEY is not the default value
        - SECRET_KEY meets minimum length requirements
        - DATABASE_URL is not the default value
        - DEBUG is False
        - Required production variables are set
        """
        if not self.is_production:
            # Skip validation in development/testing
            return self

        errors = []

        # Validate SECRET_KEY
        default_secret = "your-secret-key-change-this-in-production"
        if self.SECRET_KEY == default_secret:
            errors.append(
                "SECRET_KEY must be set via environment variable in production. "
                "Default value is not allowed."
            )
        elif len(self.SECRET_KEY) < 32:
            errors.append(
                f"SECRET_KEY must be at least 32 characters in production. "
                f"Current length: {len(self.SECRET_KEY)}"
            )

        # Validate DATABASE_URL
        default_db_url = "postgresql://postgres:postgres@postgres:5432/eaglechair"
        if self.DATABASE_URL == default_db_url:
            errors.append(
                "DATABASE_URL must be set via environment variable in production. "
                "Default value is not allowed."
            )

        # Validate DEBUG is False
        if self.DEBUG:
            errors.append(
                "DEBUG must be False in production. Set DEBUG=false in environment variables."
            )

        # Validate required production variables
        required_vars = {
            "SMTP_HOST": self.SMTP_HOST,
            "SMTP_USER": self.SMTP_USER,
            "SMTP_PASSWORD": self.SMTP_PASSWORD,
        }

        missing_vars = [var for var, value in required_vars.items() if not value]
        if missing_vars:
            errors.append(
                f"Required production variables are missing: {', '.join(missing_vars)}. "
                "Please set these via environment variables."
            )

        # Validate FORWARDED_ALLOW_IPS is not wildcard
        if self.FORWARDED_ALLOW_IPS == "*":
            errors.append(
                "FORWARDED_ALLOW_IPS should be set to specific proxy IP addresses in production, "
                "not '*' (wildcard). Set FORWARDED_ALLOW_IPS to your proxy IP(s)."
            )

        if errors:
            error_message = "Production environment validation failed:\n" + "\n".join(
                f"  - {err}" for err in errors
            )
            raise ValueError(error_message)

        return self


@lru_cache()
def get_settings() -> Settings:
    """
    Get cached settings instance

    Returns:
        Settings: Application settings singleton
    """
    return Settings()


# Create a global settings instance
settings = get_settings()
