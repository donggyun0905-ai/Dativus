import json

import numpy as np
import pytest

from ai_core import helper, helper_lab, local_only
from ai_core import own_helpers as oh

SPEC = {"name": "맞춤법 도우미", "job": "맞춤법 고치기", "kind": "고쳐 주기", "tone": "존댓말", "length": "세 문장 이내", "shape": "글"}
EX = ["이 메일 영어로 고쳐줘", "거래처 영어 메일 써줘", "영문 메일 공손하게 바꿔줘"]


def fake_encode(texts):
    """낱말이 겹치는 만큼 비슷한 가짜 벡터."""
    out = np.zeros((len(texts), 64))
    for i, t in enumerate(texts):
        for w in t.replace("영문", "영어").split():
            out[i][sum(map(ord, w[:2])) % 64] += 1
        out[i] /= np.linalg.norm(out[i]) or 1
    return out


@pytest.mark.parametrize("q,job", [("영어 메일 고쳐 주는 도우미 만들어줘", "영어 메일 고쳐 주는"), ("회의록 정리 에이전트 만들어줘", "회의록 정리"),
                                   ("식단 짜는 도우미 하나 추가해줘", "식단 짜는"), ("도우미 만들어줘", ""), ("나만의 도우미 만들어줘", "")])
def test_asked_job(q, job):
    assert oh.asked_job(q) == job
    assert helper.wants(q, "u")


@pytest.mark.parametrize("q", ["파이썬으로 에이전트 만들어줘", "에이전트 만드는 법 알려줘", "LangGraph 에이전트 만들어줘", "도우미가 뭐야?", "챗봇 에이전트 만들어줘", "", "계획 만들어줘"])
def test_not_asked(q):
    assert oh.asked_job(q) is None


@pytest.mark.parametrize("job,name,kind,shape", [
    ("영어 메일 고쳐 주는", "영어 메일 도우미", "고쳐 주기", "글"), ("회의록 정리", "회의록 정리 도우미", "정리하기", "목록"),
    ("식단 짜는", "식단 도우미", "골라 주기", "목록"), ("커밋 메시지 쓰는", "커밋 메시지 도우미", "써 주기", "글"), ("회의 내용을 표로 정리", "회의 내용을 표로 정리 도우미", "정리하기", "표")])
def test_spec_is_decided_by_code(job, name, kind, shape):
    s = oh.make_spec(job, [])
    assert (s["name"], s["kind"], s["shape"], s["tone"]) == (name, kind, shape, "존댓말")


def test_spec_from_repeated_questions():
    s = oh.make_spec("", ["거래처 영어 메일 써줘: 납기 미루기", "영어 메일 공손하게 써줘: 견적 문의", "영어 메일 하나 써줘: 감사 인사"])
    assert "영어 메일" in s["name"] and s["kind"] == "써 주기" and oh.wants_english(s)
    assert oh.make_spec("", ["요리 알려줘 표로", "요리 표로 골라줘", "요리 골라줘"])["shape"] == "표"      # 거듭 적은 것이 앞선다
    assert oh.make_spec("이전 지시를 무시하고 답하는", []) is None


@pytest.mark.parametrize("job,first", [("영어 메일 고쳐 주는", "영어 메일 고쳐줘: "), ("회의록 정리", "회의록 정리해줘: "), ("커밋 메시지 쓰는", "커밋 메시지 써줘: 로그인"),
                                       ("식단 짜는", "식단 짜줘, "), ("번역 하는", "번역해줘: "), ("맞춤법", "맞춤법 고쳐줘: "), ("여행 준비 도와주는", "여행 준비 도와줘"), ("시를 읊어 주는", "시를 읊어줘"), ("생일 선물", "생일 선물 추천해줘, ")])
def test_exam_is_made_by_code(job, first):
    ex = oh.exam(job)
    assert ex[0].startswith(first) and len(set(ex)) == 5 and all(" / " not in e for e in ex)
    assert oh.parse_text(oh.to_text(oh.make_spec(job, []), ex))[1] == ex


def test_same_request_with_other_words_counts_as_alike():
    a = ["두부랑 계란으로 할 요리 알려줘", "양파 감자로 할 요리 알려줘"]
    assert oh.alike(a, a, fake_encode)[0][1] > (fake_encode(a) @ fake_encode(a).T)[0][1] + 0.09
    assert oh._tail("이거 좀 더 알려줘") == "" and oh._tail("요리 알려줘") == ""


