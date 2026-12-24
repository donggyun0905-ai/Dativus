import json

import pytest

from ai_core import local_only
from ai_core import training_data as td

NO = lambda q: False


@pytest.mark.parametrize("text,label", [
    ("메일은 hong.gil@example.com 이야", "이메일"), ("번호 010-1234-5678로", "전화번호"), ("01012345678", "전화번호"), ("02-123-4567", "전화번호"),
    ("990101-1234567", "주민등록번호"), ("1234-5678-9012-3456", "카드 번호"), ("계좌는 110-234-567890", "계좌 번호"),
    ("비밀번호는 qwer1234!", "비밀번호·키"), ("비번: abcd12", "비밀번호·키"), ("API_KEY=abcdEFGH1234", "비밀번호·키"), ("gsk_abcdEFGH12345678", "비밀번호·키"),
    ("ghp_abcdEFGH12345678abcd", "비밀번호·키"), ("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b", "비밀번호·키"), ("192.168.0.17로 접속", "IP 주소"),
    ("서울시 강남구 테헤란로 123", "집 주소")])
def test_secrets_found(text, label):
    assert label in td.secrets(text)


@pytest.mark.parametrize("text", [
    "비밀번호를 안전하게 저장하는 방법", "토큰이 뭐야?", "JWT token 만료 처리", "2026-12-24에 만나요", "가격은 12,000원이고 3개 남았어요", "127.0.0.1에서 돌려요",
    "버전 3.11.2를 쓰세요", "RecursiveCharacterTextSplitterWithOverlap 클래스", "for i in range(1000000):", "https://ko.wikipedia.org/wiki/파이썬", "정답은 1591이에요.", ""])
def test_ordinary_text_is_not_secret(text):
    assert td.secrets(text) == [], td.secrets(text)


def test_phone_is_not_called_account():
    assert td.secrets("010-1234-5678") == ["전화번호"]


def test_usable():
    ok = "딥러닝은 신경망을 여러 층 쌓아 배우는 방법이에요."
    assert td.usable("딥러닝이란?", ok, NO)
    assert not td.usable("딥러닝이란?", ok, lambda q: True)                         # 코드가 쓴 답
    assert not td.usable("어제 내가 뭐 했지?", "어제 기록은 모두 3시간이에요.", NO)       # 개인 기록
    assert not td.usable("할 일 보여줘", "할 일 2개예요. 병원 가기", NO)
    assert not td.usable("이거 어떻게 해?", "💬 무엇에 대한 질문인가요?", NO)
    assert not td.usable("딥러닝이란? [추가 정보: 개념]", ok, NO) and not td.usable("딥러닝이란?", "네.", NO)


def test_clean_answer():
    assert td.clean_answer("- 가격은 그대로다. [1]\n\n> 🪶 회의록 정리 도우미 방식으로 답했어요") == "- 가격은 그대로다."


def test_pick_order_and_duplicates():
    r = lambda i, q, vote=None, a="이렇게 하면 됩니다. 어렵지 않아요.": {"id": i, "question": q, "answer": a, "vote": vote}
    got = td.pick([r("1", "보통 질문이야"), r("2", "좋은 질문이야", True), r("3", "나쁜 질문이야", False), r("4", "보통 질문이야"), r("5", "메일 a@b.com 고쳐줘")], NO)
    assert [g["id"] for g in got] == ["3", "2", "1", "5"] and got[-1]["secrets"] == ["이메일"]


def test_check_blocks_secret_until_confirmed():
    assert td.check("질문이야", "a@b.com 이에요", False)[1] == ["이메일"]
    assert td.check("질문이야", "a@b.com 이에요", True)[0] == ""
    assert td.check("질문이야", " ", True)[0] and td.check("q" * 3000, "답이야", True)[0]
    assert "a@b.com" not in td.check("질문이야", "a@b.com 이에요", False)[0]            # 값을 되풀이하지 않는다


def test_jsonl_matches_real_prompt():
    line = json.loads(td.to_jsonl([{"question": "딥러닝이란?", "answer": "여러 줄\n답"}], local_only._BASE))
    system, user = local_only.prompt("general", "딥러닝이란?")
    assert system.startswith(line["messages"][0]["content"]) and line["messages"][1]["content"] == user
    assert line["messages"][2] == {"role": "assistant", "content": "여러 줄\n답"}
