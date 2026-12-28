"""Groq (OpenAI-compatible) chat completions client."""
from __future__ import annotations

import httpx

from ..config import Settings
from .errors import (MalformedResponse, PermanentProviderError,
                     ProviderNotConfigured, TransientProviderError, retry_after, snippet)


class GroqService:
    name = "groq"

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.s = settings
        self.transport = transport

    @property
    def configured(self) -> bool:
        return bool(self.s.groq_api_key)

    async def complete(self, system: str, user: str) -> str:
        if not self.configured:
            raise ProviderNotConfigured("GROQ_API_KEY is not set in backend/.env")
        body = {
            "model": self.s.groq_model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0.2,
            "max_tokens": 8192,
            "response_format": {"type": "json_object"},
        }
        if "gpt-oss" in self.s.groq_model:
            body["reasoning_effort"] = "low"  # reasoning model: keep it fast, leave room for the JSON
        headers = {"Authorization": f"Bearer {self.s.groq_api_key}"}
        try:
            async with httpx.AsyncClient(timeout=self.s.request_timeout, transport=self.transport) as c:
                r = await c.post(f"{self.s.groq_base_url}/chat/completions", json=body, headers=headers)
        except (httpx.TimeoutException, httpx.TransportError) as e:
            raise TransientProviderError(f"Groq network error: {type(e).__name__}") from e

        if r.status_code == 429 or r.status_code >= 500:
            raise TransientProviderError(f"Groq HTTP {r.status_code}: {snippet(r)}", retry_after=retry_after(r))
        if r.status_code == 413:  # request too large for this model/quota: fallback, no retry
            raise TransientProviderError("Groq HTTP 413: request too large", retryable=False)
        if r.status_code in (401, 403):
            raise PermanentProviderError("Groq rejected the API key (check GROQ_API_KEY).", code="provider_auth")
        if r.status_code >= 400:
            raise PermanentProviderError(f"Groq HTTP {r.status_code}: {snippet(r)}", code="provider_rejected")
        try:
            return r.json()["choices"][0]["message"]["content"] or ""
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise MalformedResponse("Groq returned an unexpected response shape") from e
