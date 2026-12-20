from ai_core import search_plan as sp


def test_web_only_when_fresh_info_needed():
    assert not sp.needs_web("React랑 Vue 중 관리자 페이지 만들 때 뭐가 나아?")
    assert not sp.needs_web("파이썬 공부 계획 짜줘")
    assert sp.needs_web("요즘 프론트엔드 트렌드 알려줘")
    assert sp.needs_web("React 19 최신 버전 바뀐 점")
    assert sp.needs_web("2026년 AI 뉴스 정리해줘")


def test_simple_questions_skip_rewrite():
    assert sp.is_simple("React랑 Vue 중 관리자 페이지 만들 때 뭐가 나아?")
    assert not sp.is_simple("우리 팀 기술 스택 기반으로 성능 개선 전략 짜줘")
    assert not sp.is_simple("아까 그거 다시 정리해줘", history_len=2)
    assert not sp.is_simple("가" * 100)


def test_lanes():
    assert sp.lanes("React vs Vue", has_docs=False) == ["graph"]
    assert sp.lanes("파란고래 회의 일정 정리해줘", has_docs=True) == ["vector", "graph"]
    assert sp.lanes("최신 React 버전", has_docs=True) == ["vector", "web", "graph"]


def test_trim_llm_lanes():
    assert sp.trim(["vector", "web"], "Spring이랑 Django 비교", has_docs=False) == ["graph"]
    assert sp.trim(["web"], "요즘 뜨는 백엔드 프레임워크", has_docs=False) == ["web", "graph"]


def test_grader_only_when_nothing_found():
    assert not sp.grader_needed(["graph"], "", "")
    assert not sp.grader_needed(["vector", "graph"], "[문서: a.pdf]\n내용", "")
    assert sp.grader_needed(["vector", "web", "graph"], "", "")


def test_llm_mode(monkeypatch):
    monkeypatch.setenv("SEARCH_PLAN", "llm")
    assert not sp.rules_on()


def test_web_for_tech_howto_but_not_private():
    """12/20 사용자 결정: 기술 '왜·어떻게' 질문은 웹 근거를 붙인다. 개인 기록·비밀은 보내지 않는다."""
    assert sp.needs_web("React useEffect가 두 번 실행되는 이유")
    assert sp.needs_web("도커 컨테이너가 바로 꺼지는 원인")
    assert sp.needs_web("git push 안 돼")
    assert not sp.needs_web("회의 중에 졸리면 어떻게 해야 할까")
    assert not sp.needs_web("내 메모에 적은 Docker 설정 왜 안 돼")
    assert not sp.needs_web("비밀번호를 git에 올렸는데 어떻게 해")
    assert not sp.needs_web("React랑 Vue 중 관리자 페이지 만들 때 뭐가 나아?")


def test_why_tech_routes_to_expert_but_not_code_requests():
    assert sp.why_tech("React에서 useEffect가 두 번 도는 이유가 뭐야?")
    assert not sp.why_tech("자바스크립트로 배열 중복 제거하는 방법 알려줘")
    assert not sp.why_tech("파이썬 에러 고치는 코드 짜줘")
    assert not sp.why_tech("회의가 왜 길어졌을까")


def test_web_for_tech_difference_questions():
    """12/20 사용자 결정: 기술 낱말이 있는 차이 질문도 웹 근거."""
    assert sp.needs_web("리스트하고 튜플은 뭐가 다른 거야?")
    assert sp.needs_web("Docker 컨테이너랑 가상머신 차이 설명해줘")
    assert not sp.needs_web("엄마랑 아빠 성격 차이")
    assert not sp.needs_web("내 메모의 리스트랑 튜플 차이")