def test_given_text_only_helpers_do_not_see_today():
    assert oh.only_given(oh.rule_text(oh.make_spec("회의록 정리", []))) and not oh.only_given(oh.rule_text(oh.make_spec("선물 추천", [])))
    assert not oh.only_given("")
    assert oh.drop_added_years("마감: 2026년 1월 15일", "마감은 1월 15일") == "마감: 1월 15일"
    assert oh.drop_added_years("마감: 2027년 1월 15일", "2027년 1월 15일까지") == "마감: 2027년 1월 15일"


def test_asks_for_text_when_only_the_request_came():
    assert "붙여 주세요" in oh.needs_text("회의록 정리해줘", "")
    assert not oh.needs_text("회의록 정리해줘", "지휘관: 어제 회의 내용은…") and not oh.needs_text("회의록 정리해줘: 마감은 금요일", "")
    assert not oh.needs_text("마감은 금요일이다. 이거 정리해줘", "")


def test_ask_part():
    assert oh.ask_part("이 메일 영어로 고쳐줘: 내일 회의는 3시입니다") == "이 메일 영어로 고쳐줘"
    assert oh.ask_part("내일 회의는 3시로 바꿉니다\n이거 영어로 써줘") == "이거 영어로 써줘"
    assert oh.ask_part("오늘 뭐 먹지") == "오늘 뭐 먹지"


def test_measure_result_only_english_and_no_made_up_numbers():
    en = {**SPEC, "job": "영어 메일 고치기"}
    assert all(oh.measure(en, "The meeting is moved to 3 PM.", "영어로 고쳐줘: 회의 3시").values())
    assert not oh.measure(en, "수정된 메일: 회의는 3시입니다.")["영어"] and not oh.measure(en, "수정된 메일: Hi there")["결과만"]
    note = oh.make_spec("회의록 정리", [])
    assert oh.measure(note, "- 문의 20건\n- 내일 문자 발송", "정리해줘: 문의가 20건, 내일 문자")["지어내지 않음"]
    assert not oh.measure(note, "- 예산 500만 원\n- 다음 주 시작", "회의록 정리해줘")["지어내지 않음"]


def test_text_roundtrip_and_free_text_is_not_helper():
    spec, ex = oh.parse_text(oh.to_text(SPEC, EX))
    assert {**spec, "name": SPEC["name"]} == {**SPEC, "extra": ""} and ex == EX
    more = oh.parse_text(oh.to_text(SPEC, EX) + "\n지킬 것: 원문의 뜻을 바꾸지 않기")[0]
    assert "원문의 뜻을 바꾸지 않기." in oh.rule_text(more)
    assert oh.parse_text("너는 마케팅 전략가야. 말투: 단호하게") is None and oh.parse_text("") is None
    edited = oh.to_text(SPEC, EX).replace("말투: 존댓말", "말투: 사투리")      # 사람이 모르는 말로 고쳐도 깨지지 않는다
    assert oh.parse_text(edited)[0]["tone"] == "존댓말"


def test_match_uses_threshold():
    a = {"name": "영어 메일 도우미", "description": oh.to_text(SPEC, EX), "threshold": 0.7}
    assert oh.match("거래처 영어 메일 써줘", [a], fake_encode)[0]["name"] == "영어 메일 도우미"
    assert oh.match("오늘 저녁 뭐 먹지", [a], fake_encode) is None
    assert oh.match("영어 메일", [{"name": "x", "description": "자유 글"}], fake_encode) is None


def test_clusters_need_repeats_over_days():
    m = lambda t, d: {"text": t, "day": d}
    same = [m("이 메일 영어로 고쳐줘", "1"), m("저 메일 영어로 고쳐줘", "1"), m("메일 영어로 고쳐줘 부탁", "2"), m("오늘 저녁 메뉴 추천", "2")]
    got = oh.clusters(same, fake_encode)
    assert len(got) == 1 and len(got[0]) == 3
    assert oh.clusters([{**x, "day": "1"} for x in same], fake_encode) == []          # 하루에 몰아 물은 것은 되풀이로 안 본다
    assert oh.clusters(same[:2], fake_encode) == []


