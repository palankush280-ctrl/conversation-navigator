from __future__ import annotations

from fastapi import APIRouter

from ..config import get_settings
from ..schemas.topic_schema import GenerateRequest, TopicsResponse, UpdateRequest
from ..services import ai_manager, topic_processor
from ..services.errors import NavigatorError

router = APIRouter(prefix="/topics", tags=["topics"])


def _check_size(n: int) -> None:
    limit = get_settings().max_messages
    if n > limit:
        raise NavigatorError(f"Conversation has {n} messages; the limit is {limit}.", "too_large", 413)


@router.post("/generate", response_model=TopicsResponse)
async def generate(req: GenerateRequest) -> TopicsResponse:
    _check_size(len(req.messages))
    s = get_settings()
    topics, provider, batches, dropped, count = await topic_processor.build_hierarchy(
        req.messages, [], s, ai_manager.run)
    if count == 0:
        raise NavigatorError("The conversation has no text to index.", "empty_conversation", 400)
    return TopicsResponse(conversation_id=req.conversation_id, topics=topics, provider=provider,
                          batches=batches, message_count=count, dropped_references=dropped)


@router.post("/update", response_model=TopicsResponse)
async def update(req: UpdateRequest) -> TopicsResponse:
    _check_size(len(req.messages))
    s = get_settings()
    topics, provider, batches, dropped, count = await topic_processor.build_hierarchy(
        req.messages, req.existing_topics, s, ai_manager.run)
    return TopicsResponse(conversation_id=req.conversation_id, topics=topics, provider=provider,
                          batches=batches, message_count=count, dropped_references=dropped)
