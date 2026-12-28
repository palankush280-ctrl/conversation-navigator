"""Backend configuration. Secrets come only from environment variables / .env."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

_ENV_PATH = Path(__file__).resolve().parent.parent / ".env"


@dataclass(frozen=True)
class Settings:
    groq_api_key: str
    gemini_api_key: str
    primary_provider: str
    backup_provider: str
    groq_model: str
    gemini_model: str
    groq_base_url: str
    gemini_base_url: str
    request_timeout: float
    max_retries: int
    batch_char_budget: int
    user_msg_chars: int
    assistant_msg_chars: int
    max_messages: int


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def get_settings() -> Settings:
    """Read settings fresh on every call (cheap; keeps tests simple)."""
    load_dotenv(_ENV_PATH, override=False)
    env = os.environ.get
    return Settings(
        groq_api_key=env("GROQ_API_KEY", "").strip(),
        gemini_api_key=env("GEMINI_API_KEY", "").strip(),
        primary_provider=env("PRIMARY_PROVIDER", "groq").strip().lower(),
        backup_provider=env("BACKUP_PROVIDER", "gemini").strip().lower(),
        groq_model=env("GROQ_MODEL", "openai/gpt-oss-120b").strip(),
        gemini_model=env("GEMINI_MODEL", "gemini-3.5-flash-lite").strip(),
        groq_base_url=env("GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/"),
        gemini_base_url=env(
            "GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta"
        ).rstrip("/"),
        request_timeout=float(env("REQUEST_TIMEOUT", "60")),
        max_retries=_int("MAX_RETRIES", 2),
        batch_char_budget=_int("BATCH_CHAR_BUDGET", 14000),
        user_msg_chars=_int("USER_MSG_CHARS", 800),
        assistant_msg_chars=_int("ASSISTANT_MSG_CHARS", 600),
        max_messages=_int("MAX_MESSAGES", 1500),
    )
