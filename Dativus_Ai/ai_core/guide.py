"""'뭐 할 수 있어?' — 기능 안내 (모델 없음, 테스트 있음).

작은 모델은 없는 기능을 있다고 말한다. 그래서 할 수 있는 일은 여기 적힌 목록으로만 답한다.
화면 첫 카드(dativus-frontend/src/utils/features.js)와 같은 목록이다. 한쪽을 고치면 다른 쪽도 고친다 (테스트가 확인).
"""
from __future__ import annotations

import re
from typing import NamedTuple


class Feature(NamedTuple):
    icon: str
    title: str
    say: str            # 그대로 보내면 되는 예시
    private: bool = False   # 개인 공간에서만 되는 기능


FEATURES: tuple[Feature, ...] = (
    Feature("✅", "할 일·알림", "내일 3시에 회의 알려줘", True),
    Feature("🌅", "오늘 브리핑", "오늘 브리핑 해줘", True),
    Feature("📅", "내가 한 일 돌아보기", "어제 내가 뭐 했지?", True),
    Feature("⚖️", "둘 중 골라 주기", "React랑 Vue 중 뭐가 나아?"),
    Feature("🗓️", "계획 짜기", "3개월 영어 공부 계획 짜줘"),
    Feature("🧩", "ERD 그리고 봐주기", "회원, 상품, 주문이 있는 쇼핑몰 ERD 그려줘"),
    Feature("🔎", "SQL 봐주기", "이 SQL 봐줘: SELECT * FROM orders WHERE DATE(created_at) = '2026-12-01'"),
    Feature("🚰", "데이터 흐름 봐주기", "주문을 Kafka로 받아서 ClickHouse에 넣을 거야. 문제 없을까?"),
    Feature("⚙️", "설정 파일 봐주기", "acks=1\nenable.auto.commit=true\n이 Kafka 설정 괜찮아?"),
    Feature("🪶", "나만의 도우미", "영어 메일 고쳐 주는 도우미 만들어줘", True),
    Feature("🔗", "링크 요약", "https://ko.wikipedia.org/wiki/파이썬 요약해줘"),
    Feature("📄", "내 문서에 물어보기", "올린 문서 기준으로 핵심만 알려줘"),
    Feature("🎬", "영화·책·노래 추천", "친구랑 볼 영화 추천해줘"),
    Feature("💻", "코드 짜기·오류 풀기", "파이썬으로 파일 이름 한꺼번에 바꾸는 코드 짜줘"),
    Feature("🧮", "날짜·계산", "크리스마스까지 며칠 남았어?"),
)

_YOU = r"(?:(?:너|넌|네가|니가|너는|다티|dati|다티는|비서|여기서?|이거|이\s*앱|dativus)(?:는|가|은|이|로)?\s*)?"
_HELP_RE = re.compile(
    r"^\s*(?:안녕[^\s]*\s*)?" + _YOU + r"(?:"
    r"(?:뭘|뭐|무엇을|무얼|어떤\s*(?:걸|것을|일을?|거))\s*(?:를\s*)?(?:할\s*수|할\s*줄|해\s*줄\s*수|도와\s*줄\s*수)\s*(?:있|아|알)\S*"
    r"|(?:할\s*수\s*있는|할\s*줄\s*아는|되는)\s*(?:게|것|거|일|기능)\S*\s*(?:이\s*)?(?:뭐|뭔|무엇|알려|보여|있)\S*(?:\s*(?:줘|있\S*))?"
    r"|(?:무슨|어떤)\s*기능\S*\s*있\S*"
    r"|기능\s*(?:목록|설명|안내|소개|들?\s*(?:뭐|알려|보여))\S*(?:\s*\S{1,4})?"
    r"|(?:도움말|사용법|help)(?:\s*(?:알려|보여)\s*줘)?"
    r"|어떻게\s*(?:쓰는|사용하는)\s*(?:거|건|것)\S*"
    r")\s*[?.!~]*\s*$", re.I)


def is_help(query: str) -> bool:
    q = query or ""
    return len(q) <= 40 and bool(_HELP_RE.match(q))


def answer(is_private: bool = True) -> str:
    items = [f for f in FEATURES if is_private or not f.private]
    lines = ["이런 일을 할 수 있어요. 따옴표 안의 말을 그대로 보내 보세요.", ""]
    lines += [f"- {f.icon} **{f.title}** — “{f.say}”" for f in items]
    lines += ["", "왼쪽 메뉴에는 직접 그리는 화면도 있어요.", "- **ERD 그리기** — 표를 그리면 SQL이 함께 만들어져요.", "- **하나로 잇기** — ERD 하나에서 나온 파이프라인·검사·대시보드를 함께 보고, 칸 이름을 바꾸면 어디가 깨지는지 미리 보고 함께 고쳐요.", "- **파이프라인 그리기** — 데이터를 가져와 다듬고 저장하는 길을 그리면 파이썬·Airflow·dbt 코드가 만들어져요.", "- **분석용 표 만들기** — 내 ERD를 매출 같은 숫자를 보기 좋은 모양(스타 스키마)으로 바꿔 주고, 답이 같은지 돌려 봐요.", "- **데이터 지킴이** — 데이터가 안 들어오거나 두 번 들어온 날을 찾아 알리는 검사를 고르고, 사고를 내 보며 연습해요.", "- **실시간 연습장** — 주문이 Kafka를 지나가는 길을 바꿔 보고 망가뜨려 보며 배우고, 진짜로 도는 코드를 받아요.", "- **큰 데이터 연습장** — ClickHouse의 저장 순서와 Spark의 나눠 하기를 바꿔 보며, 왜 느린지 눈으로 봐요.", "- **대시보드 만들기** — 내 ERD에서 숫자를 골라 그래프로 보고, 속기 쉬운 그래프를 짚어 줘요. Grafana 파일로 받을 수 있어요.", "- **배포 연습장** — 새 판을 안전하게 내보내는 법과 클라우드(AWS, Terraform)를 돈 들이지 않고 연습하고, 한 달 비용을 셈해요.", "- **SQL 연습장** — 문제를 풀고 채점받거나, 내 ERD에 예시 데이터를 넣어 SQL을 돌려 봐요."]
    if not is_private:
        lines += ["", "내 활동 기록처럼 나만 봐야 하는 것은 '개인 공간'에서 물어봐 주세요."]
    return "\n".join(lines)
