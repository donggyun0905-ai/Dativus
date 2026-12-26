"""데이터 지킴이의 계획 (PostgreSQL dq_plans). 사람과 자료(연습용 가게나 ERD 하나)마다 한 줄: 어느 표에 어떤 검사를 켰나."""
from __future__ import annotations

import json

from database import pg

MAX_PLANS = 300

_DDL = """
CREATE TABLE IF NOT EXISTS dq_plans (
    user_id    TEXT        NOT NULL,
    source     TEXT        NOT NULL,
    doc        JSONB       NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source)
);
"""


def get(user_id: str, source: str) -> dict | None:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT doc FROM dq_plans WHERE user_id = %s AND source = %s", (user_id, source))
        row = cur.fetchone()
        return row["doc"] if row else None


def keep(user_id: str, source: str, doc: dict) -> bool:
    """너무 많으면 저장하지 않고 False"""
    with pg.cursor(_DDL) as cur:
        cur.execute("""
            INSERT INTO dq_plans (user_id, source, doc)
            SELECT %(u)s, %(s)s, %(d)s::jsonb
            WHERE (SELECT count(*) FROM dq_plans WHERE user_id = %(u)s) < %(max)s OR EXISTS (SELECT 1 FROM dq_plans WHERE user_id = %(u)s AND source = %(s)s)
            ON CONFLICT (user_id, source) DO UPDATE SET doc = excluded.doc, updated_at = now()
        """, {"u": user_id, "s": source, "d": json.dumps(doc, ensure_ascii=False), "max": MAX_PLANS})
        return cur.rowcount > 0
