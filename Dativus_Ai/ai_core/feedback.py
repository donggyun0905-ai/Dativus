"""P2: 답변이 제대로 됐는지 추정하고, Dati 반응과 라우터 점수에 쓴다.

모두 가벼운 규칙 + 임베딩(이미 올라와 있는 bge-m3)만 쓴다. LLM 호출 없음.

- judge_followup: 직전 답 다음에 온 사용자 말로 직전 답의 만족도를 추정
    negative: "아니", "그게 아니라", "안 되는데", 같은 질문 반복
    positive: "고마워", "됐다", "해결", "맞아"
- pick_reaction: 이번 질문/답으로 Dati가 할 반응(트리거 id) 하나
- AgentStats: 에이전트별 만족/불만족 횟수 (JSON 파일). 라우터에 작은 가산점으로 쓴다.
"""
import json
import os
import re
import threading

NEGATIVE = re.compile(
    r"(^\s*(아니|아뇨|아닌데|노노|ㄴㄴ)\b|그게\s*아니|틀렸|틀린\s*것|안\s*돼|안\s*되는데|안되잖|여전히|아직도|"
    r"그대로\s*(나|에러|오류)|다시\s*(해|알려|설명)|이해\s*못|무슨\s*소리|엉뚱|잘못)"
)
POSITIVE = re.compile(
    r"(고마워|고맙|감사|땡큐|thanks|됐다|됐어|해결|성공|잘\s*(된|되|돼)|맞아|맞네|정답|좋네|좋다|굿|완벽|최고|덕분)"
)
TIRED = re.compile(r"(힘들|지친|지쳤|피곤|우울|죽겠|못\s*하겠|번아웃|속상|슬프)")
INSULT = re.compile(r"(씨발|시발|ㅅㅂ|병신|ㅂㅅ|좆|존나\s*멍청|멍청|꺼져|닥쳐|바보\s*같|개새|미친\s*놈|쓰레기)")

# 사용자가 맞는지 물어보는 말 ("이거 맞아?", "~ 아니야?")
CHECK_Q = re.compile(r"(맞아\s*\?|맞나|맞지|맞는\s*거|맞습니까|아니야\s*\?|정답|틀려\s*\?|맞는지)")
ANS_YES = re.compile(r"^\s*(네|예|맞|정답|그렇|옳|응)")
ANS_NO = re.compile(r"^\s*(아니|아닙|틀렸|틀립|그렇지\s*않|정확하지\s*않)")
# 사용자가 아이디어를 내는 말
IDEA_Q = re.compile(r"(하면\s*어때|어떨까|어때\s*\?|괜찮을까|괜찮아\s*\?|해\s*볼까|생각인데|아이디어)")
BETTER = re.compile(r"(대신|보다는|더\s*나은|더\s*좋은|추천|권장|권해|개선|바꾸는\s*게)")
DONE = re.compile(r"(완료|끝났|다\s*됐|수정했|고쳤|만들었|작성했|구현했)")


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").strip()).lower()


def judge_followup(prev_query: str, new_query: str, encode=None, repeat_sim: float = 0.88) -> str:
    """직전 답에 대한 만족도: positive | negative | neutral"""
    q = _norm(new_query)
    if not q or not prev_query:
        return "neutral"
    if NEGATIVE.search(q):
        return "negative"
    if POSITIVE.search(q) and not q.endswith("?"):
        return "positive"
    # 같은 질문을 다시 하면 직전 답이 부족했던 것
    if _norm(prev_query) == q:
        return "negative"
    if encode is not None and len(q) >= 6:
        try:
            v = encode([prev_query, new_query])
            if float(v[0] @ v[1]) >= repeat_sim:
                return "negative"
        except Exception:
            pass
    return "neutral"


def pick_reaction(query: str, answer: str, agent: str, followup: str = "neutral") -> str | None:
    """이번 턴에 Dati가 할 반응 하나 (Dativus_Dati 음성 트리거 id). 없으면 None."""
    q, a = _norm(query), (answer or "").strip()
    if INSULT.search(q):
        return "insulted"
    if TIRED.search(q):
        return "user_tired"
    if followup == "negative":
        return "answer_missed"
    if not a:
        return None
    head = a[:40]
    if CHECK_Q.search(q):
        if ANS_YES.search(head):
            return "user_correct"
        if ANS_NO.search(head):
            return "user_wrong"
    if IDEA_Q.search(q):
        return "suggest_better" if BETTER.search(a[:300]) else "idea_ok"
    if agent == "coding_math_agent" and ("```" in a or DONE.search(a[:300])):
        return "task_done"
    if BETTER.search(a[:200]):
        return "suggest_better"
    if followup == "positive":
        return "answer_positive"
    return "answer_info"


class AgentStats:
    """에이전트별 만족(ok)/불만족(bad) 횟수. 작은 JSON 파일 하나."""

    def __init__(self, path: str):
        self.path = path
        self._lock = threading.Lock()
        try:
            with open(path, encoding="utf-8") as f:
                self.data = json.load(f)
        except Exception:
            self.data = {}

    def add(self, agent: str, signal: str):
        if not agent or signal not in ("positive", "negative"):
            return
        with self._lock:
            s = self.data.setdefault(agent, {"ok": 0, "bad": 0})
            s["ok" if signal == "positive" else "bad"] += 1
            os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False)
            os.replace(tmp, self.path)

    def rate(self, agent: str) -> float:
        """만족 비율 (사전값 1:1로 부드럽게). 기록이 없으면 0.5"""
        s = self.data.get(agent, {})
        return (s.get("ok", 0) + 1) / (s.get("ok", 0) + s.get("bad", 0) + 2)

    def bonus(self, agent: str, weight: float = 0.1) -> float:
        """라우터 유사도에 더할 값: -0.05 ~ +0.05 (weight 0.1 기준)"""
        return (self.rate(agent) - 0.5) * weight


STATS = AgentStats(os.getenv("AGENT_FEEDBACK_PATH", os.path.join(os.path.dirname(__file__), "..", "data", "agent_feedback.json")))
