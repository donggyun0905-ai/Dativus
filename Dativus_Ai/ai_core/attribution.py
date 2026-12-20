"""문장마다 출처 — 답의 사실 문장을 이번 답이 본 자료(문서·웹·링크·도구 결과)에 코드로 맞춰 본다.

모델에게 번호를 고르게 하지 않는다 (작은 모델은 번호도 지어낸다). 대신
  1) 답을 문장으로 나누고, 숫자·영문·따옴표 이름이 든 문장을 "사실 문장"으로 본다.
  2) 자료를 조각으로 나눠 bge-m3 유사도로 가장 가까운 조각을 찾는다.
  3) 문장의 숫자·영문 낱말이 자료(또는 질문)에 실제로 있는지 글자로 확인한다.
판정: ok(출처와 맞음) · check(자료가 있는데 안 맞음 → "확인 필요") · none(자료 없음 → 모델 지식).

순수 함수만 둔다. 임베딩은 embed(list[str]) -> 정규화된 벡터 목록 으로 받아 테스트에서 바꿔 끼운다.
"""
from __future__ import annotations

import re
from typing import Callable, Iterable, Sequence

SIM_OK = 0.50        # 문장–조각 유사도가 이 값 이상이면 그 조각을 출처로 단다
COVER_OK = 0.5       # 사실 문장의 한글 낱말 중 자료에 있는 비율이 이 값 이상이어야 ok
CHUNK_CHARS = 200    # 자료 조각 길이
MAX_CHUNKS = 16      # 임베딩할 조각 수 상한. 넘으면 낱말이 많이 겹치는 조각만 (CPU에서 조각 하나 약 60ms)
SNIPPET_CHARS = 160  # 화면에 보일 조각 길이

KIND_LABEL = {"doc": "문서", "web": "웹 검색", "link": "링크 원문", "tool": "도구 결과", "memory": "내 기록"}

_CODE_BLOCK = re.compile(r"```.*?```", re.S)
_INLINE_CODE = re.compile(r"`[^`\n]*`")
_FOOTER = re.compile(r"^\s*(>\s*)?(📄\s*)?출처\s*:")
_SENT_END = re.compile(r"(?<=[.!?])\s+|(?<=다\.)|(?<=요\.)|(?<=니다\.)")
_NUM = re.compile(r"\d+(?:[.,]\d+)*")
_LATIN = re.compile(r"[A-Za-z][A-Za-z0-9+#.\-]*[A-Za-z0-9+#]|[A-Za-z]{2,}")
_QUOTED = re.compile(r"[\"“'‘「『]([^\"”'’」』\n]{2,30})[\"”'’」』]")
_MD_PREFIX = re.compile(r"^\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|>\s*)")
_MD_MARK = re.compile(r"\*\*|__|~~")
# 흔해서 증거로 치지 않는 영문 (단위·약어)
_STOP_LATIN = {"ok", "vs", "etc", "ex", "am", "pm", "kb", "mb", "gb", "ms"}
_HANGUL_WORD = re.compile(r"[가-힣]{2,}")
# 내용 없이 문장을 잇는 말 (앞 두 글자로 비교) — 자료에 없어도 탓하지 않는다
_STOP_KO = {"있어", "있습", "있는", "있다", "없어", "없습", "없는", "합니", "해요", "하는", "하고", "하면", "해서", "했어",
            "됩니", "돼요", "되는", "되어", "됐어", "이에", "예요", "입니", "그리", "그래", "그러", "하지", "또한", "특히",
            "가장", "매우", "아주", "많이", "모든", "여러", "다른", "같은", "같이", "위해", "통해", "대한", "대해", "때문",
            "경우", "정도", "이런", "이것", "이는", "그것", "그는", "그녀", "우리", "사용", "주로", "보통", "바로"}


# ── 자료 ─────────────────────────────────────────────

def source(kind: str, label: str, text: str) -> dict:
    return {"kind": kind, "label": (label or KIND_LABEL.get(kind, kind))[:80], "text": str(text or "")}


