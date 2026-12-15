"""Dati 화면 도우미: 프롬프트·자르기·정리 (가짜 모델로)."""
import pytest

from ai_core import dati_assist as da


class FakeLLM:
    def __init__(self, out="결과"):
        self.out, self.prompts = out, []

    def invoke(self, prompt):
        self.prompts.append(prompt)
        return type("M", (), {"content": self.out})()


def test_세_가지_작업():
    llm = FakeLLM("- 한 줄")
    r = da.run("summary", "긴 글 " * 10, "", llm)
    assert r == {"task": "summary", "style": None, "result": "- 한 줄", "clipped": False, "check_numbers": False}
    assert "세 줄 요약" in llm.prompts[0]
    da.run("error", "TypeError: x is undefined", "", llm)
    assert "오류" in llm.prompts[1] and "TypeError" in llm.prompts[1]
    da.run("rewrite", "안녕하세요", "영어", llm)
    assert "영어로 번역" in llm.prompts[2]


def test_잘못된_요청은_막는다():
    with pytest.raises(da.AssistError):
        da.build_prompt("hack", "x")
    with pytest.raises(da.AssistError):
        da.build_prompt("summary", "   ")
    with pytest.raises(da.AssistError):
        da.build_prompt("rewrite", "x", "해적말")


def test_긴_글은_앞뒤만():
    text = "앞" * 5000 + "중" * 5000 + "끝" * 5000
    c = da.clip(text)
    assert len(c) <= da.MAX_INPUT + 20
    assert c.startswith("앞") and c.endswith("끝") and "중간 생략" in c
    assert da.run("summary", text, "", FakeLLM())["clipped"] is True


def test_출력_정리():
    assert da.clean_output("```\nhello\n```") == "hello"
    assert da.clean_output("[번역] Hello") == "Hello"
    assert da.clean_output("  그냥 글  ") == "그냥 글"


def test_외부_LLM을_쓰지_않는다():
    import inspect
    src = inspect.getsource(da)
    assert "groq" not in src.lower().replace("groq 등 외부", "").replace("groq로 보내지", "")


class SeqLLM(FakeLLM):
    def __init__(self, outs):
        super().__init__()
        self.outs = list(outs)

    def invoke(self, prompt):
        self.prompts.append(prompt)
        return type("M", (), {"content": self.outs.pop(0)})()


def test_숫자_시각():
    assert da.numbers_in("내일 회의는 세시야") == [3]
    assert da.numbers_in("내일 회의는 세 시입니다") == [3]
    assert da.numbers_in("오후 15시, 2명") == [2, 3]
    assert da.numbers_in("시작 시간") == []
    assert not da.numbers_changed("회의는 세시야", "회의는 3시입니다")
    assert da.numbers_changed("회의는 세시야", "회의는 오후 두 시입니다")


def test_말투_바꾸기에서_숫자가_바뀌면_한번_다시():
    llm = SeqLLM(["회의는 두 시입니다", "회의는 세 시입니다"])
    r = da.run("rewrite", "회의는 세시야", "존댓말", llm)
    assert r["result"] == "회의는 세 시입니다" and r["check_numbers"] is False and len(llm.prompts) == 2
    llm = SeqLLM(["두 시입니다", "14시입니다"])
    r = da.run("rewrite", "세시야", "존댓말", llm)
    assert r["check_numbers"] is True
    llm = SeqLLM(["The meeting is at two"])     # 번역은 검사하지 않는다
    assert da.run("rewrite", "세시야", "영어", llm)["check_numbers"] is False
