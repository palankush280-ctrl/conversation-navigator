# Conversation Navigator

A Chrome extension that turns long ChatGPT conversations into a navigable outline: **topics → questions → full answers**. Click an entry to jump to that message in the chat.

Personal, single-user MVP. Everything runs on your own machine; AI calls go through a small local backend so API keys never reach the browser.

## Features

- **Hierarchical outline** – topics grouped by AI, with one entry per question (and its full answer) taken directly from the chat, so nothing is repeated or invented.
- **Click to jump** – scrolls to and highlights the message, even in long chats where ChatGPT only mounts a few turns at a time.
- **Search** the outline and answers.
- **Saved locally** – the index is stored in `chrome.storage.local` and restored when you reopen the chat.
- **Incremental updates** – new messages are added without re-indexing the whole chat (auto-update or manual).
- **Resilient AI layer** – Groq first, Gemini fallback; bounded retries; schema validation of model output; the last good index is kept if a refresh fails.

## Architecture

```
ChatGPT page ── content scripts (extract, scroll) ──┐
                                                    ├── Side panel UI ── chrome.storage.local
Local FastAPI (127.0.0.1:8000) <── POST /topics/* ──┘
   ├─ Pydantic validation, batching, merge
   └─ Groq (primary) → Gemini (fallback)
```

| Folder | Purpose |
|---|---|
| `extension/` | Manifest V3 extension: content scripts, side panel, storage |
| `backend/` | FastAPI service, provider manager, validation, tests |
| `dev-tests/` | jsdom end-to-end test (fake model + real backend) |

## Setup

Requirements: Python 3.10+, Chrome, and a free API key from [Groq](https://console.groq.com) and/or [Google AI Studio](https://aistudio.google.com).

**1. Backend**

Windows: double-click `start.bat` (first run creates the venv, installs packages and opens `backend/.env` for your keys).
macOS/Linux: `./start.sh`.

Or manually:
```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                  # then add your keys
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Check http://127.0.0.1:8000/health – it shows which keys are configured (never the keys).

**2. Extension**

1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** → select the `extension/` folder (it must directly contain `manifest.json`).
3. Open a conversation on chatgpt.com, **press F5 once**, then click the extension icon.

## Usage

1. **Scan chat** – scrolls through the chat once so every message is read (needed for long chats).
2. **Generate index** – builds the outline. Expand an entry to read the question and answer; **Jump ↗** scrolls to it.
3. **Update (+N)** appears when new messages arrive (or happens automatically). **Rebuild index** redoes everything. **⟳** re-reads the page if the panel looks stale.

## Configuration (`backend/.env`)

| Variable | Default | Notes |
|---|---|---|
| `GROQ_API_KEY` / `GEMINI_API_KEY` | – | at least one required |
| `PRIMARY_PROVIDER` / `BACKUP_PROVIDER` | `groq` / `gemini` | |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | models get retired – check Groq's docs |
| `GEMINI_MODEL` | `gemini-2.5-flash` | |

## Privacy

- API keys live only in `backend/.env` (git-ignored).
- Chat text is sent to your local backend and then to the AI provider you configured. Nothing else leaves your machine.
- The extension stores the outline **and the message text it points to** in local browser storage so full answers can be shown. No cookies, tokens or credentials are read.

## Known limitations

- ChatGPT's page markup changes often. All selectors are in `extension/content/message-extractor.js`; if extraction breaks, use **Settings → Copy diagnostics** to see what the page contains and adjust them.
- Only messages loaded in the page can be indexed – use **Scan chat** for long conversations.
- Not published on the Chrome Web Store; a public version would need a hosted backend, authentication and per-user limits.

## Tests

```bash
cd backend && python -m pytest -q        # 19 backend tests (validation, fallback, API)

cd dev-tests && npm i jsdom              # extension end-to-end (see file headers)
```

## License

MIT – see `LICENSE`.