def from_node(node_name: str, output) -> list[dict]:
    """그래프 노드 하나의 출력에서 출처가 될 자료를 꺼낸다 (main.py·평가가 같이 쓴다)."""
    if not isinstance(output, dict):
        return []
    found: list[dict] = []
    if node_name == "selective_search":
        if output.get("search_context"):
            found.append(source("doc", "사내 문서", output["search_context"]))
        if output.get("web_context"):
            found.append(source("web", "웹 검색", output["web_context"]))
        if output.get("graph_context"):
            found.append(source("memory", "대화 기억", output["graph_context"]))
    if node_name == "code_search" and output.get("search_context"):
        found.append(source("doc", "코드 참고 문서", output["search_context"]))
    if node_name == "conversation_memory":
        mem = "\n".join(str(output.get(k) or "") for k in ("episodic_context", "semantic_context")).strip()
        if mem:
            found.append(source("memory", "대화 기억", mem))
    if node_name == "expert_tools":
        for m in output.get("messages") or []:
            name = str(getattr(m, "name", "") or "")
            text = str(getattr(m, "content", "") or "")
            if not text.strip():
                continue
            kind = ("doc" if name == "rag_search" else "web" if "web" in name
                    else "memory" if "graph" in name else "tool")
            found.append(source(kind, name or KIND_LABEL[kind], text))
    for item in output.get("evidence") or []:   # 노드가 직접 남긴 자료 (링크 원문, 코드가 낸 답)
        if isinstance(item, dict) and item.get("text"):
            found.append(source(item.get("kind", "tool"), item.get("label", ""), item["text"]))
    return found


def _chunks(text: str) -> list[str]:
    """문장 단위 조각. 아주 짧은 문장은 앞 문장에 붙이고, 긴 문장은 CHUNK_CHARS로 자른다."""
    out: list[str] = []
    for line in re.split(r"\n+", text):
        for part in re.split(r"(?<=[.!?。])\s+|(?<=다\.)\s*|(?<=요\.)\s*", line.strip()):
            part = part.strip()
            if not part:
                continue
            while len(part) > CHUNK_CHARS:
                out.append(part[:CHUNK_CHARS])
                part = part[CHUNK_CHARS - 40:]   # 조금 겹쳐 말이 잘리지 않게
            if out and len(part) < 25 and len(out[-1]) + len(part) < CHUNK_CHARS:
                out[-1] = f"{out[-1]} {part}"
            else:
                out.append(part)
    return out


# ── 답 문장 ───────────────────────────────────────────

def _plain(s: str) -> str:
    return _MD_MARK.sub("", _MD_PREFIX.sub("", s)).strip()


def sentences(answer: str) -> list[str]:
    """답에서 비교할 문장들. 코드 블록·출처 줄·표 구분선은 뺀다. 돌려주는 문장은 답 안의 글자 그대로다."""
    text = _CODE_BLOCK.sub("\n", answer or "")
    out: list[str] = []
    for line in text.split("\n"):
        if not line.strip() or _FOOTER.match(line) or re.fullmatch(r"\s*\|?[\s:|-]+\|?\s*", line):
            continue
        if line.strip().startswith("|"):          # 표 줄은 칸 하나하나를 문장으로 보지 않고 줄 통째로
            out.append(line.strip())
            continue
        for part in _SENT_END.split(line):
            part = part.strip()
            if part:
                out.append(part)
    return out


def keys(sentence: str) -> dict:
    """문장에서 글자로 확인할 낱말: 숫자, 영문 낱말, 따옴표 이름."""
    s = _INLINE_CODE.sub(" ", sentence)
    nums = {n.replace(",", "") for n in _NUM.findall(s)}
    latin = {w.lower() for w in _LATIN.findall(s)} - _STOP_LATIN
    quoted = {q.strip() for q in _QUOTED.findall(s)}
    return {"nums": nums, "latin": latin, "quoted": quoted}


def ko_words(sentence: str) -> list[str]:
    """한글 낱말의 앞 두 글자 (조사·어미가 달라도 같은 말로 본다). 잇는 말은 뺀다."""
    out = []
    for w in _HANGUL_WORD.findall(sentence):
        stem = w[:2]
        if stem not in _STOP_KO and stem not in out:
            out.append(stem)
    return out


