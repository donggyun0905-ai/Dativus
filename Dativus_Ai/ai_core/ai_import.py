"""
다른 AI와 나눈 대화를 Dati의 기억으로 가져온다 (P5).

지원하는 내보내기 파일
- ChatGPT : 설정 → 데이터 제어 → 데이터 내보내기 → 받은 zip (안의 conversations.json)
- Claude  : 설정 → 개인정보 → 데이터 내보내기 → 받은 zip (안의 conversations.json)
- 위 zip에서 꺼낸 conversations.json 하나만 올려도 된다.

이 모듈은 파일을 읽어 대화 목록으로 바꾸는 순수한 부분만 맡는다 (DB나 모델을 부르지 않음).
저장은 run_import()가 넘겨받은 함수들로 한다. 그래서 브로커·Chroma·LLM 없이 테스트할 수 있다.

내용은 이 서버 밖으로 나가지 않는다. 사실 뽑기는 로컬 LLM(qwen)만 쓴다.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Iterable

MAX_JSON_BYTES = 400 * 1024 * 1024   # conversations.json 하나의 최대 크기
TURN_CHARS = 2000                    # 한 발화에서 보관할 최대 글자 수
CHUNK_CHARS = 1200                   # 검색용 조각 크기 (대략)


class ImportFormatError(ValueError):
    pass


@dataclass
class Turn:
    role: str          # "user" | "ai"
    text: str
    ts: float | None = None


@dataclass
class Conversation:
    source: str        # "chatgpt" | "claude"
    conv_id: str
    title: str
    created: float | None
    turns: list[Turn] = field(default_factory=list)

    def exchanges(self) -> list[tuple[Turn, Turn | None]]:
        """(사용자 말, 그 뒤 AI 답) 쌍. 사용자가 연달아 말하면 합친다."""
        out: list[tuple[Turn, Turn | None]] = []
        for t in self.turns:
            if t.role == "user":
                if out and out[-1][1] is None:
                    u = out[-1][0]
                    out[-1] = (Turn("user", f"{u.text}\n{t.text}", u.ts), None)
                else:
                    out.append((Turn("user", t.text, t.ts), None))
            elif out and out[-1][1] is None:
                out[-1] = (out[-1][0], Turn("ai", t.text, t.ts))
            elif out:
                a = out[-1][1]
                out[-1] = (out[-1][0], Turn("ai", f"{a.text}\n{t.text}", a.ts))
        return out


# ── 시간 ─────────────────────────────────────────────────────────
def _ts(v) -> float | None:
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        s = str(v).replace("Z", "+00:00")
        return datetime.fromisoformat(s).timestamp()
    except ValueError:
        return None


def _clean(text: str) -> str:
    text = (text or "").replace("\r\n", "\n").strip()
    return text[:TURN_CHARS]


# ── ChatGPT ──────────────────────────────────────────────────────
def _chatgpt_text(message: dict) -> str:
    content = message.get("content") or {}
    ctype = content.get("content_type")
    if ctype not in (None, "text", "multimodal_text"):
        return ""   # 코드 실행 결과, 검색 결과, 이미지 설명 등은 뺀다
    parts = content.get("parts") or []
    texts = [p for p in parts if isinstance(p, str)]
    texts += [p.get("text", "") for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str)]
    return "\n".join(t for t in texts if t.strip())


def _chatgpt_conversation(conv: dict) -> Conversation:
    mapping = conv.get("mapping") or {}
    # 사용자가 마지막으로 본 가지(current_node)에서 뿌리까지 거슬러 올라간다. 고쳐 쓴 옛 가지는 버린다.
    node_id = conv.get("current_node")
    if node_id not in mapping:
        # current_node가 없으면 자식이 없는 노드 중 가장 늦은 것
        leaves = [k for k, n in mapping.items() if not n.get("children")]
        node_id = max(leaves, key=lambda k: ((mapping[k].get("message") or {}).get("create_time") or 0), default=None)
    chain = []
    seen = set()
    while node_id and node_id in mapping and node_id not in seen:
        seen.add(node_id)
        chain.append(mapping[node_id])
        node_id = mapping[node_id].get("parent")
    turns = []
    for node in reversed(chain):
        msg = node.get("message") or {}
        role = (msg.get("author") or {}).get("role")
        if role not in ("user", "assistant"):
            continue
        if (msg.get("metadata") or {}).get("is_visually_hidden_from_conversation"):
            continue
        text = _clean(_chatgpt_text(msg))
        if text:
            turns.append(Turn("user" if role == "user" else "ai", text, _ts(msg.get("create_time"))))
    return Conversation(
        source="chatgpt",
        conv_id=str(conv.get("conversation_id") or conv.get("id") or ""),
        title=(conv.get("title") or "").strip(),
        created=_ts(conv.get("create_time")),
        turns=turns,
    )


# ── Claude ───────────────────────────────────────────────────────
def _claude_text(msg: dict) -> str:
    content = msg.get("content")
    if isinstance(content, list) and content:
        texts = [c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text"]
        joined = "\n".join(t for t in texts if t and t.strip())
        if joined:
            return joined
    return msg.get("text") or ""


def _claude_conversation(conv: dict) -> Conversation:
    turns = []
    for m in conv.get("chat_messages") or []:
        sender = m.get("sender")
        if sender not in ("human", "assistant"):
            continue
        text = _clean(_claude_text(m))
        if text:
            turns.append(Turn("user" if sender == "human" else "ai", text, _ts(m.get("created_at"))))
    return Conversation(
        source="claude",
        conv_id=str(conv.get("uuid") or ""),
        title=(conv.get("name") or "").strip(),
        created=_ts(conv.get("created_at")),
        turns=turns,
    )


# ── 판별 ─────────────────────────────────────────────────────────
def detect_source(data) -> str:
    if not isinstance(data, list) or not data:
        raise ImportFormatError("대화 목록이 비어 있거나 형식이 달라요.")
    sample = next((c for c in data[:20] if isinstance(c, dict)), {})
    if "mapping" in sample:
        return "chatgpt"
    if "chat_messages" in sample:
        return "claude"
    raise ImportFormatError("ChatGPT나 Claude 내보내기 파일이 아닌 것 같아요.")


def parse_conversations(data) -> list[Conversation]:
    source = detect_source(data)
    parse = _chatgpt_conversation if source == "chatgpt" else _claude_conversation
    out = []
    for conv in data:
        if not isinstance(conv, dict):
            continue
        c = parse(conv)
        if c.turns and any(t.role == "user" for t in c.turns):
            out.append(c)
    return out


def load_export(filename: str, raw: bytes | io.IOBase) -> list[Conversation]:
    """zip 또는 conversations.json을 읽는다."""
    fh = io.BytesIO(raw) if isinstance(raw, (bytes, bytearray)) else raw
    head = fh.read(4)
    fh.seek(0)
    if head[:2] == b"PK":
        try:
            zf = zipfile.ZipFile(fh)
        except zipfile.BadZipFile as e:
            raise ImportFormatError("zip 파일을 열 수 없어요.") from e
        names = [n for n in zf.namelist() if n.rsplit("/", 1)[-1] == "conversations.json"]
        if not names:
            raise ImportFormatError("zip 안에 conversations.json이 없어요.")
        info = zf.getinfo(min(names, key=len))
        if info.file_size > MAX_JSON_BYTES:
            raise ImportFormatError("conversations.json이 너무 커요.")
        body = zf.read(info)
    else:
        body = fh.read(MAX_JSON_BYTES + 1)
        if len(body) > MAX_JSON_BYTES:
            raise ImportFormatError("파일이 너무 커요.")
    try:
        data = json.loads(body.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ImportFormatError("JSON을 읽을 수 없어요.") from e
    return parse_conversations(data)


# ── 저장용 조각 ──────────────────────────────────────────────────
def chunk_id(workspace_id: str, c: Conversation, idx: int) -> str:
    """같은 파일을 다시 올려도 같은 id → 덮어쓰기라서 중복이 안 생긴다."""
    h = hashlib.sha256(f"{workspace_id}|{c.source}|{c.conv_id}|{idx}".encode()).hexdigest()[:32]
    return f"imp-{h}"


def chunks(c: Conversation, size: int = CHUNK_CHARS) -> list[str]:
    """대화를 검색용 조각으로 나눈다. 각 조각 맨 앞에 출처와 제목을 붙인다."""
    label = {"chatgpt": "ChatGPT", "claude": "Claude"}.get(c.source, c.source)
    day = datetime.fromtimestamp(c.created).strftime("%Y-%m-%d") if c.created else ""
    head = f"[{label}와 나눈 대화{(' · ' + day) if day else ''}] {c.title}".strip()
    out, cur = [], ""
    for u, a in c.exchanges():
        piece = f"사용자: {u.text}" + (f"\n{label}: {a.text}" if a else "")
        if cur and len(cur) + len(piece) > size:
            out.append(f"{head}\n{cur}")
            cur = ""
        cur = (cur + "\n" + piece).strip() if cur else piece
        while len(cur) > size * 2:   # 아주 긴 한 턴은 잘라서 넣는다
            out.append(f"{head}\n{cur[:size * 2]}")
            cur = cur[size * 2:]
    if cur:
        out.append(f"{head}\n{cur}")
    return out


_SKIP_FACT_RE = re.compile(r"^(?:\s*(?:```|import |def |class |SELECT |<\w+))", re.I)


def fact_episodes(convs: Iterable[Conversation], limit: int) -> list[dict]:
    """사실 뽑기에 쓸 턴을 고른다. 사용자 말이 짧고 자기 이야기일수록 앞에 둔다.
    코드나 긴 붙여넣기는 사람에 대한 사실이 거의 없어서 뺀다. 최근 것 우선."""
    eps = []
    for c in convs:
        for u, a in c.exchanges():
            text = u.text.strip()
            if not text or len(text) > 600 or _SKIP_FACT_RE.match(text):
                continue
            ts = u.ts or c.created or 0
            core = bool(re.search(r"(?:나는|저는|내가|제가|my |i am|i'm|좋아|싫어|선호|결정)", text, re.I))
            eps.append({
                "user": text[:400],
                "ai": (a.text if a else "")[:400],
                "kind": "core" if core else "casual",
                "ts_ms": int(ts * 1000),
            })
    eps.sort(key=lambda e: (e["kind"] == "core", e["ts_ms"]), reverse=True)
    return eps[:limit]


@dataclass
class ImportStats:
    source: str = ""
    conversations: int = 0
    exchanges: int = 0
    chunks: int = 0
    published: int = 0
    facts: int = 0


def run_import(
    workspace_id: str,
    convs: list[Conversation],
    *,
    store_chunks: Callable[[list[str], list[str], list[dict]], None],
    publish: Callable[[dict, str], bool] | None = None,
    extract_facts: Callable[[list[dict]], int] | None = None,
    fact_limit: int = 200,
    progress: Callable[[str, int, int], None] | None = None,
    batch: int = 64,
) -> ImportStats:
    """대화들을 기억에 넣는다.
    ① 검색용 조각 → store_chunks(ids, docs, metas)  (Chroma)
    ② 턴 하나하나 → publish(episode, agent)       (Brain_Data, 켜져 있을 때)
    ③ 사용자에 대한 사실 → extract_facts(episodes)  (로컬 LLM)"""
    st = ImportStats(source=convs[0].source if convs else "", conversations=len(convs))
    ids, docs, metas = [], [], []
    total = len(convs)

    def flush():
        if ids:
            store_chunks(list(ids), list(docs), list(metas))
            st.chunks += len(ids)
            ids.clear(); docs.clear(); metas.clear()

    for n, c in enumerate(convs, 1):
        for i, text in enumerate(chunks(c)):
            ids.append(chunk_id(workspace_id, c, i))
            docs.append(text)
            metas.append({
                "workspace_id": workspace_id,
                "file_name": f"import:{c.source}",
                "source": c.source,
                "conv_id": c.conv_id,
                "title": c.title[:200],
                "created": int(c.created or 0),
                "chunk_index": i,
            })
            if len(ids) >= batch:
                flush()
        for u, a in c.exchanges():
            st.exchanges += 1
            if publish is not None:
                ep = {"ts": u.ts or c.created, "user": u.text[:400], "ai": (a.text if a else "")[:400]}
                if publish(ep, f"import_{c.source}"):
                    st.published += 1
        if progress:
            progress("chunks", n, total)
    flush()

    if extract_facts is not None:
        if progress:
            progress("facts", 0, 1)
        st.facts = extract_facts(fact_episodes(convs, fact_limit))
        if progress:
            progress("facts", 1, 1)
    return st