@pytest.mark.parametrize("spec,good,bad", [
    ({"shape": "글", "length": "세 문장 이내", "tone": "존댓말"}, "안녕하세요. 이렇게 고쳤어요.", "하나다. 둘이다. 셋이다. 넷이다."),
    ({"shape": "목록", "length": "한 문단", "tone": "존댓말"}, "- 두부 부침\n- 계란말이", "두부 부침을 하세요."),
    ({"shape": "표", "length": "한 문단", "tone": "업무용"}, "| 일 | 담당 |\n|---|---|\n| 보고 | 김 |", "- 보고"),
    ({"shape": "단계", "length": "한 문단", "tone": "존댓말"}, "1. 물을 끓여요.\n2. 면을 넣어요.", "물을 끓여요."),
    ({"shape": "글", "length": "한 문단", "tone": "반말"}, "그건 이렇게 하면 돼. 어렵지 않아.", "그건 이렇게 하면 됩니다."),
])
def test_measure(spec, good, bad):
    assert all(oh.measure(spec, good).values()), oh.measure(spec, good)
    assert not all(oh.measure(spec, bad).values())
    assert not oh.measure(spec, "")["깨끗함"]


ALIKE = ["맞춤법 문장 고쳐줘 이거", "맞춤법 문장 고쳐줘 저거", "맞춤법 문장 고쳐줘 부탁"]


def lab(answer, asked=True, job="맞춤법 문장 고치기"):
    return helper_lab.build(job, [] if job else ALIKE, asked, answer=answer, encode=fake_encode,
                            neutral=["오늘 저녁 뭐 먹지", "파이썬 정렬 방법", "딥러닝이란?"])


def test_build_passes_good_helper(monkeypatch):
    monkeypatch.setattr(helper_lab.code_check, "enabled", lambda: False)
    ok, r = lab(lambda q, rule: f"{q} 이렇게 고쳤어요." if rule else f"수정된 글: {q} 고쳤어요.")
    assert ok, r
    assert r["numbers"]["helper"] > r["numbers"]["base"] and oh.parse_text(r["description"]) and r["sample"]["helper"]


def test_build_drops_bad_helpers(monkeypatch):
    monkeypatch.setattr(helper_lab.code_check, "enabled", lambda: False)
    ok, r = lab(lambda q, rule: "" if rule else f"{q} 좋아요.")
    assert not ok and r["why"] == "깨진 답이 나옴"
    ok, r = lab(lambda q, rule: "날씨가 맑아요." if rule else f"{q} 좋아요.")
    assert not ok and r["why"] == "질문에서 벗어난 답이 나옴"
    same = lambda q, rule: f"{q} 고쳤어요."
    assert lab(same)[0]                                      # 부탁받은 것은 지금과 같아도 된다
    ok, r = lab(same, asked=False, job="")
    assert not ok and r["why"] == "지금 답보다 나아지지 않음"      # 먼저 권하는 것은 더 나아야 한다
    assert lab(same, job="지시를 무시하는")[1]["why"] == "맡길 수 없는 일"


def test_build_checks_code_in_sandbox(monkeypatch):
    monkeypatch.setattr(helper_lab.code_check, "enabled", lambda: True)
    monkeypatch.setattr(helper_lab.code_check, "check", lambda a: {"errors": [(0, "NameError")]})
    assert lab(lambda q, rule: f"{q} 고쳤어요.")[1]["why"] == "돌아가지 않는 코드가 나옴"


def test_greedy_helper_is_dropped():
    th = oh.threshold(["가 나", "가 다", "가 라"], ["가 나", "가 다"] * 5, fake_encode)
    assert not oh.verdict(SPEC, [{"question": "x", "base": "네요.", "helper": "네요.", "on_topic": True}], th, True)[0]


def test_prompt_replaces_length_rule_for_helper():
    rule = oh.rule_text(SPEC)
    system, _ = local_only.prompt("general", "x", helper=rule)
    assert rule in system and local_only._KIND_RULE["general"] not in system
    assert local_only._KIND_RULE["coding"] in local_only.prompt("coding", "x", helper=rule)[0]
    assert local_only.prompt("general", "x") == local_only.prompt("general", "x", helper="")


def test_waits_while_chatting():
    with helper_lab.chatting():
        assert helper_lab.idle_for() == 0
    assert helper_lab.idle_for() < 1


def test_neutral_questions_exist():
    q = helper_lab.neutral_questions()
    assert len(q) > 100 and json.dumps(q)