def coverage(sentence: str, haystack: str) -> float:
    """문장의 한글 낱말 중 자료에 나오는 비율. 한글 낱말이 없으면 1."""
    words = ko_words(sentence)
    if not words:
        return 1.0
    return sum(1 for w in words if w in haystack) / len(words)


_URL = re.compile(r"https?://\S+")
_INLINE_REF = re.compile(r"\[\d{1,2}\]")
_REF_LINE = re.compile(r"^\s*\d{1,2}\.\s.*https?://", re.M)


def own_refs(answer: str) -> bool:
    """답이 이미 본문 번호([1])와 주소가 달린 번호 목록을 갖고 있는가 (코드가 만든 비교 답·링크 요약 등)."""
    text = _CODE_BLOCK.sub("\n", answer or "")
    return bool(_INLINE_REF.search(text) and _REF_LINE.search(text))


def is_fact(sentence: str) -> bool:
    """숫자·영문·따옴표 이름이 있는 평서문. 질문·짧은 맞장구는 뺀다.
    주소만 있는 줄(출처 목록)과 '추천: React.'처럼 이름표 뒤에 이름만 있는 줄은 주장이 아니다 (12/20)."""
    p = _URL.sub(" ", _plain(sentence)).strip(" —-")
    if len(re.sub(r"^[^:]{1,12}:\s*", "", p)) < 10:
        return False
    if p.startswith("|"):                       # 표 머리줄처럼 짧은 줄은 사실 문장으로 치지 않는다
        p = re.sub(r"\s*\|\s*", " ", p).strip()
        if len(p) < 20:
            return False
    if len(p) < 10 or p.endswith("?"):
        return False
    k = keys(p)
    return bool(k["nums"] or k["latin"] or k["quoted"])


def _missing(k: dict, haystack: str) -> list[str]:
    hay = haystack.lower().replace(",", "")
    miss = [n for n in k["nums"] if n not in hay]
    miss += [w for w in k["latin"] if w not in hay]
    miss += [q for q in k["quoted"] if q.lower() not in hay]
    return sorted(miss)


# ── 맞추기 ────────────────────────────────────────────

def _closest(pieces: list[tuple[int, str]], sents: list[str]) -> list[tuple[int, str]]:
    """답의 낱말(한글 앞 두 글자·숫자·영문)이 많이 나오는 조각 MAX_CHUNKS개. 원래 순서는 지킨다."""
    words: set[str] = set()
    for sent in sents:
        p = _plain(sent)
        k = keys(p)
        words |= set(ko_words(p)) | k["nums"] | k["latin"]
    scored = [(sum(1 for w in words if w in c.lower()), j) for j, (_, c) in enumerate(pieces)]
    keep = {j for _, j in sorted(scored, key=lambda x: (-x[0], x[1]))[:MAX_CHUNKS]}
    return [pc for j, pc in enumerate(pieces) if j in keep]


Embed = Callable[[Sequence[str]], Sequence[Sequence[float]]]


def _dot(a: Sequence[float], b: Sequence[float]) -> float:
    return float(sum(x * y for x, y in zip(a, b)))


