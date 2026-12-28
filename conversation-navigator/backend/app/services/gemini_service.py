"""Google Gemini (generateContent REST) client."""
from __future__ import annotations

import httpx

from ..config import Settings
from .errors import (MalformedResponse, PermanentProviderError,
                     ProviderNotConfigured, TransientProviderError, retry_after, snippet)


class GeminiService:
    name = "gemini"

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.s = settings
        self.transport = transport

    @property
    def configured(self) -> bool:
        return bool(self.s.gemini_api_key)

    async def complete(self, system: str, user: str) -> str:
        if not self.configured:
            raise ProviderNotConfigured("GEMINI_API_KEY is not set in backend/.env")
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
        }
        url = f"{self.s.gemini_base_url}/models/{self.s.gemini_model}:generateContent"
        headers = {"x-goog-api-key": self.s.gemini_api_key}  # header, never in the URL/logs
        try:
            async with httpx.AsyncClient(timeout=self.s.request_timeout, transport=self.transport) as c:
                r = await c.post(url, json=body, headers=headers)
        except (httpx.TimeoutException, httpx.TransportError) as e:
            raise TransientProviderError(f"Gemini network error: {type(e).__name__}") from e

        if r.status_code == 429 or r.status_code >= 500:
            raise TransientProviderError(f"Gemini HTTP {r.status_code}: {snippet(r)}", retry_after=retry_after(r))
        if r.status_code in (401, 403) or (r.status_code == 400 and "API key" in r.text):
            raise PermanentProviderError("Gemini rejected the API key (check GEMINI_API_KEY).", code="provider_auth")
        if r.status_code >= 400:
            raise PermanentProviderError(f"Gemini HTTP {r.status_code}: {snippet(r)}", code="provider_rejected")
        try:
            parts = r.json()["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts)
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise MalformedResponse("Gemini returned no usable content") from e
