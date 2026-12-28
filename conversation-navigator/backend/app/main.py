"""Conversation Navigator local backend.

Run:  uvicorn app.main:app --host 127.0.0.1 --port 8000
"""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .routes import topics
from .services import ai_manager
from .services.errors import NavigatorError

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Conversation Navigator (local)", version="1.0.0")

# Only the browser extension (and localhost pages) may call this API.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(chrome-extension://[a-z]{32}|http://(127\.0\.0\.1|localhost)(:\d+)?)$",
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.exception_handler(NavigatorError)
async def _navigator_error(_: Request, e: NavigatorError):
    return JSONResponse(status_code=e.status, content={"detail": {"code": e.code, "message": e.message}})


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, e: RequestValidationError):
    first = e.errors()[0] if e.errors() else {}
    loc = ".".join(str(p) for p in first.get("loc", []) if p != "body")
    return JSONResponse(status_code=422, content={"detail": {
        "code": "invalid_request", "message": f"Invalid request: {loc} {first.get('msg', '')}".strip()}})


@app.exception_handler(Exception)
async def _unexpected(_: Request, e: Exception):
    logging.getLogger("navigator").exception("Unhandled error")
    return JSONResponse(status_code=500, content={"detail": {"code": "internal_error", "message": "Unexpected backend error."}})


@app.get("/health")
async def health():
    return {"status": "ok", "providers": ai_manager.provider_status()}


app.include_router(topics.router)
