"""진짜 스트리밍 — 답을 다 만든 뒤 흘려보내는 대신, 모델이 쓰는 글자를 바로 보낸다 (순수 함수, 테스트 있음).

일반 대화(general_agent)와 전문가 답(expert_agent_react, 폴백 expert_agent)을 바로 보낸다.
말투 설정이 기본이면 말투 변환을 건너뛰고, 전문가 답의 LLM 검수는 찾은 자료를 썼을 때만 돌아서
모델이 쓴 글이 대개 그대로 최종 답이 된다. 검수에서 고쳐 쓰면 끝에 [REPLACE]로 바꾼다.
(12-17 노트북 시험: 비교 질문 첫 글자까지 20초 넘게 걸렸다.) 코딩 답도 바로 보낸다
(서버 3b는 CPU에서 코딩 답 하나에 15~20초라 기다리게 하면 멈춘 것처럼 보인다, 12-18).

마지막에 최종 답과 보낸 글이 다르면(후처리, 거절 문장 등) 화면 글을 통째로 바꾸라고 알린다([REPLACE]).
"""
from __future__ import annotations

STREAM_MODES = ["updates", "messages", "custom"]
CUSTOM_KEY = "live_text"   # 모델 없이 코드가 만든 글을 바로 보낼 때 (custom 스트림, emit)
STREAM_NODES = frozenset({"general_agent", "expert_agent_react", "expert_agent", "coding_math_agent"})
LEAK_CHECK_EVERY = 400   # 글자 수. 이만큼 쌓일 때마다 내부 지시문이 새는지 본다


def can_stream(inputs: dict) -> bool:
    """말투 변환이 그대로 통과하는 설정일 때만 (persona_agent_node의 패스스루 조건과 같다)."""
    tone = (inputs.get("persona_tone") or "친절한").strip()
    memo = (inputs.get("persona_memo") or "").strip()
    style = (inputs.get("persona_decision_style") or "").strip()
    return tone == "친절한" and not memo and style != "간단하게" and not inputs.get("force_agent")


def chunk_text(chunk) -> str:
    """LangChain 메시지 조각에서 글자만. 도구 호출 조각 등은 빈 문자열."""
    content = getattr(chunk, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):   # 일부 모델은 [{"type": "text", "text": ...}]
        return "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


def emit(text: str, node: str = "expert_agent") -> None:
    """노드 안에서 코드가 만든 글을 바로 화면에 보낸다 (예: 비교 답의 장단점 목록을 추천보다 먼저).
    그래프 밖(시험 등)에서 부르면 아무 일도 하지 않는다."""
    if not text:
        return
    try:
        from langgraph.config import get_stream_writer
        get_stream_writer()({CUSTOM_KEY: text, "node": node})
    except Exception:  # noqa: BLE001 - 스트림이 없으면 다 만든 뒤 한 번에 나간다
        pass


def piece(mode: str, payload) -> tuple[str, str] | None:
    """astream(stream_mode=STREAM_MODES)의 한 조각 → (노드, 글자). 글자 조각이 아니면 None."""
    if mode == "messages":
        chunk, meta = payload
        return (meta or {}).get("langgraph_node", ""), chunk_text(chunk)
    if mode == "custom" and isinstance(payload, dict) and CUSTOM_KEY in payload:
        return payload.get("node", ""), str(payload[CUSTOM_KEY])
    return None


class TokenRelay:
    """노드에서 나온 글자 조각을 받아 화면으로 보낼지 정한다."""

    def __init__(self, leaks=None):
        self.sent = ""          # 화면에 보낸 글 전체
        self.stopped = False    # 새는 게 보여 더 보내지 않음
        self._leaks = leaks     # (text) -> bool. 내부 지시문이 들어 있으면 True
        self._checked = 0

    @property
    def streamed(self) -> bool:
        return bool(self.sent)

    def add(self, node: str, text: str) -> str | None:
        """보낼 글자를 돌려준다. 안 보내면 None."""
        if self.stopped or node not in STREAM_NODES or not text:
            return None
        candidate = self.sent + text
        if self._leaks and len(candidate) - self._checked >= LEAK_CHECK_EVERY:
            self._checked = len(candidate)
            if self._leaks(candidate):
                self.stopped = True
                return None
        self.sent = candidate
        return text

    def final(self, final_text: str) -> str | None:
        """최종 답이 보낸 글과 다르면 바꿀 글을, 같으면 None."""
        if not self.streamed:
            return None
        if self.stopped or final_text.strip() != self.sent.strip():
            return final_text
        return None
