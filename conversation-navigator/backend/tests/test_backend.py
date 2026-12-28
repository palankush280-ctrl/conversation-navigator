import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.schemas.topic_schema import Message, TopicNode
from app.services import ai_manager, topic_processor as tp
from app.services.errors import (NavigatorError, PermanentProviderError,
                                 TransientProviderError)
from app.services.gemini_service import GeminiService
from app.services.groq_service import GroqService
from app.utils.text_cleaner import clean_text, shorten

S = get_settings()


# ---- cleaner
def test_clean_and_shorten():
    assert clean_text("a  \r\n\n\n\nb\u00a0 ") == "a\n\nb"
    t = shorten("x" * 1000, 100)
    assert len(t) < 130 and "[...]" in t


# ---- structure
def msgs(*specs):
    return [Message(id=i, role=r, text=t) for i, r, t in specs]


CHAT = msgs(("u1", "user", "What is binary search?"), ("a1", "assistant", "It halves a sorted range."),
            ("u2", "user", "Show ceiling code"), ("a2", "assistant", "Here is code"), ("a2b", "assistant", "Extra note"),
            ("u3", "user", "Explain decorators"), ("a3", "assistant", "They wrap functions."))


def test_pairs_one_per_question():
    orphans, pairs = tp.build_pairs(CHAT)
    assert orphans == [] and [p.id for p in pairs] == ["u1", "u2", "u3"]
    assert pairs[1].message_ids == ["u2", "a2", "a2b"]


def test_identical_consecutive_answer_not_repeated():
    _, pairs = tp.build_pairs(msgs(("u", "user", "q"), ("a", "assistant", "same"), ("b", "assistant", "same")))
    assert pairs[0].message_ids == ["u", "a"]


def test_parse_each_question_once_with_titles():
    _, pairs = tp.build_pairs(CHAT)
    raw = '{"topics":[{"title":"Search","questions":["u1","u2","u2","zzz"]},{"title":"Python","questions":["u3"]}],"question_titles":{"u1":"Binary search basics","u2":"Ceiling code","u3":"Decorators"}}'
    c = tp.Counter()
    out = tp.parse_model_output(raw, pairs, c)
    assert [n.title for n in out] == ["Search", "Python"]
    leaves = out[0].subtopics
    assert [l.title for l in leaves] == ["Binary search basics", "Ceiling code"]
    assert leaves[1].message_ids == ["u2", "a2", "a2b"] and c.dropped == 1


def test_missing_pairs_are_kept_not_lost():
    _, pairs = tp.build_pairs(CHAT)
    out = tp.parse_model_output('{"topics":[{"title":"A","questions":["u1"]}]}', pairs)
    assert out[-1].title == "Other questions" and len(out[-1].subtopics) == 2
    assert out[-1].subtopics[0].title == "Show ceiling code"  # fallback title from the question


def test_parse_rejects_garbage():
    _, pairs = tp.build_pairs(CHAT)
    for bad in ["not json", '{"x":1}', '{"topics":[{"title":"A","questions":["nope"]}]}']:
        with pytest.raises(ValueError):
            tp.parse_model_output(bad, pairs)


def test_nesting_capped_and_chronological():
    _, pairs = tp.build_pairs(CHAT)
    raw = '{"topics":[{"title":"T","questions":["u3"],"subtopics":[{"title":"S","questions":["u1"],"subtopics":[{"title":"X","questions":["u2"]}]}]}]}'
    out = tp.parse_model_output(raw, pairs)
    s = out[0].subtopics[0]
    assert s.title == "S" and {l.message_ids[0] for l in s.subtopics} == {"u1", "u2"}  # deeper level folded in
    assert out[0].subtopics[1].message_ids[0] == "u3"


def test_merge_keeps_same_titled_questions_separate():
    a = [TopicNode(title="G", subtopics=[TopicNode(title="Same", message_ids=["u1"])])]
    b = [TopicNode(title="g", subtopics=[TopicNode(title="Same", message_ids=["u2"])])]
    m = tp.merge_topics(a, b)
    tp.assign_ids(m)
    assert len(m) == 1 and [l.message_ids for l in m[0].subtopics] == [["u1"], ["u2"]]
    assert m[0].subtopics[0].id != m[0].subtopics[1].id and m[0].id == "topic-g"


def test_batches_preserve_order():
    pairs = [tp.Pair(id=f"u{i}", question="x" * 100, answer="y" * 100, message_ids=[f"u{i}"]) for i in range(10)]
    bs = tp.make_batches(pairs, 400)
    assert [p.id for b in bs for p in b] == [p.id for p in pairs] and len(bs) > 1


# ---- manager
class Fake:
    def __init__(self, name, outcomes):
        self.name, self.outcomes, self.calls = name, list(outcomes), 0

    async def complete(self, system, user):
        self.calls += 1
        o = self.outcomes.pop(0)
        if isinstance(o, Exception):
            raise o
        return o


def _factory(fakes):
    return lambda name, s: fakes[name]


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    async def nop(_): pass
    monkeypatch.setattr(ai_manager, "_sleep", nop)


