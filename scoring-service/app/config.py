import os


class Settings:
    shared_secret: str = os.environ.get("SCORING_SHARED_SECRET", "")
    # Forge app id (ari:cloud:ecosystem::app/<uuid>) — FIT `aud` must match.
    forge_app_id: str = os.environ.get(
        "FORGE_APP_ID", "ari:cloud:ecosystem::app/1884e717-0ad0-4744-b067-49d3ada0f142"
    )
    # Set to "1" only for local tests with a mock Jira; never in production.
    skip_fit_verification: bool = os.environ.get("SKIP_FIT_VERIFICATION") == "1"
    data_dir: str = os.environ.get("DATA_DIR", "/tmp/constellate-data")
    version: str = "0.1.0"


settings = Settings()
