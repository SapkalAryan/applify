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
    email_from: str = "noreply@applify.local"


settings = Settings()