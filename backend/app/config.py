from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    gemini_api_key: str = ""
    database_url: str = ""
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket_name: str = "applify-images"
    r2_endpoint: str = ""

    session_ttl_days: int = 30

    email_mode: str = "dev"
    email_from: str = "noreply@applify.local"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_start_tls: bool = True

    twofa_code_ttl_minutes: int = 10
    
    frontend_origin: str = ""


settings = Settings()