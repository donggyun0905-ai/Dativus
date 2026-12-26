"""파이프라인 그리기의 저장 (PostgreSQL pipe_docs). doc은 상자와 선이고, 코드는 화면이 그때그때 만든다. 모든 조회·수정에 user_id가 들어간다."""
from __future__ import annotations

import json

from database import pg

MAX_DOCS = 100

_DDL = """
CREATE TABLE IF NOT EXISTS pipe_docs (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    TEXT        NOT NULL,
    title      TEXT        NOT NULL,
    doc        JSONB       NOT NULL,
    version    INT         NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pipe_docs_mine ON pipe_docs (user_id, updated_at DESC);
"""
_FULL = "id::text AS id, title, doc, version, extract(epoch FROM updated_at) AS at"


class Full(RuntimeError):
    """저장한 파이프라인이 너무 많다"""


def listing(user_id: str) -> list[dict]:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT id::text AS id, title, jsonb_array_length(doc->'nodes') AS steps, extract(epoch FROM updated_at) AS at FROM pipe_docs WHERE user_id = %s ORDER BY updated_at DESC", (user_id,))
        return [{**r, "at": float(r["at"])} for r in cur.fetchall()]


def flow(user_id: str) -> list[dict]:
    """파이프라인마다 무엇을 읽고 무엇을 채우나 (흐름 그림). 상자의 내용은 표 이름만 꺼낸다"""
    names = "ARRAY(SELECT DISTINCT n->'conf'->>'table' FROM jsonb_array_elements(doc->'nodes') n WHERE n->>'kind' = '{}' AND COALESCE(n->'conf'->>'table', '') <> '')"
    with pg.cursor(_DDL) as cur:
        cur.execute(f"SELECT id::text AS id, title, {names.format('table')} AS reads, {names.format('save')} AS saves, doc->'schedule' AS schedule FROM pipe_docs WHERE user_id = %s ORDER BY updated_at DESC", (user_id,))
        return [dict(r) for r in cur.fetchall()]


def create(user_id: str, title: str, doc: dict) -> dict:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT count(*) AS n FROM pipe_docs WHERE user_id = %s", (user_id,))
        if cur.fetchone()["n"] >= MAX_DOCS:
            raise Full()
        cur.execute(f"INSERT INTO pipe_docs (user_id, title, doc) VALUES (%s, %s, %s) RETURNING {_FULL}", (user_id, title, json.dumps(doc)))
        return _row(cur.fetchone())


def get(user_id: str, doc_id: str) -> dict | None:
    with pg.cursor(_DDL) as cur:
        cur.execute(f"SELECT {_FULL} FROM pipe_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        return _row(cur.fetchone())


def save(user_id: str, doc_id: str, title: str, doc: dict, version: int) -> dict | None:
    """version은 화면이 마지막으로 본 번호. 그사이 다른 창에서 고쳤으면 덮지 않고 {conflict: 지금 것}을 돌려준다."""
    with pg.cursor(_DDL) as cur:
        cur.execute(f"UPDATE pipe_docs SET title = %s, doc = %s, version = version + 1, updated_at = now() WHERE id = %s AND user_id = %s AND version = %s RETURNING {_FULL}", (title, json.dumps(doc), doc_id, user_id, version))
        if row := cur.fetchone():
            return _row(row)
        cur.execute(f"SELECT {_FULL} FROM pipe_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        now = _row(cur.fetchone())
        return {"conflict": now} if now else None


def remove(user_id: str, doc_id: str) -> bool:
    with pg.cursor(_DDL) as cur:
        cur.execute("DELETE FROM pipe_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        return cur.rowcount == 1


def _row(row) -> dict | None:
    return {**row, "at": float(row["at"])} if row else None
