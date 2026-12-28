"""Provider selection: primary first, bounded retries, fallback only when sensible."""
from __future__ import annotations

import asyncio
import logging
import random
from typing import Awaitable, Callable, TypeVar

from ..config import Settings, get_settings
from .errors import (MalformedResponse, NavigatorError, PermanentProviderError,
                     ProviderNotConfigured, TransientProviderError)
from .gemini_service import GeminiService
from .groq_service import GroqService

log = logging.getLogger("navigator.ai")
T = TypeVar("T")

_CLASSES = {"groq": GroqService, "gemini": GeminiService}


def make_provider(name: str, settings: Settings):
    return _CLASSES[name](settings)


def provider_status(settings: Settings | None = None) -> dict:
    s = settings or get_settings()
    return {"groq": bool(s.groq_api_key), "gemini": bool(s.gemini_api_key),
            "primary": s.primary_provider, "backup": s.backup_provider}


async def _sleep(seconds: float) -> None:  # separate function so tests can patch it
    await asyncio.sleep(seconds)


async def run(system: str, user: str, parse: Callable[[str], T],
              settings: Settings | None = None, factory=make_provider) -> tuple[T, str]:
    """Return (parsed_result, provider_name). `parse` raises ValueError on bad output."""
    s = settings or get_settings()
    order: list[str] = []
    for n in (s.primary_provider, s.backup_provider):
        if n in _CLASSES and n not in order:
            order.append(n)
    if not order:
        raise NavigatorError("PRIMARY_PROVIDER/BACKUP_PROVIDER must be 'groq' or 'gemini'.", "bad_config", 500)

    failures: list[str] = []
    for name in order:
        provider = factory(name, s)
        attempts = s.max_retries + 1
        for attempt in range(1, attempts + 1):
            try:
                raw = await provider.complete(system, user)
                try:
                    return parse(raw), name
                except ValueError as e:
                    raise MalformedResponse(f"{name} returned invalid output: {e}") from e
            except ProviderNotConfigured as e:
                failures.append(str(e))
                break  # try next provider
            except PermanentProviderError as e:
                # Invalid request or bad key: fixing is needed, falling back would hide it.
                raise NavigatorError(str(e), e.code, 502) from e
            except TransientProviderError as e:
                log.warning("%s attempt %d/%d failed: %s", name, attempt, attempts, e)
                if not e.retryable or attempt == attempts:
                    failures.append(f"{name}: {e}")
                    break
                delay = e.retry_after if e.retry_after is not None else min(2 ** (attempt - 1), 8)
                await _sleep(delay + random.uniform(0, 0.25))

    if all("is not set" in f for f in failures):
        raise NavigatorError("No AI provider is configured. Add GROQ_API_KEY and/or GEMINI_API_KEY to backend/.env.",
                             "no_provider_configured", 503)
    raise NavigatorError("All AI providers failed. " + " | ".join(failures)[:400],
                         "providers_failed", 502)
