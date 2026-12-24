"""에이전트 카드 — 부서마다 '무엇을 맡는지, 어디서 시작하는지, 어떻게 검수하는지'를 한 칸에 적는다 (순수 자료).

라우터 프롬프트, 그래프 연결(router.py), 검수 방식(critic), 화면 이름이 모두 이 카드를 읽는다.
부서를 추가할 때는 여기 카드 한 칸과 노드 함수를 만들면 된다.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class AgentCard:
    name: str
    label: str            # 화면·로그에 보이는 이름
    does: str             # 라우터가 읽는 설명
    entry: str            # 그래프에서 처음 갈 노드
    review: str           # none | code(코드 블록 규칙) | sourced(찾은 자료를 썼을 때만 LLM 검수)
    semantic: bool = True # 예시 문장 유사도로도 고르는지
    private: bool = False # True면 자료를 외부 LLM으로 보내지 않는다


CARDS: tuple[AgentCard, ...] = (
    AgentCard("general_agent", "일반",
              '단순 인사·안부, 짧은 일상 대화, "X가 뭐야?" 같은 단순 개념 정의',
              entry="conversation_memory", review="none"),
    AgentCard("expert_agent", "전문가",
              "목표설정, 계획수립, 기술 비교·선택, 전략분석, 추천, 사내문서 관련",
              entry="query_rewriter", review="sourced"),
    AgentCard("coding_math_agent", "코딩/수학",
              "코드 작성, 에러 수정, 알고리즘, 수학 계산",
              entry="code_search", review="code"),
    AgentCard("records_agent", "내 기록",
              "사용자가 PC에서 실제로 쓴 앱·사이트·작업 시간 기록을 묻는 질문 (대화 내용이나 파일을 묻는 것은 아님)",
              entry="records_agent", review="none", semantic=False, private=True),
    AgentCard("helper_agent", "비서",
              "사용자의 할 일을 적고, 보여 주고, 정한 시각에 알려 달라는 말",
              entry="helper_agent", review="none", semantic=False, private=True),
    AgentCard("erd_agent", "ERD",
              "데이터베이스 테이블 관계도(ERD)를 그려 달라는 말, CREATE TABLE SQL을 그림으로 바꿔 달라는 말",
              entry="erd_agent", review="none", semantic=False),
    AgentCard("sql_agent", "SQL 봐주기",
              "붙여 넣은 SQL에 틀린 답이 나오거나 느려질 곳이 있는지 봐 달라는 말",
              entry="sql_agent", review="none", semantic=False),
    AgentCard("flow_agent", "데이터 흐름 봐주기",
              "Kafka·Airflow·ClickHouse 등으로 만들려는 데이터 흐름에서 빠진 것을 봐 달라는 말",
              entry="flow_agent", review="none", semantic=False),
    AgentCard("config_agent", "설정 봐주기",
              "붙여 넣은 docker-compose·Kafka 설정·ClickHouse 테이블에 탈이 날 곳이 있는지 봐 달라는 말",
              entry="config_agent", review="none", semantic=False),
)
BY_NAME = {c.name: c for c in CARDS}
NAMES = tuple(BY_NAME)


def card(name: str) -> AgentCard | None:
    return BY_NAME.get(name or "")


def departments_block() -> str:
    return "\n".join(f"- {c.name}: {c.does}" for c in CARDS)


def scores_block(scores: dict) -> str:
    return "\n".join(f"- {c.name}: {scores.get(c.name, 0.0):.2f}" for c in CARDS if c.semantic)


def parse_choice(text: str) -> str:
    """LLM이 고른 이름. 따옴표·마침표가 붙거나 앞뒤에 말이 있어도 이름이 하나면 그 부서로.
    이름이 없거나 여러 개면 일반 대화."""
    found = [n for n in NAMES if n in (text or "").lower()]
    return found[0] if len(found) == 1 else "general_agent"


def entry_points() -> dict[str, str]:
    return {c.name: c.entry for c in CARDS}
