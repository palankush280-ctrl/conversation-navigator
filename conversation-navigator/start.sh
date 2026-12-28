#!/usr/bin/env bash
# Starts the Conversation Navigator backend (macOS/Linux).
set -e
cd "$(dirname "$0")/backend"
if [ ! -d .venv ]; then python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt; else . .venv/bin/activate; fi
if [ ! -f .env ]; then cp .env.example .env; echo "Created backend/.env - add your API keys, then run this again."; exit 1; fi
exec uvicorn app.main:app --host 127.0.0.1 --port 8000
