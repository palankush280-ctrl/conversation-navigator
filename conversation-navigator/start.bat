@echo off
REM Starts the Conversation Navigator backend (Windows). Run setup from README once first.
cd /d "%~dp0backend"
if not exist .venv (
  echo Creating virtual environment...
  python -m venv .venv
  call .venv\Scripts\activate
  pip install -r requirements.txt
) else (
  call .venv\Scripts\activate
)
if not exist .env (
  copy .env.example .env >nul
  echo Created backend\.env - open it and add your GROQ_API_KEY / GEMINI_API_KEY, then run this again.
  notepad .env
  exit /b
)
uvicorn app.main:app --host 127.0.0.1 --port 8000