def run(fakes, parse=lambda r: r):
    return asyncio.run(ai_manager.run("s", "u", parse, settings=S, factory=_factory(fakes)))


def test_primary_used_no_fallback():
    g, m = Fake("groq", ["ok"]), Fake("gemini", ["no"])
    assert run({"groq": g, "gemini": m}) == ("ok", "groq") and m.calls == 0


def test_transient_retries_then_fallback():
    g = Fake("groq", [TransientProviderError("429")] * 3)
    m = Fake("gemini", ["ok"])
    assert run({"groq": g, "gemini": m}) == ("ok", "gemini") and g.calls == S.max_retries + 1


def test_malformed_falls_back():
    def parse(r):
        if r == "bad":
            raise ValueError("bad")
        return r
    g, m = Fake("groq", ["bad"] * 3), Fake("gemini", ["good"])
    assert run({"groq": g, "gemini": m}, parse) == ("good", "gemini")


def test_auth_error_does_not_fall_back():
    g, m = Fake("groq", [PermanentProviderError("key", "provider_auth")]), Fake("gemini", ["ok"])
    with pytest.raises(NavigatorError) as e:
        run({"groq": g, "gemini": m})
    assert e.value.code == "provider_auth" and m.calls == 0


def test_both_fail():
    g, m = Fake("groq", [TransientProviderError("x", retryable=False)]), Fake("gemini", [TransientProviderError("y", retryable=False)])
    with pytest.raises(NavigatorError) as e:
        run({"groq": g, "gemini": m})
    assert e.value.code == "providers_failed"


# ---- provider HTTP mapping
def _svc(cls, handler):
    return cls(S.__class__(**{**S.__dict__, "groq_api_key": "k", "gemini_api_key": "k"}), transport=httpx.MockTransport(handler))


def call(svc):
    return asyncio.run(svc.complete("s", "u"))


def test_groq_ok_and_errors():
    ok = _svc(GroqService, lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]}))
    assert call(ok) == "{}"
    with pytest.raises(TransientProviderError):
        call(_svc(GroqService, lambda r: httpx.Response(429, headers={"retry-after": "1"})))
    with pytest.raises(PermanentProviderError):
        call(_svc(GroqService, lambda r: httpx.Response(401)))


def test_gemini_ok_and_errors():
    ok = _svc(GeminiService, lambda r: httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}))
    assert call(ok) == "{}"
    with pytest.raises(TransientProviderError):
        call(_svc(GeminiService, lambda r: httpx.Response(503)))
    with pytest.raises(PermanentProviderError):
        call(_svc(GeminiService, lambda r: httpx.Response(400, text="API key not valid")))


# ---- API
client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok" and "key" not in r.text.lower().replace("keys", "")


def _fake_run(monkeypatch):
    async def fake(system, user, parse, settings=None, factory=None):
        import json, re
        ids = re.findall(r"### \[(\w+)\]", user)
        n = len(re.findall(r"^- ", user.split("QUESTION/ANSWER PAIRS")[0], re.M))
        raw = json.dumps({"topics": [{"title": "Topic A" if n == 0 else "topic a", "questions": ids}],
                          "question_titles": {i: f"Title {i}" for i in ids}})
        return parse(raw), "fake"
    monkeypatch.setattr(ai_manager, "run", fake)


def test_generate_and_update(monkeypatch):
    _fake_run(monkeypatch)
    msgs_ = [{"id": "a1", "role": "user", "text": "hi"}, {"id": "a2", "role": "assistant", "text": "hello"},
             {"id": "a3", "role": "user", "text": "   "}]
    r = client.post("/topics/generate", json={"conversation_id": "c1", "messages": msgs_})
    assert r.status_code == 200, r.text
    j = r.json()
    t = j["topics"][0]
    assert j["provider"] == "fake" and j["message_count"] == 2 and t["id"] == "topic-topic-a"
    assert t["subtopics"][0]["message_ids"] == ["a1", "a2"] and t["subtopics"][0]["title"] == "Title a1"
    # update: a late reply to the last question + a new question
    r2 = client.post("/topics/update", json={"conversation_id": "c1", "existing_topics": j["topics"], "messages": [
        {"id": "a9", "role": "assistant", "text": "late reply"}, {"id": "a4", "role": "user", "text": "more"}]})
    assert r2.status_code == 200, r2.text
    t2 = r2.json()["topics"]
    assert len(t2) == 1 and t2[0]["id"] == t["id"]
    assert [q["message_ids"] for q in t2[0]["subtopics"]] == [["a1", "a2", "a9"], ["a4"]]


def test_api_errors(monkeypatch):
    r = client.post("/topics/generate", json={"conversation_id": "c", "messages": []})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_request"
    r = client.post("/topics/generate", json={"conversation_id": "c", "messages": [
        {"id": "x", "role": "user", "text": "  "}]})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "empty_conversation"
    r = client.post("/topics/generate", json={"conversation_id": "c", "messages": [
        {"id": "x", "role": "user", "text": "a"}, {"id": "x", "role": "user", "text": "b"}]})
    assert r.status_code == 422
