"""진짜 스트리밍 판단 — 모델 없이."""
from types import SimpleNamespace

from ai_core import live_stream as ls


def test_can_stream_only_for_passthrough_persona():
    assert ls.can_stream({})
    assert ls.can_stream({"persona_tone": "친절한", "persona_memo": ""})
    assert not ls.can_stream({"persona_tone": "사극"})
    assert not ls.can_stream({"persona_memo": "반말로"})
    assert not ls.can_stream({"persona_decision_style": "간단하게"})
    assert not ls.can_stream({"force_agent": "expert_agent"})


def test_chunk_text():
    assert ls.chunk_text(SimpleNamespace(content="안녕")) == "안녕"
    assert ls.chunk_text(SimpleNamespace(content=[{"type": "text", "text": "a"}, {"type": "tool_use"}])) == "a"
    assert ls.chunk_text(SimpleNamespace(content=None)) == ""
    assert ls.chunk_text(object()) == ""


def test_relay_only_streams_answer_node_and_replaces_when_final_differs():
    r = ls.TokenRelay()
    assert r.add("supervisor", "general_agent") is None
    assert r.add("general_agent", "안녕") == "안녕"
    assert r.add("general_agent", "하세요") == "하세요"
    assert r.final("안녕하세요") is None          # 같으면 바꿀 것 없음
    assert r.final("안녕하세요!") == "안녕하세요!"  # 후처리로 달라지면 통째로 바꿈
    assert ls.TokenRelay().final("x") is None     # 하나도 안 보냈으면 옛 방식대로


def test_relay_stops_when_rules_leak():
    r2 = ls.TokenRelay(leaks=lambda t: "비밀규칙" in t)
    assert r2.add("general_agent", "보통 답 ") == "보통 답 "
    assert r2.add("general_agent", "비밀규칙" + "가" * ls.LEAK_CHECK_EVERY) is None
    assert r2.stopped
    assert r2.add("general_agent", "더") is None
    assert r2.final("거절 문장") == "거절 문장"


def test_piece_reads_messages_and_custom_text():
    chunk = SimpleNamespace(content="안녕")
    assert ls.piece("messages", (chunk, {"langgraph_node": "general_agent"})) == ("general_agent", "안녕")
    assert ls.piece("custom", {ls.CUSTOM_KEY: "목록", "node": "expert_agent"}) == ("expert_agent", "목록")
    assert ls.piece("custom", {"other": 1}) is None
    assert ls.piece("updates", {"x": {}}) is None
    assert "custom" in ls.STREAM_MODES


def test_emit_outside_graph_does_nothing():
    ls.emit("글")   # 그래프 밖: 오류 없이 넘어간다
    ls.emit("")
