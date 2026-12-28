"""Pydantic schemas for the API and for validating model output."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_DEPTH = 3  # main topic + 2 nested levels


class TopicNode(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str | None = None
    title: str
    summary: str | None = None
    message_ids: list[str] = Field(default_factory=list)
    subtopics: list["TopicNode"] = Field(default_factory=list)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = " ".join(str(v).split())
        if not v:
            raise ValueError("title must not be empty")
        return v[:120]

    @field_validator("summary", mode="before")
    @classmethod
    def _summary(cls, v):
        if v is None:
            return None
        v = " ".join(str(v).split())
        return v[:400] or None

    @field_validator("message_ids", "subtopics", mode="before")
    @classmethod
    def _none_to_list(cls, v):
        return [] if v is None else v


TopicNode.model_rebuild()


class Message(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    role: Literal["user", "assistant"]
    text: str


class GenerateRequest(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=200)
    messages: list[Message] = Field(min_length=1, max_length=5000)

    @model_validator(mode="after")
    def _unique_ids(self):
        ids = [m.id for m in self.messages]
        if len(ids) != len(set(ids)):
            raise ValueError("message ids must be unique")
        return self


class UpdateRequest(GenerateRequest):
    existing_topics: list[TopicNode] = Field(default_factory=list)


class TopicsResponse(BaseModel):
    conversation_id: str
    topics: list[TopicNode]
    provider: str
    batches: int
    message_count: int
    dropped_references: int = 0
