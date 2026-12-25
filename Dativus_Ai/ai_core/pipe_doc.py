"""파이프라인 그림의 모양 (저장하기 전에 검사). 상자와 선의 뜻은 화면(dativus-frontend/src/utils/pipe.js)이 안다."""
from __future__ import annotations

import json
from typing import Literal

from pydantic import BaseModel, Field, model_validator

Kind = Literal["table", "csv", "filter", "derive", "join", "group", "dedupe", "fill", "select", "save"]


class Node(BaseModel):
    id: str = Field(pattern=r"^n\d{1,6}$")
    kind: Kind
    name: str = Field("", max_length=60)
    x: float = Field(ge=-1e6, le=1e6)
    y: float = Field(ge=-1e6, le=1e6)
    conf: dict = Field(default_factory=dict)


class Edge(BaseModel):
    model_config = {"populate_by_name": True}
    from_: str = Field(alias="from", max_length=8)
    to: str = Field(max_length=8)
    port: Literal["in", "left", "right"] = "in"


class Schedule(BaseModel):
    every: Literal["day", "week", "none"] = "day"
    at: str = Field("06:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    start: str = Field("2026-01-01", pattern=r"^\d{4}-\d{2}-\d{2}$")


class Doc(BaseModel):
    nodes: list[Node] = Field(default_factory=list, max_length=60)
    edges: list[Edge] = Field(default_factory=list, max_length=120)
    schedule: Schedule = Field(default_factory=Schedule)

    @model_validator(mode="after")
    def whole(self):
        ids = {n.id for n in self.nodes}
        if len(ids) != len(self.nodes):
            raise ValueError("상자 번호가 겹쳐요")
        if any(e.from_ not in ids or e.to not in ids for e in self.edges):
            raise ValueError("없는 상자로 가는 선이 있어요")
        if len(json.dumps(self.plain(), ensure_ascii=False)) > 200_000:
            raise ValueError("그림이 너무 커요")
        return self

    def plain(self) -> dict:
        return self.model_dump(by_alias=True)
