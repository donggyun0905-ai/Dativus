"""SQL 연습장의 기록 (PostgreSQL sql_practice). 문제마다 한 줄: 마지막에 쓴 SQL, 몇 번 해 봤나, 언제 풀었나, 정답을 먼저 봤나."""
from __future__ import annotations

from database import pg

MAX_ROWS = 2000

_DDL = """
CREATE TABLE IF NOT EXISTS sql_practice (
    user_id    TEXT        NOT NULL,
    problem_id TEXT        NOT NULL,
    sql        TEXT        NOT NULL,
    tries      INT         NOT NULL DEFAULT 1,
    peeked     BOOLEAN     NOT NULL DEFAULT false,
    solved_at  TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, problem_id)
);
"""


def listing(user_id: str) -> list[dict]:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT problem_id AS id, sql, tries, peeked, solved_at IS NOT NULL AS solved FROM sql_practice WHERE user_id = %s ORDER BY updated_at DESC LIMIT %s", (user_id, MAX_ROWS))
        return [dict(r) for r in cur.fetchall()]


def keep(user_id: str, problem_id: str, sql: str, ok: bool, peeked: bool) -> None:
    """한 번 풀었으면 나중에 틀려도 푼 것으로 남고, 풀고 나서 정답을 본 것은 '먼저 봤다'로 치지 않는다."""
    with pg.cursor(_DDL) as cur:
        cur.execute("""
            INSERT INTO sql_practice AS p (user_id, problem_id, sql, peeked, solved_at)
            SELECT %(u)s, %(p)s, %(s)s, %(k)s, CASE WHEN %(ok)s THEN now() END
            WHERE (SELECT count(*) FROM sql_practice WHERE user_id = %(u)s) < %(max)s OR EXISTS (SELECT 1 FROM sql_practice WHERE user_id = %(u)s AND problem_id = %(p)s)
            ON CONFLICT (user_id, problem_id) DO UPDATE SET sql = excluded.sql, tries = p.tries + 1, updated_at = now(),
                peeked = p.peeked OR (excluded.peeked AND p.solved_at IS NULL), solved_at = COALESCE(p.solved_at, excluded.solved_at)
        """, {"u": user_id, "p": problem_id, "s": sql, "k": peeked, "ok": ok, "max": MAX_ROWS})
