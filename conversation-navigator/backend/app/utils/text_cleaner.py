"""Text normalisation. Keeps message boundaries and code blocks intact."""
import re

_TRAILING_WS = re.compile(r"[ \t]+\n")
_MANY_NEWLINES = re.compile(r"\n{3,}")


def clean_text(text: str) -> str:
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    text = _TRAILING_WS.sub("\n", text)
    text = _MANY_NEWLINES.sub("\n\n", text)
    return text.strip()


def shorten(text: str, limit: int) -> str:
    """Keep the head (70%) and tail (30%) of long text; the middle is elided."""
    if limit <= 0 or len(text) <= limit:
        return text
    head = int(limit * 0.7)
    tail = max(limit - head, 0)
    return f"{text[:head].rstrip()}\n[...]\n{text[len(text) - tail:].lstrip()}" if tail else text[:head]