def attribute(answer: str, sources: Iterable[dict], embed: Embed, query: str = "") -> dict:
    """답의 문장마다 출처 번호와 판정을 붙인다.

    돌려주는 값 {sentences:[{text, cite, verdict, missing}], sources:[{n, kind, label, snippet}], stats}
    - text 는 답 안의 글자 그대로라 화면이 찾아서 표시를 붙일 수 있다.
    - 사실 문장이 아닌 문장은 출처가 가까우면 번호만 달고 판정(verdict)은 비운다.
    """
    srcs = [s for s in sources if (s.get("text") or "").strip()]
    if own_refs(answer):
        # 코드가 근거 번호와 목록을 직접 단 답(비교 답 등): 번호를 또 달면 "¹ [1] ²"처럼 겹치고
        # 번호도 서로 달라진다 (12/20 실측). 답의 번호를 그대로 둔다.
        srcs, answer = [], ""
    sents = sentences(answer)
    facts = [is_fact(s) for s in sents]
    result = {"sentences": [], "sources": [], "stats": {"fact": sum(facts), "cited": 0, "ok": 0, "check": 0, "none": 0}}
    if not sents:
        return result

    # 자료 조각 (출처 번호는 자료 단위, 비교는 조각 단위)
    pieces: list[tuple[int, str]] = []
    seen: set[str] = set()
    for i, s in enumerate(srcs):
        for c in _chunks(s["text"]):
            if c not in seen:            # 같은 조각은 한 번만 (반복되는 머리말·꼬리말)
                seen.add(c)
                pieces.append((i, c))
    if len(pieces) > MAX_CHUNKS:
        pieces = _closest(pieces, sents)
    all_text = "\n".join(s["text"] for s in srcs) + "\n" + (query or "")

    sims: list[list[float]] = [[] for _ in sents]
    if pieces:
        vecs = list(embed([_plain(s) for s in sents] + [c for _, c in pieces]))
        sv, pv = vecs[:len(sents)], vecs[len(sents):]
        sims = [[_dot(a, b) for b in pv] for a in sv]

    used: dict[int, int] = {}   # 자료 순번 → 화면 번호
    best_piece: dict[int, str] = {}
    for idx, (sent, fact) in enumerate(zip(sents, facts)):
        row = sims[idx]
        cite: list[int] = []
        best = max(row) if row else 0.0
        j = row.index(best) if row else -1
        # 사실이 아닌 문장("안녕하세요.")에 대화 기억 번호를 달면 상관없는 지난 대화가 출처로 보인다 (12/20)
        if row and best >= SIM_OK and (fact or srcs[pieces[j][0]].get("kind") != "memory"):
            si, chunk = pieces[j]
            if si not in used:
                used[si] = len(used) + 1
                best_piece[si] = chunk
            cite = [used[si]]
        entry = {"text": sent, "cite": cite, "verdict": "", "missing": [], "sim": round(best, 3)}
        if fact:
            if not srcs:
                entry["verdict"] = "none"
            else:
                entry["missing"] = _missing(keys(_plain(sent)), all_text)
                entry["cover"] = round(coverage(_plain(sent), all_text), 2)
                # 자료가 이 문장의 주제를 다루는데(번호가 붙음) 숫자·낱말이 다르면 → 확인 필요 (틀렸을 수 있다)
                # 주제를 다루는 자료가 없으면 → 출처 없음 (모델 지식). 대화 기억처럼 상관없는 자료 때문에
                # 모든 문장이 '확인 필요'가 되지 않게 한다
                if not cite:
                    entry["verdict"] = "none"
                elif not entry["missing"] and entry["cover"] >= COVER_OK:
                    entry["verdict"] = "ok"
                else:
                    entry["verdict"] = "check"
            result["stats"][entry["verdict"]] += 1
            if cite:
                result["stats"]["cited"] += 1
        result["sentences"].append(entry)

    for si, n in sorted(used.items(), key=lambda kv: kv[1]):
        s = srcs[si]
        result["sources"].append({"n": n, "kind": s["kind"], "label": s["label"],
                                  "snippet": best_piece[si][:SNIPPET_CHARS]})
    return result


def event(result: dict) -> dict | None:
    """화면에 보낼 모양. 보여 줄 것이 없으면 None (출처 없는 짧은 대화 등)."""
    shown = [{"text": s["text"], "cite": s["cite"], "verdict": s["verdict"]}
             for s in result["sentences"] if s["cite"] or s["verdict"] in ("check", "none")]
    if not result["sources"] and not any(s["verdict"] == "check" for s in shown):
        # 자료가 하나도 없으면 문장마다 표시하지 않고, 사실 문장이 있었다는 것만 알린다
        if result["stats"]["none"]:
            return {"sentences": [], "sources": [], "unsourced": result["stats"]["none"]}
        return None
    return {"sentences": shown, "sources": result["sources"], "unsourced": 0}
