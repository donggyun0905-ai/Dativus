"""Dati '찾아줘' 로직 — 진짜 모델 없이 가짜 임베딩으로 확인."""
import numpy as np
from ai_core import screen_find as sf

# 동의어를 같은 축에 두는 가짜 임베딩
_AXES = {"띄워": 9, "열어": 9, "유튜브": 10, "youtube": 10, "탭": 9, "플러그인": 0, "plugin": 0, "확장": 0, "설정": 1, "환경설정": 1, "settings": 1,
         "저장": 2, "save": 2, "검색": 3, "찾아": 4, "어디": 4, "버튼": 4, "안녕": 5, "코드": 6}


def fake_encode(texts):
    out = []
    for t in texts:
        v = np.zeros(48)
        for k, i in _AXES.items():
            if k in t.lower():
                v[i] += 1
        v[16 + sum(map(ord, t)) % 32] += 0.5   # 문장마다 다른 잡음 축
        out.append(v / np.linalg.norm(v))
    return np.array(out)


class FakeLLM:
    def __init__(self, answer):
        self.answer, self.prompts = answer, []

    def invoke(self, prompt):
        self.prompts.append(prompt)
        return type("R", (), {"content": self.answer})()


def setup_function(_):
    sf._cache.clear()


def test_intent():
    assert sf.classify_intent("플러그인 버튼 찾아줘", fake_encode)["find"]
    assert not sf.classify_intent("안녕", fake_encode)["find"]
    assert sf.classify_intent("유튜브 틀어져 있는 웹 띄워줘", fake_encode)["kind"] == "open"
    assert sf.classify_intent("안녕", fake_encode)["kind"] == "chat"


def test_pick_text_strips_ui_words():
    r = sf.pick("플러그인 버튼 찾아줘", "플러그인 버튼", ["새 채팅", "플러그인", "설정"], fake_encode)
    assert r == {"index": 1, "via": "text", "score": 1.0}


def test_pick_by_meaning():
    r = sf.pick("확장 기능 어디야", "확장 기능", ["새 채팅", "Plugins", "설정"], fake_encode)
    assert r["index"] == 1 and r["via"] == "embed"


def test_pick_asks_llm_when_unclear():
    llm = FakeLLM("1")
    r = sf.pick("그거 눌러야 하는 데", "그거", ["새 채팅", "Plugins", "설정"], fake_encode, llm)
    assert r["via"] == "llm" and r["index"] != -1 and llm.prompts


def test_pick_llm_none():
    r = sf.pick("그거", "그거", ["새 채팅", "설정"], fake_encode, FakeLLM("-1"))
    assert r["index"] == -1


def test_pick_skips_sentence_that_quotes_the_words():
    names = ["확장 기능 어디야 라고 물어보면 이렇게 답해요 길고 긴 문장", "새 채팅", "Plugins"]
    r = sf.pick("확장 기능 어디야", "확장 기능", names, fake_encode)
    assert r["index"] == 2
