"""캔버스 대시보드를 만들 질문인지 고르고, 모델이 만든 차트가 화면에 그릴 수 있는지 본다 (모델 없음, 테스트 있음)."""
import re

# 대시보드는 사용자가 '눈으로 보는 정리'를 바랄 때만 만든다.
_DASHBOARD_KEYWORDS = ['대시보드', '차트', '그래프', '시각화', '한눈에', '비교표', '현황판', '지표', '로드맵']
# 둘 이상을 견주는 질문: "React랑 Vue 중 뭐가 나아?", "A vs B", "A와 B 차이"
# "친구랑 볼 영화 추천해줘", "팀원과 회의 중 뭐가 문제였지"처럼 '랑/과'만 있는 말은 비교가 아니다
_PAIR = r'\S+\s*(랑|이랑|하고|와|과)\s*\S+'
_COMPARE_PICK_RE = re.compile(_PAIR + r'\s*(중|중에|중에서)\s*.{0,20}?(뭐가|뭘|어느|어떤|무엇|누가)')
_PREFER_RE = re.compile(r'나아|낫|나을|좋아|좋을|좋은|추천|골라|고를|선택|유리|어울|맞을까|맞아|맞는|알맞|적합|빨라|쉬워|먼저|(할|쓸|살|배울|고를|갈)까')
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


# 답 글의 구조를 고를 때 쓰는 더 넓은 '계획' 신호 ("공부 계획 알려줘", "4주 로드맵 짜줘")
_PLAN_SHAPE_RE = re.compile(r'(계획|일정|플랜|스케줄|로드맵|커리큘럼)\S*\s*(을|를)?\s*(짜|세워|만들|알려|추천|정리|부탁|줘)'
                            r'|(계획|일정|플랜|스케줄|로드맵|커리큘럼)(을|를)\s[^.?!\n]{1,20}?\s(짜|세워|만들)'   # '로드맵을 분기별 목표로 짜줘' (12/20)
                            r'|단계별|공부 순서|학습 순서')


_DIFF_RE = re.compile(r'차이|다른\s*점|뭐가\s*달라|어떻게\s*달라|다른\s*거')
_PICK_WORDS_RE = re.compile(r'장단점|장점|단점|\bvs\b|VS|Vs|비교')


def asks_difference(query: str) -> bool:
    """'A랑 B 차이가 뭐야?'처럼 무엇이 다른지만 묻는 질문 (어느 쪽이 나은지는 묻지 않음).
    12/20: '리스트랑 튜플 차이가 뭐야?'에 장단점 목록 + '추천: 튜플'이 나왔다."""
    q = query or ""
    return bool(_DIFF_RE.search(q)) and not _PREFER_RE.search(q) and not _PICK_WORDS_RE.search(q)


def answer_shape(query: str) -> str:
    """전문가 답을 어떤 구조로 쓸지: 'compare' / 'plan' / ''(일반 전략·분석)."""
    q = query or ""
    if _PLAN_SHAPE_RE.search(q):
        return "plan"
    if _COMPARE_RE.search(q) or (_COMPARE_PICK_RE.search(q) and _PREFER_RE.search(q)):
        return "compare"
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


_MD_SEP = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")


def _md_cells(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [re.sub(r"\*\*|__|`", "", c).strip() for c in s.split("|")]


def markdown_tables(text: str, title: str = "") -> list[dict]:
    """답 글 안의 마크다운 표를 캔버스 'table' 차트로 바꾼다 (모델 호출 없이, 답과 똑같은 내용)."""
    lines = (text or "").splitlines()
    charts, i = [], 0
    while i + 1 < len(lines):
        if "|" in lines[i] and _MD_SEP.match(lines[i + 1]):
            cols = _md_cells(lines[i])
            # 표 바로 위 짧은 줄(예: "비교 표", "### 일정")을 제목으로
            head = ""
            for j in range(i - 1, max(-1, i - 3), -1):
                t = re.sub(r"^[#>\s*]+|[*:\s]+$", "", lines[j]).strip()
                if t:
                    head = t if len(t) <= 30 else ""
                    break
            rows, k = [], i + 2
            while k < len(lines) and "|" in lines[k] and lines[k].strip():
                cells = _md_cells(lines[k])
                if len(cells) < len(cols):
                    cells += [""] * (len(cols) - len(cells))
                rows.append(cells[:len(cols)])
                k += 1
            chart = {"id": f"chart_{len(charts) + 1}", "chartType": "table",
                     "title": head or title or "표", "columns": cols, "rows": rows}
            if chart_ok(chart):
                charts.append(chart)
            i = k
        else:
            i += 1
    return charts[:4]


_RECO_RE = re.compile(r"추천\s*[:：]\s*\**\s*(.+)")


def recommend_card(text: str) -> list[dict]:
    """답의 '추천: …' 줄이 있으면 '추천' 카드 하나 (없으면 빈 목록)."""
    for line in (text or "").splitlines():
        m = _RECO_RE.search(line.replace("**", ""))
        if m:
            val = re.sub(r"[*_`•]", "", m.group(1)).strip()
            val = re.split(r"(?<=[.!?。])\s|(?<=다\.)", val)[0].strip().rstrip(".")
            if val:
                short = val if len(val) <= 20 else val[:20] + "…"
                return [{"id": "chart_reco", "chartType": "scorecard", "title": "추천",
                         "data": [{"name": "추천", "value": short, "note": val if short != val else ""}]}]
    return []
