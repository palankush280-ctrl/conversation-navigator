"""Error types shared by the AI provider layer."""
from __future__ import annotations

import httpx


class NavigatorError(Exception):
    """Error that maps to a clean JSON HTTP response."""

    def __init__(self, message: str, code: str = "error", status: int = 500):
        super().__init__(message)
        self.message, self.code, self.status = message, code, status


class ProviderError(Exception):
    pass


class ProviderNotConfigured(ProviderError):
    pass


class TransientProviderError(ProviderError):
    """Rate limit, timeout, 5xx, malformed output: worth retrying and/or falling back."""

    def __init__(self, message: str, retry_after: float | None = None, retryable: bool = True):
        super().__init__(message)
        self.retry_after, self.retryable = retry_after, retryable


class MalformedResponse(TransientProviderError):
    pass


class PermanentProviderError(ProviderError):
    """Bad key / bad request: needs fixing, so no fallback."""

    def __init__(self, message: str, code: str = "provider_rejected"):
        super().__init__(message)
        self.code = code


def retry_after(r: httpx.Response) -> float | None:
    try:
        return min(float(r.headers.get("retry-after", "")), 10.0)
    except ValueError:
        return None


def snippet(r: httpx.Response, n: int = 160) -> str:
    return " ".join(r.text.split())[:n]
