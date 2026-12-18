"""캔버스 대시보드를 만들 질문인지 고르고, 모델이 만든 차트가 화면에 그릴 수 있는지 본다 (모델 없음, 테스트 있음)."""
import re

# 대시보드는 사용자가 '눈으로 보는 정리'를 바랄 때만 만든다.
_DASHBOARD_KEYWORDS = ['대시보드', '차트', '그래프', '시각화', '한눈에', '비교표', '현황판', '지표', '로드맵']
# 둘 이상을 견주는 질문: "React랑 Vue 중 뭐가 나아?", "A vs B", "A와 B 차이"
# "친구랑 볼 영화 추천해줘", "팀원과 회의 중 뭐가 문제였지"처럼 '랑/과'만 있는 말은 비교가 아니다
_PAIR = r'\S+\s*(랑|이랑|하고|와|과)\s*\S+'
_COMPARE_PICK_RE = re.compile(_PAIR + r'\s*(중|중에|중에서)\s*.{0,20}?(뭐가|뭘|어느|어떤|무엇|누가)')
_PREFER_RE = re.compile(r'나아|낫|좋아|좋을|좋은|추천|골라|고를|선택|유리|어울|맞을까|빨라|쉬워|먼저|(할|쓸|살|배울|고를|갈)까')
_COMPARE_RE = re.compile(_PAIR + r'\s*(의\s*)?(비교|차이|장단점)'
                         r'|\S+\s*(vs\.?|VS|Vs)\s*\S+'
                         r'|비교해|차이점|장단점')
# 계획·일정을 세워 달라는 질문: 단계별 표가 도움이 된다
_PLAN_RE = re.compile(r'((계획|일정|플랜|스케줄)\S*\s*(짜|세워|만들))|커리큘럼|단계별|공부 순서|학습 순서')


def dashboard_kind(query: str) -> str:
    """대시보드를 만들 질문인지: 'ask'(직접 요청) / 'compare' / 'plan' / ''(만들지 않음)."""
    q = query or ""
    if any(kw in q for kw in _DASHBOARD_KEYWORDS):
        return "ask"
    if _COMPARE_RE.search(q) or (_COMPARE_PICK_RE.search(q) and _PREFER_RE.search(q)):
        return "compare"
    if _PLAN_RE.search(q):
        return "plan"
    return ""


def chart_ok(chart) -> bool:
    """화면이 그릴 수 있는 차트인지. 표는 칸 수가 맞는 줄만 남긴다."""
    if not isinstance(chart, dict) or not chart.get("chartType"):
        return False
    if chart["chartType"] == "table" and "rows" in chart:
        cols = chart.get("columns") or []
        rows = [r for r in (chart.get("rows") or []) if isinstance(r, list) and len(r) == len(cols)]
        if len(cols) < 2 or not rows:
            return False
        chart["rows"] = [[str(c) for c in r] for r in rows]
        chart.setdefault("data", [])
        return True
    return isinstance(chart.get("data"), list) and bool(chart["data"])
