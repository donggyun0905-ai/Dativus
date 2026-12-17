"""진짜 스트리밍 — 답을 다 만든 뒤 흘려보내는 대신, 모델이 쓰는 글자를 바로 보낸다 (순수 함수, 테스트 있음).

지금은 일반 대화(general_agent) 답만 바로 보낸다. 그 경로는 검수(critic)를 건너뛰고,
말투 설정이 기본이면 말투 변환도 건너뛰어서 모델이 쓴 글이 거의 그대로 최종 답이 되기 때문이다.
전문·코딩 답은 검수·재작성이 뒤따라 바뀔 수 있어서 지금처럼 다 만든 뒤 보낸다.

마지막에 최종 답과 보낸 글이 다르면(후처리, 거절 문장 등) 화면 글을 통째로 바꾸라고 알린다([REPLACE]).
"""
from __future__ import annotations

STREAM_NODES = frozenset({"general_agent"})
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
