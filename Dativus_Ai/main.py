import sys
import os
sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

from fastapi import BackgroundTasks, UploadFile, File, FastAPI, Depends, HTTPException, status, Form, Request
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import re
import shutil
import os
import asyncio
import requests
from jose import JWTError, jwt
from sentence_transformers import SentenceTransformer
from dotenv import load_dotenv
from database.chroma_manager import collection
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_community.document_loaders import PyPDFLoader, TextLoader
import uuid
from pydantic import BaseModel, Field
from typing import Literal, Optional
from ai_core import cards as _cards
from ai_core.router import langgraph_app, RECURSION_LIMIT
from ai_core.nodes import pop_pending_logs
from ai_core import tracer as _tracer
from database.graph_store import ensure_constraints as _graph_ensure, save_triples as graph_save_triples
from ai_core.llms import local_llm as _local_llm
from ai_core.private import PLACEHOLDER as PRIVATE_PLACEHOLDER, is_private_turn, mask_history
from database.memory import record_exchange as _record_exchange
from ai_core import work_dashboard as _work_dashboard
from ai_core import feedback as _feedback
from ai_core import live_stream as _live
from ai_core import review as _review
from ai_core import foreign_fix as _foreign_fix
from ai_core import sources as _sources
from ai_core import attribution as _attribution
import json


def _leaks_rules(text: str) -> bool:
    """바로 보내는 글에 내부 지시문이 새는지 (critic_node와 같은 기준)."""
    from ai_core.nodes import get_dynamic_harness
    from ai_core.prompts import EXPERT_OUTPUT_FORMAT, CODING_OUTPUT_FORMAT, GENERAL_OUTPUT_FORMAT
    internal = "\n".join([get_dynamic_harness(), EXPERT_OUTPUT_FORMAT, CODING_OUTPUT_FORMAT, GENERAL_OUTPUT_FORMAT])
    return _review.leaks_rules(text, internal)
_graph_ensure()
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
import time
from langchain_groq import ChatGroq

ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")

limiter = Limiter(key_func=get_remote_address)
app = FastAPI(title="Dativus AI Core API")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


SPRING_BASE_URL = os.getenv("SPRING_BASE_URL", "http://127.0.0.1:8080")

class ChatRequest(BaseModel):
    query: str
    session_id: Optional[str] = None
    workspace_id: Optional[str] = None
    history: Optional[list] = []
    table_sql: Optional[str] = ""   # 앞 대화에서 붙여 넣은 CREATE TABLE (SQL 봐주기만 읽는다)
    force_agent: Optional[str] = None          # 빌트인 강제 라우팅 (general_agent / expert_agent / coding_math_agent)
    target_agent_name: Optional[str] = None    # 커스텀 에이전트 이름 (수동 선택)
    target_agent_prompt: Optional[str] = None  # 커스텀 에이전트 성격/역할 (수동 선택)
    target_agent_type: Optional[str] = None    # 커스텀 에이전트 엔진 (LOCAL / EXTERNAL_API)
    # P2: 직전 턴 (Dati 데스크톱이 보냄). 이번 말로 직전 답의 만족도를 추정한다.
    prev_query: Optional[str] = None
    prev_agent: Optional[str] = None
    custom_agents_list: Optional[list] = []    # 자동 매칭용 전체 커스텀 에이전트 목록
    existing_dashboard: Optional[dict] = None
    is_private: bool = False                   # 개인 공간인지. 없으면 팀 채널로 본다 (활동 기록을 공개하지 않는 쪽)
    # Phase 1 개인화: 드롭다운 3개 + 자유 입력 메모
    persona_expertise: Optional[str] = ""       # 전문 분야
    persona_tone: Optional[str] = ""            # 대화 어조
    persona_decision_style: Optional[str] = ""  # 판단 스타일
    persona_memo: Optional[str] = ""            # 추가 자유 입력 지시문


load_dotenv()

print("임베딩 모델(BAAI/bge-m3) 로딩 중...", flush=True)
model = SentenceTransformer('BAAI/bge-m3')
print("모델 로딩 완료!", flush=True)

security = HTTPBearer()
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM")

if not JWT_SECRET_KEY or not JWT_ALGORITHM:
    raise RuntimeError("JWT_SECRET_KEY, JWT_ALGORITHM 환경변수가 설정되지 않았습니다. .env 파일을 확인하세요.")


async def verify_token(credentials: HTTPAuthorizationCredentials = Depends(security)):
    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM]
        )
        if "user_id" not in payload:
            raise HTTPException(status_code=401, detail="토큰에 유저 식별 정보(user_id)가 없습니다.")
        return payload
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유효하지 않은 토큰입니다."
        )


_member_cache: dict = {}   # (user_id, workspace_id) → 확인한 시각. 팀원인 경우만 5분 기억한다


async def require_member(workspace_id: Optional[str], token_payload: dict, bearer_token: str):
    """요청이 고른 팀의 팀원인지 확인한다. 토큰에 적힌 팀이 아니면 Spring에 물어본다.
    물어볼 수 없으면 열어 주지 않는다."""
    if not workspace_id or workspace_id == token_payload.get("workspace_id"):
        return
    key = (token_payload.get("user_id"), workspace_id)
    if time.time() - _member_cache.get(key, 0) < 300:
        return
    import httpx
    from urllib.parse import quote
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(
                f"{SPRING_BASE_URL}/api/v1/workspaces/{quote(workspace_id, safe='')}/access",
                headers={"Authorization": f"Bearer {bearer_token}"},
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="팀 권한을 확인하지 못했습니다. 잠시 뒤 다시 해 주세요.")
    if r.status_code != 200:
        raise HTTPException(status_code=403, detail="볼 수 있는 권한이 없습니다.")
    if len(_member_cache) > 10000:
        _member_cache.clear()
    _member_cache[key] = time.time()


from fastapi.responses import JSONResponse

@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": exc.detail})

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"error": "서버 내부 오류가 발생했습니다."})


@app.get("/")
def read_root():
    return {"message": "Dativus AI Core (FastAPI)가 정상 작동 중입니다! (Port 8000)"}


@app.post("/api/v1/chat")
@limiter.limit("20/minute")
async def chat_with_ai(
        request: Request,
        body: ChatRequest,
        token_payload: dict = Depends(verify_token)
):
    user_id = token_payload.get("user_id")
    workspace_id = token_payload.get("workspace_id")
    start_time = time.time()

    # P2: 이번 말로 직전 답이 괜찮았는지 추정 → 에이전트 점수
    followup = "neutral"
    if body.prev_query:
        followup = _feedback.judge_followup(body.prev_query, body.query, _feedback_encode)
        _feedback.STATS.add(body.prev_agent or "", followup)
        if followup != "neutral":
            print(f"👍 [Feedback] 직전 답({body.prev_agent}) → {followup}")

    # 작업 대시보드 (Dati에서 물어볼 때): 그래프는 웹에서 보이므로 글로 요약만
    if _work_dashboard.is_work_dashboard_query(body.query):  # 꺼져 있어도 일반 AI로 넘기지 않는다 (가짜 대시보드 방지)
        dash, text = await asyncio.to_thread(_work_dashboard.make, user_id or "", body.query)
        if dash:
            text += " 그래프는 웹 Dativus 채팅에서 같은 말을 하면 볼 수 있어요."
        _remember_exchange(workspace_id, user_id, body.query, text, "work_dashboard")
        return {"status": "success", "query": body.query, "answer": text, "need_clarification": False,
                "clarify_options": [], "latency": round(time.time() - start_time, 2), "tokens": 0,
                "agent": "work_dashboard", "followup": followup, "reaction": None, "dashboard": dash}

    inputs = {
        "query": body.query,
        "workspace_id": workspace_id,
        "user_id": user_id,
        "is_private": True,   # Dati 전용 창구라 본인만 본다
    }
    with _helper_lab.chatting():
        result = await asyncio.to_thread(langgraph_app.invoke, inputs, {"recursion_limit": RECURSION_LIMIT})

    latency = round(time.time() - start_time, 2)
    final_answer = result.get("final_answer", "")
    _remember_exchange(workspace_id, user_id, body.query,
                       final_answer or result.get("clarify_question", ""),
                       "clarify" if result.get("need_clarification") else result.get("target_agent_name", ""))
    estimated_tokens = int((len(body.query) + len(final_answer)) * 0.8)

    print(f"⏱️ [운영 로그] 일반 동기식 답변 생성 완료.")
    print(f"   ➔ 소요 시간: {latency}초 | 소모 토큰 추정: {estimated_tokens} Tokens")
    print(f"==================================================================")

    clarify = bool(result.get("need_clarification"))
    return {
        "status": "success",
        "query": body.query,
        # 되묻기로 끝나면 최종 답이 없으므로 되묻는 질문을 답으로 돌려준다
        "answer": final_answer or (result.get("clarify_question", "") if clarify else ""),
        "need_clarification": clarify,
        "clarify_options": result.get("clarify_options", []) if clarify else [],
        "latency": latency,
        "tokens": estimated_tokens,
        # P2: 데스크톱 Dati용
        "agent": result.get("target_agent_name", ""),
        "followup": followup,
        # 되묻기여도 직전 답이 빗나갔다는 반응은 한다
        "reaction": ("answer_missed" if followup == "negative" else None) if clarify
                    else _feedback.pick_reaction(body.query, final_answer, result.get("target_agent_name", ""), followup),
    }


def _remember_exchange(workspace_id, user_id, query: str, answer: str, agent: str):
    """이번 턴을 단기 기억에 적고 Brain_Data로 보낸다. 응답을 막지 않도록 백그라운드 스레드에서."""
    if not workspace_id or not answer:
        return
    if is_private_turn(query, answer, agent):
        answer = PRIVATE_PLACEHOLDER   # 단기 기억은 외부 LLM 문맥에 들어간다
    import threading as _th
    _th.Thread(
        target=_record_exchange,
        args=(workspace_id, query, answer, _local_llm),
        kwargs={"user_id": user_id or "", "agent": agent or ""},
        daemon=True,
    ).start()


def _send_webhook(url: str, document_id: str, status: str, bearer_token: str = ""):
    """Spring 웹훅 호출 — Bearer 토큰 포함으로 403 방지."""
    try:
        headers = {"Authorization": f"Bearer {bearer_token}"} if bearer_token else {}
        resp = requests.post(url, json={"documentId": document_id, "status": status}, headers=headers, timeout=10)
        print(f"[웹훅] {status} 전송 → HTTP {resp.status_code} | documentId={document_id}")
    except Exception as e:
        print(f"[웹훅 실패] {e}")


def _clean_final_answer(text: str) -> str:
    """스트리밍 직전 — 알려진 프롬프트 오염 패턴을 제거."""
    text = re.sub(r'\[사용자 질문[^\]]*\][^\n]*\n?', '', text)
    text = re.sub(r'\[이전 대화[^\]]*\][^\n]*\n?', '', text)
    text = re.sub(r'\[전 요원[^\]]*\][^\n]*\n?', '', text)
    text = re.sub(r'\[출력 구조[^\]]*\][^\n]*\n?', '', text)
    text = re.sub(r'^\[대화 요원[^\]]*\][^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'^\[전문가 요원[^\]]*\][^\n]*\n?', '', text, flags=re.MULTILINE)
    # 개인화 스타일 블록 헤더 누출 제거 - LLM이 프롬프트 지시문을 출력하는 경우
    text = re.sub(r'^\[사용자 스타일 설정[^\]]*\][^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'^\[스타일 참고[^\]]*\][^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'^※\s*A/B/C[^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'^※\s*위 스타일[^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'^\u26a0\ufe0f[^\n]*\n?', '', text, flags=re.MULTILINE)
    text = re.sub(r'\n{3,}', '\n\n', text)
    # 모델이 한국어 답에 중국어·일본어·태국어를 섞는 버그 — 검수(critic)에서 문장째 고치고, 남은 글자만 여기서 지운다
    text = _foreign_fix.strip_foreign(text)
    text = _review.tidy_answer(text)   # 지어낸 별점 → 말, 깨진 '추천:' 줄 정리
    return text.strip()

async def _stream_answer(text: str):
    """코드 블록은 통째로, 일반 텍스트는 단어 단위로 스트리밍."""
    # ``` 기준으로 코드 블록과 일반 텍스트 분리
    segments = re.split(r'(```[\s\S]*?```)', text)
    for seg in segments:
        if seg.startswith('```'):
            # 코드 블록 — 각 줄을 data: 필드로, 하나의 SSE 이벤트로 전송
            # 프론트 파서가 data: 필드들을 \n으로 합쳐서 코드 블록 원형 복원
            for line in seg.split('\n'):
                yield f"data: {line}\n"
            yield "\n"  # SSE 이벤트 종료
            await asyncio.sleep(0.005)
        else:
            # 일반 텍스트 — 단어 단위 스트리밍
            for part in re.split(r'(\n)', seg):
                if part == '\n':
                    yield "data: \n\n"
                    await asyncio.sleep(0.003)
                elif part:
                    words = part.split(' ')
                    for i, word in enumerate(words):
                        token = word if i == len(words) - 1 else word + ' '
                        if token:
                            yield f"data: {token}\n\n"
                            await asyncio.sleep(0.008)


async def save_message_to_backend(session_id: str, user_id: str, sender_type: str,
                                   sender_name: str, content: str, is_private: bool,
                                   latency: float, tokens: int, bearer_token: str):
    if not session_id:
        return
    try:
        import httpx
        async with httpx.AsyncClient(timeout=5.0) as client:
            await client.post(
                f"{SPRING_BASE_URL}/api/v1/chats/messages",
                json={
                    "sessionId": session_id,
                    "userId": user_id,
                    "senderType": sender_type,
                    "senderName": sender_name,
                    "content": content,
                    "isPrivate": is_private,
                    "latency": latency,
                    "tokens": tokens,
                },
                headers={"Authorization": f"Bearer {bearer_token}"},
            )
    except Exception as e:
        print(f"[메시지 저장 실패] {e}")


@app.post("/api/v1/chat/stream")
@limiter.limit("20/minute")
async def chat_with_ai_stream(
        request: Request,
        body: ChatRequest,
        token_payload: dict = Depends(verify_token)
):
    user_id = token_payload.get("user_id")
    workspace_id = body.workspace_id or token_payload.get("workspace_id")
    bearer_token = request.headers.get("Authorization", "").replace("Bearer ", "")
    await require_member(workspace_id, token_payload, bearer_token)

    async def event_generator():
        # ── 순수 LLM 모드: LangGraph 파이프라인 완전 스킵 ──
        if body.force_agent == "pure_llm":
            from ai_core.nodes import local_llm
            prompt = (
                "반드시 한국어로만 답변하세요. 영어나 다른 언어는 절대 사용하지 마세요.\n\n"
                f"사용자 질문: {body.query}"
            )
            try:
                async for chunk in local_llm.astream(prompt):
                    text = chunk.content if hasattr(chunk, "content") else str(chunk)
                    if text:
                        yield f"data: {text}\n\n"
            except Exception as e:
                yield f"data: [LOG]오류: {str(e)}\n\n"
            yield "data: [DONE]\n\n"
            return

        # ── 작업 대시보드: Dati 창·탭 기록으로 바로 센다 (LLM 없이, 창 제목은 외부로 안 나감) ──
        if _work_dashboard.is_work_dashboard_query(body.query):  # 꺼져 있어도 일반 AI로 넘기지 않는다 (가짜 대시보드 방지)
            import json as _json
            yield "data: [LOG]📊 [작업 대시보드] Dati 작업 기록을 세는 중...\n\n"
            dash, text = await asyncio.to_thread(_work_dashboard.make_for_chat, user_id or "", body.query, body.is_private)
            if dash:
                yield f"data: [DASHBOARD]{_json.dumps(dash, ensure_ascii=False)}\n\n"
                await asyncio.sleep(0.01)
            async for chunk in _stream_answer(text):
                yield chunk
            _remember_exchange(workspace_id, user_id, body.query, text, "work_dashboard")
            yield "data: [LOG]📊 [작업 대시보드] 완료.\n\n"
            yield "data: [DONE]\n\n"
            return

        start_time = time.time()
        _trace_id = uuid.uuid4().hex[:8]
        _tracer.start_trace(_trace_id, workspace_id or "", body.query, user_id or "")
        inputs = {
            "query": body.query,
            "workspace_id": workspace_id,
            "user_id": user_id,
            "is_private": body.is_private,
            "history": mask_history(body.history),   # 활동 기록 답은 외부 LLM으로 보내지 않는다
            "table_sql": body.table_sql if len(body.table_sql or "") <= 200000 else "",
            "force_agent": body.force_agent or "",
            "custom_agent_name": body.target_agent_name or "",
            "custom_agent_prompt": body.target_agent_prompt or "",
            "custom_agent_type": body.target_agent_type or "",
            "custom_agents_list": body.custom_agents_list or [],
            "existing_dashboard": {} if _work_dashboard.is_activity(body.existing_dashboard) else body.existing_dashboard or {},   # 활동 차트에 다른 차트를 섞지 않는다
            "persona_expertise": body.persona_expertise or "",
            "persona_tone": body.persona_tone or "",
            "persona_decision_style": body.persona_decision_style or "",
            "persona_memo": body.persona_memo or "",
            "_trace_id": _trace_id,
        }

        node_kor_name = {
            "supervisor":           "최고 관리자",
            "clarify":              "역질문 처리",
            "conversation_memory":  "대화 기억병",
            "general_agent":        "일반 대화병",
            "code_search":          "레퍼런스 검색병",
            "coding_math_agent":    "코딩/수학 전문병",
            "records_agent":        "내 기록 담당",
            "helper_agent":         "비서",
            "erd_agent":            "ERD 담당",
            "sql_agent":            "SQL 담당",
            "flow_agent":           "데이터 흐름 담당",
            "config_agent":         "설정 담당",
            # Phase 1 검색 인텔리전스 노드
            "query_rewriter":       "쿼리 재작성",
            "selective_search":     "선택적 검색",
            "search_grader":        "검색 품질 평가",
            "expert_agent_react":   "전문 추론병(ReAct)",
            "expert_tools":         "도구 실행",
            # 공통 후처리
            "dashboard_select":     "대시보드 분석",
            "dashboard_build":      "대시보드 그리기",
            "summary":              "문서 요약병",
            "critic":               "품질 검수 요원",
            "revision_agent":       "재작성 요원",
            "custom_agent_gate":    "커스텀 에이전트",
            "persona_agent":        "개인화 적용 중",
        }

        queue = asyncio.Queue()
        current_multi_agent_responses = []
        routed_agent = body.force_agent or ""   # 이번 턴을 맡은 경로 (기억 기록용)
        clarify_text = ""

        # 일반 대화 답은 모델이 쓰는 글자를 바로 보낸다 (ai_core/live_stream.py)
        live = _live.can_stream(inputs)
        relay = _live.TokenRelay(leaks=_leaks_rules)

        async def run_langgraph():
            try:
                with _helper_lab.chatting():      # 대화하는 동안 도우미 시험은 멈춘다
                    cfg = {"recursion_limit": RECURSION_LIMIT}
                    if live:
                        async for mode, payload in langgraph_app.astream(inputs, config=cfg,
                                                                         stream_mode=_live.STREAM_MODES):
                            if mode == "updates":
                                await queue.put(("event", payload))
                            elif (got := _live.piece(mode, payload)) is not None:
                                await queue.put(("token", got))
                    else:
                        async for event in langgraph_app.astream(inputs, config=cfg):
                            await queue.put(("event", event))
            except Exception as e:
                import traceback
                traceback.print_exc()
                await queue.put(("error", str(e)))
            except BaseException as e:
                import traceback
                print("\n🚨🚨🚨 [통신 단절 / 강제 종료 감지] 🚨🚨🚨")
                print(f"범인(에러)의 정체: {type(e).__name__}")
                traceback.print_exc()

                if type(e).__name__ != "CancelledError":
                    await queue.put(("error", f"💣 시스템 에러 발생: {str(e)}"))

                raise e
            finally:
                await queue.put(("done", None))

        task = asyncio.create_task(run_langgraph())
        current_final_answer = ""
        current_dashboard_data = {}
        doc_contexts: list[str] = []   # 이번 답이 본 사내 문서 조각 (출처 표시용)
        cite_sources: list[dict] = []  # 이번 답이 본 자료 전부 (문장마다 출처용)
        _node_event_time = time.time()

        try:
            while True:
                try:
                    msg_type, data = await asyncio.wait_for(queue.get(), timeout=3.0)

                    if msg_type == "done":
                        break
                    elif msg_type == "error":
                        _tracer.record_error(_trace_id, data)
                        yield f"data: [LOG]{data}\n\n"
                        yield "data: [DONE]\n\n"
                        break
                    elif msg_type == "token":
                        node, text = data
                        out = relay.add(node, text)
                        if out:
                            if not relay.sent[len(out):]:   # 첫 글자: 진행 로그 대신 답이 보이기 시작
                                _tracer.record_node_timing(_trace_id, "first_token",
                                                           round((time.time() - start_time) * 1000))
                            yield f"data: [TOK]{json.dumps(out, ensure_ascii=False)}\n\n"
                        continue
                    elif msg_type == "event":
                        event = data
                        for node_name, output in event.items():
                            is_dict = isinstance(output, dict) if output is not None else False

                            # ── 트레이서: 노드 타이밍 기록 ──────────────────────
                            _now = time.time()
                            _node_ms = round((_now - _node_event_time) * 1000)
                            _tracer.record_node_timing(_trace_id, node_name, _node_ms)
                            _node_event_time = _now
                            # ────────────────────────────────────────────────────

                            if is_dict and "final_answer" in output:
                                current_final_answer = output["final_answer"]
                            cite_sources.extend(_attribution.from_node(node_name, output))
                            if node_name == "selective_search" and is_dict and output.get("search_context"):
                                doc_contexts.append(output["search_context"])
                            if node_name == "expert_tools" and is_dict:
                                for m in output.get("messages") or []:
                                    if getattr(m, "name", "") == "rag_search":
                                        doc_contexts.append(str(getattr(m, "content", "")))

                            # dashboard_select 노드에서 대시보드 데이터 캡처
                            if node_name in ("dashboard_select", "dashboard_build", "erd_agent", "flow_agent", "config_agent") and is_dict:
                                d = output.get("dashboard_data")
                                if d and isinstance(d, dict) and d.get("charts"):
                                    current_dashboard_data = d
                                    # 검수 뒤에 만든 차트는 답 글을 보낸 다음에 보낸다
                                    if node_name in ("dashboard_build", "erd_agent", "flow_agent", "config_agent"):
                                        yield f"data: [DASHBOARD]{json.dumps(d, ensure_ascii=False)}\n\n"

                            agent_name = node_kor_name.get(node_name, node_name)

                            if node_name == "supervisor" and is_dict:
                                target = output.get("target_agent_name", "")
                                routed_agent = target or routed_agent
                                if target in _cards.NAMES:
                                    yield f"data: [ROUTE]{target}\n\n"
                                    _tracer.record_routing(_trace_id, target)
                                yield f"data: [LOG]🟢 [{agent_name}] 작전 수행 완료.\n\n"
                            elif node_name == "clarify" and is_dict and output.get("need_clarification"):
                                # 역질문 이벤트 즉시 전송
                                import json as _json
                                clarify_text = output.get("clarify_question", "")
                                routed_agent = "clarify"
                                payload = {
                                    "question": output.get("clarify_question", ""),
                                    "options": output.get("clarify_options", []),
                                    "multi_select": output.get("clarify_multi_select", False),
                                }
                                yield f"data: [CLARIFY]{_json.dumps(payload, ensure_ascii=False)}\n\n"
                                await asyncio.sleep(0.01)
                            elif node_name == "critic":
                                critic_result = output.get("critic_feedback") if is_dict else None
                                critic_passed = False
                                if critic_result:
                                    try:
                                        import json as _json
                                        fb = _json.loads(critic_result)
                                        critic_passed = bool(fb.get("pass"))
                                        if critic_passed:
                                            yield f"data: [LOG]✅ [품질 검수 요원] 검수 통과! 완벽한 답변입니다.\n\n"
                                        else:
                                            # 반려 이유는 서버 로그에만. 화면에는 다듬는 중이라고만 보인다
                                            yield f"data: [LOG]🛠️ [품질 검수 요원] 답을 한 번 더 다듬는 중이에요.\n\n"
                                    except Exception:
                                        # 레거시 문자열 포맷 호환
                                        critic_passed = "PASS" in str(critic_result).upper()
                                        if critic_passed:
                                            yield f"data: [LOG]✅ [품질 검수 요원] 검수 통과!\n\n"
                                        else:
                                            yield f"data: [LOG]❌ [품질 검수 요원] 답변 반려\n\n"
                            elif node_name == "expert_agent_react" and is_dict:
                                # 도구 호출 이력 트레이서 기록
                                _tc_history = output.get("tool_calls_history") or []
                                if _tc_history:
                                    _tracer.record_tool_calls(
                                        _trace_id,
                                        [e["tool"] for e in _tc_history if isinstance(e, dict) and "tool" in e],
                                    )
                                yield f"data: [LOG]🟢 [{agent_name}] 작전 수행 완료.\n\n"
                            elif node_name == "selective_search" and is_dict:
                                hit = output.get("graph_hit_nodes") or []
                                if hit:
                                    yield f"data: [GRAPH_HIT]{','.join(str(h) for h in hit)}\n\n"
                                yield f"data: [LOG]🟢 [{agent_name}] 작전 수행 완료.\n\n"
                            elif node_name == "custom_agent_gate" and is_dict:
                                multi = output.get("multi_agent_responses", [])
                                if multi:
                                    current_multi_agent_responses.extend(multi)
                                    names = ", ".join(a["name"] for a in multi)
                                    yield f"data: [LOG]🎭 다중 에이전트 활성화: {names}\n\n"
                                matched = output.get("matched_custom_agent_name", "")
                                if matched:
                                    yield f"data: [LOG]🎭 [{matched}] 관점 추가 완료.\n\n"
                            else:
                                yield f"data: [LOG]🟢 [{agent_name}] 작전 수행 완료.\n\n"

                            await asyncio.sleep(0.01)

                            # 폴백 발생 시 SSE 로그 방출 (접두사에 따라 이벤트 타입 분기)
                            for pending_log in pop_pending_logs():
                                if pending_log.startswith('[WARN]'):
                                    yield f"data: [WARN]{pending_log[6:]}\n\n"
                                elif pending_log.startswith('[GRAPH_PENDING]'):
                                    yield f"data: [GRAPH_PENDING]{pending_log[15:]}\n\n"
                                else:
                                    yield f"data: [LOG]{pending_log}\n\n"

                            # critic 통과 시 답변 스트리밍 — JSON 형식 파싱
                            critic_result = output.get("critic_feedback") if is_dict else None
                            _critic_passed = False
                            if critic_result:
                                try:
                                    import json as _json
                                    _critic_passed = bool(_json.loads(critic_result).get("pass"))
                                except Exception:
                                    _critic_passed = "PASS" in str(critic_result).upper()
                            if node_name == "critic" and _critic_passed:
                                # 대시보드 데이터가 있으면 텍스트보다 먼저 전송
                                if current_dashboard_data:
                                    import json as _json
                                    yield f"data: [DASHBOARD]{_json.dumps(current_dashboard_data, ensure_ascii=False)}\n\n"
                                    await asyncio.sleep(0.01)
                                # 스트리밍 전 경량 오염 클린업
                                answer_to_stream = _clean_final_answer(current_final_answer)
                                # 답에 실제로 쓴 사내 문서가 있으면 끝에 출처 한 줄
                                src_line = _sources.footer(_sources.used(answer_to_stream, doc_contexts))
                                if relay.streamed:
                                    # 이미 글자를 바로 보냈다. 최종 답과 다를 때만 통째로 바꾼다
                                    replace = relay.final(answer_to_stream)
                                    if replace is not None:
                                        yield f"data: [REPLACE]{json.dumps(replace + src_line, ensure_ascii=False)}\n\n"
                                    elif src_line:
                                        yield f"data: [TOK]{json.dumps(src_line, ensure_ascii=False)}\n\n"
                                else:
                                    async for chunk in _stream_answer(answer_to_stream + src_line):
                                        yield chunk
                                # 다중 에이전트 응답 — 각각 별도 버블로 순차 스트리밍
                                for agent_resp in current_multi_agent_responses:
                                    await asyncio.sleep(0.1)
                                    yield f"data: [AGENT_START:{agent_resp['name']}]\n\n"
                                    await asyncio.sleep(0.05)
                                    async for chunk in _stream_answer(_clean_final_answer(agent_resp["response"])):
                                        yield chunk
                                    yield f"data: [AGENT_END]\n\n"
                                    await asyncio.sleep(0.05)
                            elif node_name in ("greeting", "records_agent", "helper_agent", "erd_agent", "sql_agent", "flow_agent", "config_agent") and is_dict and "final_answer" in output:
                                # 검수를 거치지 않고 끝나는 길 (인사, 내 기록): 여기서 바로 보낸다
                                answer_to_stream = _clean_final_answer(current_final_answer)
                                async for chunk in _stream_answer(answer_to_stream):
                                    yield chunk

                except asyncio.TimeoutError:
                    yield ": keep-alive ping\n\n"

        finally:
            task.cancel()
            # 클라이언트 disconnect(GeneratorExit) 포함 모든 경우에 트레이스 보장 저장
            _tracer.finish_and_save(
                _trace_id,
                total_ms=round((time.time() - start_time) * 1000),
                final_answer=current_final_answer,
            )

        latency = round(time.time() - start_time, 2)
        estimated_tokens = int((len(body.query) + len(current_final_answer)) * 0.8)

        # 이번 턴을 바로 기억에 적는다 (되묻기로 끝난 턴도 포함)
        _remember_exchange(workspace_id, user_id, body.query,
                           _clean_final_answer(current_final_answer) if current_final_answer else clarify_text,
                           routed_agent)

        # 문장마다 출처: 답의 사실 문장을 이번에 본 자료와 코드로 맞춰 보고 화면에 알린다
        # (할 일·기능 안내처럼 코드가 쓴 목록에는 붙이지 않는다)
        if (current_final_answer and not clarify_text and not current_multi_agent_responses
                and routed_agent not in ("helper_agent", "erd_agent", "sql_agent", "flow_agent", "config_agent") and not _guide.is_help(body.query)
                and not (routed_agent == "coding_math_agent" and _sql_writer.wants(body.query))):
            try:
                cites = await asyncio.to_thread(_cite_answer, _clean_final_answer(current_final_answer),
                                                cite_sources, body.query)
                if cites:
                    yield f"data: [CITES]{json.dumps(cites, ensure_ascii=False)}\n\n"
            except Exception as e:   # 출처 표시가 실패해도 답은 이미 나갔다
                print(f"📎 [출처] 실패: {type(e).__name__} {e}")

        yield f"data: [LOG]소요 시간: {latency}초 | 소모 토큰: {estimated_tokens}\n\n"
        await asyncio.sleep(0.05)
        yield f"data: [LOG]모든 에이전트 응답 완료.\n\n"

        # 메시지 저장은 프론트엔드(useChatSession.js)에서 단일 처리 — 여기서 중복 저장하면 재로그인 시 답변 2개 발생

        yield "data: [DONE]\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


def _cite_answer(answer: str, sources: list[dict], query: str) -> dict | None:
    from ai_core.nodes import model as _embed_model
    t0 = time.time()
    res = _attribution.attribute(answer, sources, lambda texts: _embed_model.encode(list(texts), normalize_embeddings=True),
                                 query=query)
    st = res["stats"]
    print(f"📎 [출처] 자료 {len(sources)}개 · 사실 문장 {st['fact']} (맞음 {st['ok']} · 확인 필요 {st['check']}"
          f" · 출처 없음 {st['none']}) · {round((time.time() - t0) * 1000)}ms")
    return _attribution.event(res)


@app.post("/api/v1/documents/upload")
async def upload_document(
        request: Request,
        background_tasks: BackgroundTasks,
        document_id: str = Form(...),
        file: UploadFile = File(...),
        workspace_id: Optional[str] = Form(None),
        token_payload: dict = Depends(verify_token)
):
    # 업로드 요청의 Bearer 토큰을 백그라운드 태스크에 전달 → 웹훅 인증에 사용
    bearer_token = request.headers.get("Authorization", "").replace("Bearer ", "")
    # 화면에서 고른 팀의 문서로 기억한다. 토큰에 적힌 팀은 다시 로그인하면 첫 팀으로 바뀌므로 믿지 않는다
    workspace_id = workspace_id or token_payload.get("workspace_id")
    await require_member(workspace_id, token_payload, bearer_token)
    UPLOAD_DIR = "temp_uploads"
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    # 보낸 파일 이름을 경로에 그대로 쓰지 않는다 (../ 로 다른 파일을 덮어쓰는 것 방지)
    file_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex}{os.path.splitext(file.filename or '')[1].replace('/', '')[:10]}")

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    background_tasks.add_task(process_and_store_document, file_path, file.filename, workspace_id, document_id, bearer_token)

    return {
        "status": "success",
        "message": f"'{file.filename}' 파일 접수 완료! 백그라운드에서 AI 분석을 시작합니다."
    }


def process_and_store_document(file_path: str, filename: str, workspace_id: str, document_id: str, bearer_token: str = ""):
    try:
        if filename.endswith(".pdf"):
            loader = PyPDFLoader(file_path)
            documents = loader.load()
        elif filename.endswith(".txt"):
            loader = TextLoader(file_path, encoding="utf-8")
            documents = loader.load()
        else:
            return

        text_splitter = RecursiveCharacterTextSplitter(chunk_size=500, chunk_overlap=50)
        chunks = text_splitter.split_documents(documents)

        ids = []
        embeddings = []
        metadatas = []
        documents_text = []

        for i, chunk in enumerate(chunks):
            chunk_id = str(uuid.uuid4())
            text = chunk.page_content
            ids.append(chunk_id)
            documents_text.append(text)
            embeddings.append(model.encode(text).tolist())
            meta = {
                "workspace_id": workspace_id,
                "file_name": filename,
                "chunk_index": i,
            }
            page = (chunk.metadata or {}).get("page")
            if isinstance(page, int):   # PDF 쪽 번호 (0부터) → 출처에 '3쪽'으로
                meta["page"] = page + 1
            metadatas.append(meta)

        collection.add(
            ids=ids,
            embeddings=embeddings,
            metadatas=metadatas,
            documents=documents_text
        )

        # ③ 문서에서 지식 그래프 추출 → Groq JSON mode → Neo4j 저장
        if workspace_id and documents_text:
            # 청크 앞 3개를 history 자리에 넣어 TRIPLE_EXTRACTION_PROMPT 재사용
            sample = "\n".join(documents_text[:3])[:2000]
            try:
                triples_text = _graph_extract_triples(sample, f"문서 '{filename}' 핵심 개체·관계 추출", max_chars=1800)
                if triples_text:
                    saved = graph_save_triples(workspace_id, triples_text)
                    print(f"🕸️ [GraphRAG] 문서 '{filename}' → {saved}개 트리플 저장 (Groq JSON mode)")
                    # 문서 추가 후 엔티티/관계 중복 병합
                    merged_e = _merge_similar(workspace_id, model)
                    merged_p = _merge_predicates(workspace_id, model)
                    if merged_e or merged_p:
                        print(f"🕸️ [GraphRAG] 문서 후처리 병합 — 엔티티 {merged_e}쌍, 관계 {merged_p}쌍")
                else:
                    print(f"🕸️ [GraphRAG] 문서 그래프 추출 0건 (Groq 소진 또는 구조 없음)")
            except Exception as ge:
                print(f"🕸️ [GraphRAG] 문서 그래프 추출 실패: {ge}")

        _send_webhook(f"{SPRING_BASE_URL}/api/v1/documents/webhook", document_id, "DONE", bearer_token)

    except Exception as e:
        print(f"[백그라운드] 에러 발생: {e}")
        _send_webhook(f"{SPRING_BASE_URL}/api/v1/documents/webhook", document_id, "FAILED", bearer_token)
    finally:
        if os.path.exists(file_path):
            os.remove(file_path)


@app.delete("/api/v1/documents")
async def delete_document_vectors(request: Request, workspace_id: str, file_name: str,
                                  token_payload: dict = Depends(verify_token)):
    await require_member(workspace_id, token_payload, request.headers.get("Authorization", "").replace("Bearer ", ""))
    try:
        collection.delete(
            where={
                "$and": [
                    {"workspace_id": workspace_id},
                    {"file_name": file_name}
                ]
            }
        )
        print(f"🔥 [망각 완료] 워크스페이스({workspace_id})의 '{file_name}' 기억이 뇌에서 영구 삭제되었습니다.")
        return {"status": "success", "message": "기억 삭제 완료"}
    except Exception as e:
        print(f"🚨 [망각 실패] {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --------------------------------------------------------------------------
# 프롬프트 자동 최적화
# --------------------------------------------------------------------------
class FailedLogItem(BaseModel):
    query: str
    answer: str


class OptimizeRequest(BaseModel):
    logs: list[FailedLogItem]


@app.post("/api/v1/prompts/optimize")
async def optimize_system_prompt(request: OptimizeRequest, http_request: Request):
    _verify_brain_token(http_request)   # 모든 사람의 답변 규칙을 바꾸므로 사용자 로그인으로는 부르지 못한다
    print("🧠 [Auto-Optimizer] 오답 노트 분석 및 프롬프트 자가 진화 시작...")

    from ai_core import local_only
    # 개인 모드에서는 오답 노트(사용자 질문·답)도 밖으로 보내지 않는다
    optimizer_llm = _local_llm if local_only.on() else ChatGroq(
        temperature=0, groq_api_key=os.getenv("GROQ_API_KEY"), model_name=os.getenv("GROQ_FAST_MODEL", "openai/gpt-oss-20b"))

    log_text = ""
    for i, log in enumerate(request.logs):
        log_text += f"[{i + 1}번 실패 사례]\n- 사유: {log.query}\n- 답변: {log.answer}\n\n"

    prompt = f"""당신은 Dativus 시스템의 프롬프트 최적화 수석 엔지니어입니다.
    아래의 오답 노트를 보고, AI가 앞으로 절대 같은 실수를 하지 않도록 방어하는 [새로운 추가 규칙 1줄]을 작성하세요.

    [오답 노트 기록]
    {log_text}

    반드시 문장 앞에 '-' 기호를 붙여 핵심 추가 규칙 딱 1줄만 출력하세요.
    예시: - 데이터베이스 관련 기술 요약 브리핑 시 '진격'과 같은 가벼운 군대식 페르소나 단어 사용을 엄격히 금지할 것."""

    new_rule = optimizer_llm.invoke(prompt).content.strip()

    with open("added_rules.txt", "a", encoding="utf-8") as f:
        f.write(f"{new_rule}\n")

    print(f"✨ [진화 완료] 시스템 신규 누적 규칙 각인: {new_rule}")
    return {"status": "success", "new_rule": new_rule}


# --------------------------------------------------------------------------
# GraphRAG pending 큐 수동 처리
# --------------------------------------------------------------------------
from database.graph_store import load_pending as _load_pending, clear_pending as _clear_pending, save_triples as _save_triples, get_triples_raw as _get_triples_raw, merge_similar_entities as _merge_similar, merge_similar_predicates as _merge_predicates, normalize_existing_predicates as _normalize_predicates
from ai_core.nodes import _extract_triples as _graph_extract_triples

@app.post("/api/v1/graph/flush-pending")
async def flush_pending_graph(request: Request, workspace_id: Optional[str] = None,
                              token_payload: dict = Depends(verify_token)):
    """사용자 확인 후 pending 그래프 큐를 일괄 처리."""
    workspace_id = workspace_id or token_payload.get("workspace_id")
    if not workspace_id:
        raise HTTPException(status_code=400, detail="workspace_id 없음")
    await require_member(workspace_id, token_payload, request.headers.get("Authorization", "").replace("Bearer ", ""))

    def _do_flush():
        pending = _load_pending(workspace_id)
        if not pending:
            return 0, 0
        flushed_triples = 0
        flushed_items = 0
        for item in pending:
            triples = _graph_extract_triples(item["history"], item["query"])
            if triples:
                flushed_triples += _save_triples(workspace_id, triples)
                flushed_items += 1
            else:
                break  # Groq 한도 소진 → 중단
        if flushed_items:
            _clear_pending(workspace_id)
        return flushed_items, flushed_triples

    items, triples = await asyncio.to_thread(_do_flush)
    # flush 후: regex 소급 정규화 → 시맨틱 관계 병합 → 시맨틱 엔티티 병합
    pred_normalized = await asyncio.to_thread(_normalize_predicates, workspace_id)
    merged_p = await asyncio.to_thread(_merge_predicates, workspace_id, model)
    merged_e = await asyncio.to_thread(_merge_similar, workspace_id, model)
    print(f"🕸️ [GraphRAG] flush-pending: {items}건 처리 → {triples}개 트리플, 관계정규화 {pred_normalized}개, 관계병합 {merged_p}쌍, 엔티티병합 {merged_e}쌍")
    return {"status": "success", "processed_items": items, "saved_triples": triples, "predicates_normalized": pred_normalized, "predicates_merged": merged_p}


@app.get("/api/v1/graph/data")
async def get_graph_data(request: Request, workspace_id: Optional[str] = None,
                         token_payload: dict = Depends(verify_token)):
    """워크스페이스 지식 그래프 데이터를 nodes/edges 형태로 반환 (시각화용)."""
    workspace_id = workspace_id or token_payload.get("workspace_id")
    if not workspace_id:
        raise HTTPException(status_code=400, detail="workspace_id 없음")
    await require_member(workspace_id, token_payload, request.headers.get("Authorization", "").replace("Bearer ", ""))

    rows = await asyncio.to_thread(_get_triples_raw, workspace_id, 60)

    node_map = {}
    edges = []
    for row in rows:
        a, rel, b = row["a"], row["rel"], row["b"]
        if a not in node_map:
            node_map[a] = {"id": a, "name": a}
        if b not in node_map:
            node_map[b] = {"id": b, "name": b}
        edges.append({"source": a, "target": b, "label": rel})

    return {"nodes": list(node_map.values()), "edges": edges}


class InjectRequest(BaseModel):
    triples: str   # "[A] → (관계) → [B]" 형식, 줄바꿈 구분

@app.post("/api/v1/graph/inject")
async def inject_graph_triples(
    body: InjectRequest,
    token_payload: dict = Depends(verify_token),
):
    """테스트용: 트리플 직접 주입 — Groq 없이 그래프 기능 전체 테스트 가능."""
    workspace_id = token_payload.get("workspace_id")
    if not workspace_id:
        raise HTTPException(status_code=400, detail="workspace_id 없음")
    saved = await asyncio.to_thread(graph_save_triples, workspace_id, body.triples)
    return {"saved": saved, "workspace_id": workspace_id}


@app.delete("/api/v1/graph/clear")
async def clear_graph(token_payload: dict = Depends(verify_token)):
    """테스트용: 워크스페이스 그래프 전체 삭제."""
    workspace_id = token_payload.get("workspace_id")
    if not workspace_id:
        raise HTTPException(status_code=400, detail="workspace_id 없음")
    from database.graph_store import _get_driver, _invalidate_cache
    def _clear():
        with _get_driver().session() as session:
            result = session.run(
                "MATCH (n:Entity {workspace_id: $ws}) DETACH DELETE n RETURN count(n) AS deleted",
                ws=workspace_id,
            )
            return result.single()["deleted"]
    deleted = await asyncio.to_thread(_clear)
    _invalidate_cache(workspace_id)
    return {"deleted_nodes": deleted}


# ==========================================
# 🔭 Phase 2 Item 10 — 트레이스 조회 API
# ==========================================
@app.get("/api/v1/traces")
async def get_traces(n: int = 50, token_payload: dict = Depends(verify_token)):
    """내 최근 N개 요청 트레이스 반환 (노드 타이밍, 라우팅, 도구 호출 포함)."""
    records = await asyncio.to_thread(_tracer.load_recent_traces, n, str(token_payload["user_id"]))
    return {"count": len(records), "traces": records}

# --------------------------------------------------------------------------
# Brain_Data 수면 재생 → 장기 기억 통합 (docs/brain-data-integration.md)
# 사용자 JWT가 아니라 서비스 간 공유 비밀(BRAIN_SERVICE_TOKEN)로 인증한다.
# BRAIN_SERVICE_TOKEN이 비어 있으면 이 API는 꺼져 있다.
# --------------------------------------------------------------------------
import hmac as _hmac
from database.memory import consolidate_sleep as _consolidate_sleep


class SleepEpisode(BaseModel):
    event_id: Optional[str] = None
    ts_ms: Optional[int] = None
    kind: Optional[str] = "casual"
    score: Optional[float] = 0.0
    user: str
    ai: Optional[str] = ""


class SleepConsolidateRequest(BaseModel):
    workspace_id: str
    episodes: list[SleepEpisode]


def _verify_brain_token(request: Request):
    expected = os.getenv("BRAIN_SERVICE_TOKEN", "")
    given = request.headers.get("X-Brain-Token", "")
    if not expected:
        raise HTTPException(status_code=403, detail="수면 재생 API가 꺼져 있습니다 (BRAIN_SERVICE_TOKEN 미설정).")
    if not _hmac.compare_digest(given.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Brain 서비스 토큰이 올바르지 않습니다.")


@app.post("/api/v1/memory/consolidate")
async def sleep_consolidate(req: SleepConsolidateRequest, request: Request):
    """Brain_Data가 밤마다 고른 단기 기억을 장기 기억(Neo4j SemanticFact)으로 통합."""
    _verify_brain_token(request)
    episodes = [e.model_dump() for e in req.episodes]
    result = await asyncio.to_thread(_consolidate_sleep, req.workspace_id, episodes, _local_llm)
    print(f"🌙 [SleepReplay] ws={req.workspace_id[:8]}… 턴 {len(episodes)}개 → 묶음 {result['chunks']}, 사실 {result['facts']}개")
    return {"status": "success", "received": len(episodes), **result}


# ── Dati 데스크톱: 화면에서 본 것을 기억으로 ───────────────────────────────
class ObserveRequest(BaseModel):
    kind: str                     # 예: "screen_find"
    query: str                    # 사용자가 한 말 ("저장 버튼 찾아줘")
    result: str                   # 무엇을 찾았는지/못 찾았는지
    screen_text: Optional[str] = ""   # 화면에서 OCR로 읽은 글자 (이미지는 오지 않음)


@app.post("/api/v1/memory/observe")
async def observe_screen(body: ObserveRequest, token_payload: dict = Depends(verify_token)):
    """Dati가 화면에서 본 것을 단기 기억에 적고 Brain_Data로 보낸다.
    화면 글자는 잡음이 많아서 그 자리에서 사실을 뽑지 않고(consolidate=False),
    밤의 sleep replay가 고르게 둔다."""
    workspace_id = token_payload.get("workspace_id")
    if not workspace_id:
        raise HTTPException(status_code=400, detail="토큰에 workspace_id가 없습니다.")
    text = body.result.strip()
    if body.screen_text:
        text += "\n[화면 글자]\n" + body.screen_text.strip()[:1500]
    import threading as _th
    _th.Thread(
        target=_record_exchange,
        args=(workspace_id, f"[{body.kind}] {body.query.strip()[:200]}", text, None),
        kwargs={"user_id": token_payload.get("user_id") or "", "agent": "dati_screen", "consolidate": False},
        daemon=True,
    ).start()
    return {"status": "queued"}


# ── Dati 데스크톱: '찾아줘' 말뜻 판단과 화면 요소 고르기 (전부 로컬) ─────────
from ai_core.nodes import model as _embed_model
from ai_core import screen_find as _screen_find


def _encode(texts):
    return _embed_model.encode(list(texts), normalize_embeddings=True)


class ScreenIntentRequest(BaseModel):
    query: str


class ScreenPickRequest(BaseModel):
    query: str
    target: str = ""
    candidates: list[str] = []


@app.post("/api/v1/screen/intent")
async def screen_intent(body: ScreenIntentRequest, token_payload: dict = Depends(verify_token)):
    """시맨틱 라우터와 같은 bge-m3로 '화면에서 찾아 달라는 말'인지 판단."""
    return await asyncio.to_thread(_screen_find.classify_intent, body.query, _encode)


@app.post("/api/v1/screen/pick")
async def screen_pick(body: ScreenPickRequest, token_payload: dict = Depends(verify_token)):
    """화면 요소 이름 목록 중 사용자가 말한 것을 고른다. 글자 → bge-m3 → 애매하면 로컬 qwen.
    화면 글자는 외부 API(Groq)로 보내지 않는다."""
    r = await asyncio.to_thread(
        _screen_find.pick, body.query, body.target, body.candidates, _encode, _local_llm
    )
    print(f"🔎 [ScreenFind] '{body.target[:30]}' 후보 {len(body.candidates)}개 → {r}")
    return r




# ── Dati 화면 도우미 (오류 설명·긴 글 요약·복사한 글 정리) ──────────────
# 화면·탭·복사한 글은 로컬 qwen으로만 처리한다. Groq로 보내지 않는다. 받은 글은 로그에 남기지 않는다.
from ai_core import dati_assist as _dati_assist


class DatiAssistRequest(BaseModel):
    task: str            # error | summary | rewrite
    text: str
    style: str = ""      # rewrite일 때: 요약, 영어, 한국어, 일본어, 존댓말, 반말, 업무용, 맞춤법


@app.post("/api/v1/dati/assist")
@limiter.limit("20/minute")
async def dati_assist(request: Request, body: DatiAssistRequest, token_payload: dict = Depends(verify_token)):
    try:
        r = await asyncio.to_thread(_dati_assist.run, body.task, body.text, body.style, _local_llm)
    except _dati_assist.AssistError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:  # noqa: BLE001 - 로컬 모델이 꺼져 있는 등
        print(f"🧩 [DatiAssist] 로컬 모델 실패: {type(e).__name__}")
        raise HTTPException(status_code=503, detail="로컬 모델이 응답하지 않아요")
    print(f"🧩 [DatiAssist] {body.task} {len(body.text)}자 → {len(r['result'])}자")
    return r


# ── P2: 답변 만족도 ─────────────────────────────────────────────
def _feedback_encode(texts):
    from ai_core.nodes import model as _m
    return _m.encode(list(texts), normalize_embeddings=True)


class FeedbackRequest(BaseModel):
    agent: str
    signal: str          # positive | negative
    source: str = ""     # 예: "returned_to_work" (답 뒤 작업 창으로 돌아가 오래 작업)


class DashboardFromAnswer(BaseModel):
    query: str
    answer: str
    agent: Optional[str] = ""


@app.post("/api/v1/dashboard/from-answer")
@limiter.limit("10/minute")
async def dashboard_from_answer(request: Request, body: DashboardFromAnswer, token_payload: dict = Depends(verify_token)):
    """답 아래 '표로 보기' 버튼: 이미 받은 답 글로 캔버스 차트를 만든다 (Groq 1번).
    활동 기록 답은 외부 모델에 보내지 않는다."""
    from ai_core.nodes import make_dashboard
    from ai_core.dashboard_kind import dashboard_kind, markdown_tables, recommend_card
    query, answer = (body.query or "")[:2000], (body.answer or "")[:4000]
    if not answer.strip():
        raise HTTPException(status_code=400, detail="답이 비어 있습니다.")
    if is_private_turn(query, answer, body.agent or ""):
        return {"dashboard": None, "reason": "private"}
    # 답에 이미 마크다운 표가 있으면 그대로 옮긴다 (모델 호출 없음, 답과 내용이 같다)
    tables = markdown_tables(answer)
    if tables:
        charts = tables + recommend_card(answer)
        return {"dashboard": {"title": tables[0]["title"], "description": "답에 있던 표", "charts": charts[:4]},
                "reason": ""}
    kind = dashboard_kind(query)
    data = await asyncio.to_thread(make_dashboard, query, answer, kind if kind in ("compare", "plan") else "button")
    return {"dashboard": data or None, "reason": "" if data else "not_visual"}


@app.post("/api/v1/feedback")
async def answer_feedback(body: FeedbackRequest, token_payload: dict = Depends(verify_token)):
    """대화 밖에서 본 만족 신호 (Dati: 답 직후 작업으로 돌아가 오래 머묾 등)."""
    if body.signal not in ("positive", "negative"):
        raise HTTPException(status_code=400, detail="signal은 positive 또는 negative")
    _feedback.STATS.add(body.agent, body.signal)
    print(f"👍 [Feedback] {body.agent} ← {body.signal} ({body.source})")
    return {"status": "ok", "rate": round(_feedback.STATS.rate(body.agent), 3)}


# ── 창 찾기 2: Dati가 본 창·탭 구간 → Brain_Data ────────────────────────
from database import brain_bus as _brain_bus


class ActivitySegments(BaseModel):
    segments: list[dict]


@app.post("/api/v1/activity/segments")
async def activity_segments(body: ActivitySegments, token_payload: dict = Depends(verify_token)):
    """끝난 창·탭 사용 구간(제목·사이트 이름·시각)을 Brain_Data(Kafka dativus.activity)로 보낸다.
    Brain이 꺼져 있으면 받기만 하고 버린다 (Dati는 PC에 7일 기록을 따로 갖고 있다)."""
    ws = token_payload.get("workspace_id")
    if not ws:
        raise HTTPException(status_code=400, detail="토큰에 workspace_id가 없습니다.")
    segs = [s for s in (_brain_bus.clean_segment(x) for x in body.segments[:500]) if s]
    sent = _brain_bus.publish_activity(ws, segs, user_id=token_payload.get("user_id") or "")
    return {"status": "ok", "received": len(segs), "published": sent}



# ── Brain_Data 밤 정리: 하루 활동 요약 → 장기 기억 ─────────────────────────
from database.graph_store import save_daily_activity as _save_daily_activity


class DayActivityRequest(BaseModel):
    workspace_id: str
    day: str          # YYYY-MM-DD
    summary: str      # 예: "작업 3시간 10분, AI 대화 1시간 · 오래 본 것: …"


@app.post("/api/v1/memory/day")
async def memory_day(req: DayActivityRequest, request: Request):
    """Brain_Data가 밤마다 보내는 하루 활동 요약을 날짜당 하나의 SemanticFact(daily_activity)로 저장한다.
    "어제 뭐 했지?" 같은 질문에서 그날 요약이 기억으로 들어간다."""
    _verify_brain_token(request)
    import datetime as _dt
    try:
        day = _dt.date.fromisoformat(req.day).isoformat()
    except ValueError:
        raise HTTPException(status_code=400, detail="day는 YYYY-MM-DD")
    if not req.summary.strip():
        return {"status": "skipped"}
    await asyncio.to_thread(_save_daily_activity, req.workspace_id, day, req.summary[:800])
    print(f"🌙 [DailyActivity] ws={req.workspace_id[:8]}… {day} 저장")
    return {"status": "success", "day": day}



# ── 비서: 할 일·알림 (개인 자료, 토큰의 user_id 것만) ─────────────────────────
from ai_core import helper as _helper
from ai_core import guide as _guide
from ai_core import sql_writer as _sql_writer
from database import erd_store as _erd_store
from ai_core import helper_lab as _helper_lab

_helper_lab.start()   # 뒤에서 도우미 초안을 시험한다 (개인 모드에서만)


class TodoAdd(BaseModel):
    text: str


def _helper_user(token_payload: dict) -> str:
    return str(token_payload.get("user_id") or "")


@app.get("/api/v1/assistant/todos")
async def todo_list(token_payload: dict = Depends(verify_token)):
    return {"items": await asyncio.to_thread(_helper.items, _helper_user(token_payload))}


@app.post("/api/v1/assistant/todos")
@limiter.limit("30/minute")
async def todo_add(request: Request, body: TodoAdd, token_payload: dict = Depends(verify_token)):
    """화면의 할 일 칸. '내일 3시 회의'처럼 적으면 시각도 읽는다."""
    try:
        return {"item": await asyncio.to_thread(_helper.add_from_box, _helper_user(token_payload), body.text)}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/v1/assistant/briefing")
@limiter.limit("10/minute")
async def assistant_briefing(request: Request, token_payload: dict = Depends(verify_token)):
    """하루 첫 화면의 브리핑 카드. 팀은 토큰에 적힌 것만 쓴다."""
    return await asyncio.to_thread(_helper.brief, str(token_payload.get("workspace_id") or ""), _helper_user(token_payload))


class HelperDecision(BaseModel):
    on: bool


@app.get("/api/v1/assistant/helpers")
async def helper_drafts(token_payload: dict = Depends(verify_token)):
    """Dativus가 만들어 시험한 도우미 초안. 켜기 전에는 아무 답에도 쓰이지 않는다."""
    return {"items": await asyncio.to_thread(_helper.helper_drafts, _helper_user(token_payload))}


@app.post("/api/v1/assistant/helpers/{draft_id}/decide")
async def helper_decide(draft_id: int, body: HelperDecision, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_helper.decide_helper, _helper_user(token_payload), draft_id, body.on):
        raise HTTPException(status_code=404, detail="이미 정했거나 없는 도우미예요.")
    return {"status": "ok"}


class TrainingItem(BaseModel):
    id: Optional[uuid.UUID] = None      # 없으면 직접 쓴 자료
    question: str
    answer: str
    confirmed: bool = False             # 비밀처럼 보여도 사람이 아니라고 확인함


@app.get("/api/v1/assistant/training")
async def training_list(token_payload: dict = Depends(verify_token)):
    """학습 자료로 고를 수 있는 내 질문·답과 이미 고른 것."""
    return await asyncio.to_thread(_helper.training, _helper_user(token_payload))


@app.post("/api/v1/assistant/training")
async def training_keep(body: TrainingItem, token_payload: dict = Depends(verify_token)):
    res = await asyncio.to_thread(_helper.keep_training, _helper_user(token_payload), str(body.id) if body.id else None,
                                  body.question, body.answer, body.confirmed)
    if not res:
        raise HTTPException(status_code=404, detail="없는 자료예요.")
    return res


@app.delete("/api/v1/assistant/training/{item_id}")
async def training_drop(item_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    """빼기: 내용은 지우고 다시 묻지 않게 표시만 남긴다."""
    if not await asyncio.to_thread(_helper.drop_training, _helper_user(token_payload), str(item_id)):
        raise HTTPException(status_code=404, detail="없는 자료예요.")
    return {"status": "ok"}


@app.get("/api/v1/assistant/training/export")
async def training_export(token_payload: dict = Depends(verify_token)):
    from fastapi.responses import Response
    text = await asyncio.to_thread(_helper.export_training, _helper_user(token_payload))
    return Response(text, media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})


# SQL 연습장 (dativus-frontend/src/pages/SqlGymPage.jsx). SQL은 브라우저 안의 PostgreSQL에서 돈다. 서버는 그 SQL을 돌리지 않고, 읽어서 점검하고 기록만 한다
from database import gym_store as _gym_store


class GymTry(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    sql: str = Field(max_length=20_000)
    ok: bool
    peeked: bool = False


class GymReview(BaseModel):
    sql: str = Field(max_length=20_000)
    ddl: str = Field("", max_length=200_000)


@app.get("/api/v1/assistant/gym")
async def gym_list(token_payload: dict = Depends(verify_token)):
    return {"items": await asyncio.to_thread(_gym_store.listing, _helper_user(token_payload))}


@app.post("/api/v1/assistant/gym")
@limiter.limit("120/minute")
async def gym_keep(request: Request, body: GymTry, token_payload: dict = Depends(verify_token)):
    if "\x00" in body.id + body.sql:
        raise HTTPException(status_code=422, detail="읽을 수 없는 글자가 있어요.")
    await asyncio.to_thread(_gym_store.keep, _helper_user(token_payload), body.id, body.sql, body.ok, body.peeked)
    return {"status": "ok"}


@app.post("/api/v1/assistant/gym/review")
@limiter.limit("120/minute")
async def gym_review(request: Request, body: GymReview, token_payload: dict = Depends(verify_token)):
    """SQL 점검. 모델 없이 규칙만 본다."""
    from ai_core import sql_review
    return {"items": [f._asdict() for f in (await asyncio.to_thread(sql_review.review, body.sql, body.ddl))[:3]]}


# 데이터 지킴이 (dativus-frontend/src/pages/QualityPage.jsx). 고른 검사를 저장만 한다. 검사 SQL은 서버에서 돌리지 않는다
from database import dq_store as _dq_store


class DqOwn(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    sql: str = Field(min_length=1, max_length=20_000)
    rows: str = Field("", max_length=20_000)
    with_: str = Field("", alias="with", max_length=200)
    stop: bool = False


class DqTable(BaseModel):
    use: bool | None = None  # 안 정했으면 화면이 추천대로 정한다
    date: str = Field("", max_length=200)
    on: dict[str, bool] = Field(default_factory=dict, max_length=200)
    stop: dict[str, bool] = Field(default_factory=dict, max_length=200)
    band: dict[str, Literal["narrow", "normal", "wide"]] = Field(default_factory=dict, max_length=200)
    own: list[DqOwn] = Field(default_factory=list, max_length=30)


class DqPlan(BaseModel):
    at: str = Field("06:30", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    after: str = Field("", max_length=200)
    tables: dict[str, DqTable] = Field(default_factory=dict, max_length=500)


@app.get("/api/v1/assistant/dq/{source}")
async def dq_get(source: str, token_payload: dict = Depends(verify_token)):
    return {"doc": await asyncio.to_thread(_dq_store.get, _helper_user(token_payload), source[:100])}


@app.put("/api/v1/assistant/dq/{source}")
@limiter.limit("120/minute")
async def dq_keep(request: Request, source: str, body: DqPlan, token_payload: dict = Depends(verify_token)):
    doc = body.model_dump(by_alias=True)
    text = json.dumps(doc, ensure_ascii=False)
    if "\\u0000" in text or "\x00" in source or len(source) > 100:
        raise HTTPException(status_code=422, detail="읽을 수 없는 글자가 있어요.")
    if len(text) > 400_000:
        raise HTTPException(status_code=413, detail="검사가 너무 많아요. 직접 만든 검사를 줄여 주세요.")
    if not await asyncio.to_thread(_dq_store.keep, _helper_user(token_payload), source, doc):
        raise HTTPException(status_code=409, detail="저장할 수 있는 수를 넘었어요.")
    return {"status": "ok"}


# 대시보드 만들기 (dativus-frontend/src/pages/BoardPage.jsx). 카드 설정을 저장만 한다
from uuid import UUID as _BoardId

from database import board_store as _board_store


class BoardCard(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    kind: Literal["number", "line", "bar", "cohort", "funnel"]
    fact: str = Field(max_length=200)
    measure: str = Field("count", max_length=300)
    by: str = Field("", max_length=300)
    split: str = Field("", max_length=300)
    grain: Literal["day", "week", "month"] = "day"
    top: int = Field(8, ge=1, le=20)
    skip: list[str] = Field(default_factory=list, max_length=20)
    zero: bool = True
    title: str = Field("", max_length=80)
    steps: list[str] = Field(default_factory=list, max_length=6)
    goal: Optional[float] = Field(None, ge=0, le=1e15)
    under: bool = True
    alert: bool = False


class BoardOnly(BaseModel):
    own: str = Field(max_length=300)
    says: str = Field("", max_length=120)
    value: str = Field("", max_length=300)


class BoardShape(BaseModel):
    days: int = Field(28, ge=1, le=730)
    today: bool = False
    only: Optional[BoardOnly] = None
    cards: list[BoardCard] = Field(default_factory=list, max_length=24)


class BoardDoc(BaseModel):
    title: str = Field("새 대시보드", min_length=1, max_length=80)
    source: str = Field("shop", min_length=1, max_length=100)
    doc: BoardShape = Field(default_factory=BoardShape)


def _board_ok(body: BoardDoc) -> dict:
    doc = body.doc.model_dump()
    if "\\u0000" in json.dumps([body.title, body.source, doc]):
        raise HTTPException(status_code=422, detail="읽을 수 없는 글자가 있어요.")
    return doc


@app.get("/api/v1/assistant/boards")
async def board_list(token_payload: dict = Depends(verify_token)):
    return {"items": await asyncio.to_thread(_board_store.listing, _helper_user(token_payload))}


@app.post("/api/v1/assistant/boards")
@limiter.limit("30/minute")
async def board_create(request: Request, body: BoardDoc, token_payload: dict = Depends(verify_token)):
    try:
        return await asyncio.to_thread(_board_store.create, _helper_user(token_payload), body.title, body.source, _board_ok(body))
    except _board_store.Full:
        raise HTTPException(status_code=409, detail="대시보드를 100개까지 저장할 수 있어요. 안 쓰는 것을 지워 주세요.")


@app.get("/api/v1/assistant/boards/{board_id}")
async def board_get(board_id: _BoardId, token_payload: dict = Depends(verify_token)):
    row = await asyncio.to_thread(_board_store.get, _helper_user(token_payload), str(board_id))
    if not row:
        raise HTTPException(status_code=404, detail="없는 대시보드예요.")
    return row


@app.put("/api/v1/assistant/boards/{board_id}")
@limiter.limit("120/minute")
async def board_save(request: Request, board_id: _BoardId, body: BoardDoc, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_board_store.save, _helper_user(token_payload), str(board_id), body.title, body.source, _board_ok(body)):
        raise HTTPException(status_code=404, detail="없는 대시보드예요.")
    return {"status": "ok"}


@app.delete("/api/v1/assistant/boards/{board_id}")
async def board_drop(board_id: _BoardId, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_board_store.drop, _helper_user(token_payload), str(board_id)):
        raise HTTPException(status_code=404, detail="없는 대시보드예요.")
    return {"status": "ok"}


# 파이프라인 그리기 (dativus-frontend/src/pages/PipeEditorPage.jsx). 저장만 한다. 코드는 화면이 만들고, 서버는 그 코드를 돌리지 않는다
from ai_core.pipe_doc import Doc as _PipeShape
from database import pipe_store as _pipe_store


class PipeDoc(BaseModel):
    title: str = Field("새 파이프라인", max_length=80)
    doc: _PipeShape = Field(default_factory=_PipeShape)


class PipeSave(PipeDoc):
    version: int = Field(ge=1)


@app.get("/api/v1/assistant/pipes")
async def pipe_list(token_payload: dict = Depends(verify_token)):
    return {"items": await asyncio.to_thread(_pipe_store.listing, _helper_user(token_payload))}


@app.post("/api/v1/assistant/pipes")
@limiter.limit("30/minute")
async def pipe_create(request: Request, body: PipeDoc, token_payload: dict = Depends(verify_token)):
    try:
        return await asyncio.to_thread(_pipe_store.create, _helper_user(token_payload), body.title.strip() or "새 파이프라인", body.doc.plain())
    except _pipe_store.Full:
        raise HTTPException(status_code=409, detail=f"파이프라인은 {_pipe_store.MAX_DOCS}개까지 저장할 수 있어요. 안 쓰는 것을 지워 주세요.")


class PipeColumn(BaseModel):
    name: str = Field(max_length=60)
    kind: str = Field("text", max_length=8)


class PipeTable(BaseModel):
    name: str = Field(max_length=120)
    columns: list[PipeColumn] = Field(default_factory=list, max_length=200)


class PipeAsk(BaseModel):
    say: str = Field(min_length=1, max_length=500)
    tables: list[PipeTable] = Field(default_factory=list, max_length=60)      # 그림에 이미 있는 읽기 상자들


@app.post("/api/v1/assistant/pipes/ask")
@limiter.limit("20/minute")
async def pipe_ask(request: Request, body: PipeAsk, token_payload: dict = Depends(verify_token)):
    """말로 그리기. 그림에 있는 표와 내 ERD의 표에서 찾는다. 그린 것을 돌려줄 뿐 저장하지 않는다."""
    user = _helper_user(token_payload)

    def draw() -> dict:
        from ai_core import pipe_say, sql_plan
        from ai_core.nodes import fill_blanks
        dbs = [pipe_say.tables_as_db([t.model_dump() for t in body.tables])]
        for item in _erd_store.listing(user)[:10]:
            if (d := _erd_store.get(user, item["id"])) and len(d["sql"]) < 100_000:
                dbs.append(pipe_say.folded(sql_plan.read(d["sql"]), d["sql"]))
        return pipe_say.plan(body.say, [d for d in dbs if d], fill_blanks)
    try:
        return await asyncio.to_thread(draw)
    except Exception as e:
        print(f"[말로 파이프라인 그리기 실패] {type(e).__name__}")
        raise HTTPException(status_code=503, detail="지금은 알아듣지 못했어요. 잠시 뒤 다시 해 주세요.")


@app.get("/api/v1/assistant/pipes/flow")
async def pipe_flow(token_payload: dict = Depends(verify_token)):
    """파이프라인끼리 어떻게 이어지나. /pipes/{doc_id}보다 먼저 있어야 한다"""
    return {"items": await asyncio.to_thread(_pipe_store.flow, _helper_user(token_payload))}


@app.get("/api/v1/assistant/pipes/{doc_id}")
async def pipe_get(doc_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    if not (doc := await asyncio.to_thread(_pipe_store.get, _helper_user(token_payload), str(doc_id))):
        raise HTTPException(status_code=404, detail="없는 파이프라인이에요.")
    return doc


@app.put("/api/v1/assistant/pipes/{doc_id}")
async def pipe_save(doc_id: uuid.UUID, body: PipeSave, token_payload: dict = Depends(verify_token)):
    from fastapi.responses import JSONResponse
    doc = await asyncio.to_thread(_pipe_store.save, _helper_user(token_payload), str(doc_id), body.title.strip() or "새 파이프라인", body.doc.plain(), body.version)
    if not doc:
        raise HTTPException(status_code=404, detail="없는 파이프라인이에요.")
    if "conflict" in doc:
        return JSONResponse({"detail": "다른 창에서 먼저 고쳤어요.", "now": doc["conflict"]}, status_code=409)
    return doc


@app.delete("/api/v1/assistant/pipes/{doc_id}")
async def pipe_drop(doc_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_pipe_store.remove, _helper_user(token_payload), str(doc_id)):
        raise HTTPException(status_code=404, detail="없는 파이프라인이에요.")
    return {"status": "ok"}


# ERD 편집 화면 (dativus-frontend/src/pages/ErdEditorPage.jsx). 원본은 SQL 글, layout은 표의 자리
class ErdSpot(BaseModel):
    x: float = Field(ge=-1e6, le=1e6)
    y: float = Field(ge=-1e6, le=1e6)


class ErdMemo(ErdSpot):
    id: str = Field(max_length=20)
    text: str = Field("", max_length=2000)
    color: int = Field(0, ge=0, le=20)


class ErdGroup(BaseModel):
    id: str = Field(max_length=20)
    name: str = Field(max_length=40)
    color: int = Field(0, ge=0, le=20)


class ErdExtra(BaseModel):
    memos: list[ErdMemo] = Field(default_factory=list, max_length=100)
    groups: list[ErdGroup] = Field(default_factory=list, max_length=20)
    member: dict[str, str] = Field(default_factory=dict, max_length=400)


class ErdDoc(BaseModel):
    title: str = Field("새 ERD", max_length=80)
    sql: str = Field("", max_length=200_000)
    layout: dict[str, ErdSpot] = Field(default_factory=dict, max_length=400)

    def spots(self) -> dict:
        return {k[:80]: v.model_dump() for k, v in self.layout.items()}

    extra: ErdExtra | None = None          # 메모지와 묶음. 이 칸을 모르는 옛 화면이 저장하면 있던 것을 그대로 둔다
    ignored: list[str] = Field(default_factory=list, max_length=300)      # "넘어가기"를 누른 지적

    def tidy(self) -> dict | None:
        return self.extra.model_dump() if self.extra else None

    def skip(self) -> list[str]:
        return [str(x)[:200] for x in self.ignored]


class ErdReview(BaseModel):
    sql: str = Field("", max_length=200_000)


class ErdAsk(ErdReview):
    say: str = Field(min_length=1, max_length=500)
    picked: str = Field("", max_length=200)


class ErdSave(ErdDoc):
    version: int = Field(ge=1)


@app.get("/api/v1/assistant/erds")
async def erd_list(token_payload: dict = Depends(verify_token)):
    return {"items": await asyncio.to_thread(_erd_store.listing, _helper_user(token_payload))}


@app.post("/api/v1/assistant/erds")
@limiter.limit("30/minute")
async def erd_create(request: Request, body: ErdDoc, token_payload: dict = Depends(verify_token)):
    try:
        return await asyncio.to_thread(_erd_store.create, _helper_user(token_payload), body.title.strip() or "새 ERD", body.sql, body.spots(), body.skip(), body.tidy())
    except _erd_store.Full:
        raise HTTPException(status_code=409, detail=f"ERD는 {_erd_store.MAX_DOCS}개까지 저장할 수 있어요. 안 쓰는 것을 지워 주세요.")


@app.post("/api/v1/assistant/erds/review")
@limiter.limit("240/minute")
async def erd_check(request: Request, body: ErdReview, token_payload: dict = Depends(verify_token)):
    """편집하는 동안의 점검. 모델 없이 규칙만 본다."""
    def look() -> list[dict]:
        from ai_core import erd, erd_fix, erd_review
        doc = erd.parse_ddl(body.sql)
        return erd_fix.plan(doc, erd_review.review(doc)) if doc["tables"] else []
    return {"items": await asyncio.to_thread(look)}


@app.post("/api/v1/assistant/erds/ask")
@limiter.limit("20/minute")
async def erd_ask(request: Request, body: ErdAsk, token_payload: dict = Depends(verify_token)):
    """말로 고치기. 할 일만 돌려주고 저장하지 않는다. 화면이 미리 보여 주고 사람이 적용한다."""
    from ai_core import erd_say
    from ai_core.nodes import fill_blanks
    try:
        return await asyncio.to_thread(erd_say.plan, body.sql, body.say, body.picked, fill_blanks)
    except Exception as e:
        print(f"[말로 ERD 고치기 실패] {type(e).__name__}")
        raise HTTPException(status_code=503, detail="지금은 알아듣지 못했어요. 잠시 뒤 다시 해 주세요.")


@app.get("/api/v1/assistant/erds/{doc_id}")
async def erd_get(doc_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    if not (doc := await asyncio.to_thread(_erd_store.get, _helper_user(token_payload), str(doc_id))):
        raise HTTPException(status_code=404, detail="없는 ERD예요.")
    return doc


@app.put("/api/v1/assistant/erds/{doc_id}")
async def erd_save(doc_id: uuid.UUID, body: ErdSave, token_payload: dict = Depends(verify_token)):
    from fastapi.responses import JSONResponse
    doc = await asyncio.to_thread(_erd_store.save, _helper_user(token_payload), str(doc_id), body.title.strip() or "새 ERD", body.sql, body.spots(), body.skip(), body.version, body.tidy())
    if not doc:
        raise HTTPException(status_code=404, detail="없는 ERD예요.")
    if "conflict" in doc:
        return JSONResponse({"detail": "다른 창에서 먼저 고쳤어요.", "now": doc["conflict"]}, status_code=409)
    return doc


class ErdKeep(BaseModel):
    label: str = Field(min_length=1, max_length=60)


@app.get("/api/v1/assistant/erds/{doc_id}/versions")
async def erd_versions(doc_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    """변경 기록. 고치는 동안 10분에 하나씩 저절로 남고, 이름을 붙여 남길 수도 있다"""
    return {"items": await asyncio.to_thread(_erd_store.versions, _helper_user(token_payload), str(doc_id))}


@app.get("/api/v1/assistant/erds/{doc_id}/versions/{version_id}")
async def erd_version(doc_id: uuid.UUID, version_id: int, token_payload: dict = Depends(verify_token)):
    if not 0 < version_id < 2**63 or not (v := await asyncio.to_thread(_erd_store.version, _helper_user(token_payload), str(doc_id), version_id)):
        raise HTTPException(status_code=404, detail="없는 기록이에요.")
    return v


@app.post("/api/v1/assistant/erds/{doc_id}/versions")
@limiter.limit("30/minute")
async def erd_keep(request: Request, doc_id: uuid.UUID, body: ErdKeep, token_payload: dict = Depends(verify_token)):
    label = " ".join(body.label.replace("\x00", "").split())
    if not label or not await asyncio.to_thread(_erd_store.keep, _helper_user(token_payload), str(doc_id), label):
        raise HTTPException(status_code=404 if label else 422, detail="없는 ERD예요." if label else "이름을 적어 주세요.")
    return {"status": "ok"}


@app.delete("/api/v1/assistant/erds/{doc_id}")
async def erd_delete(doc_id: uuid.UUID, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_erd_store.remove, _helper_user(token_payload), str(doc_id)):
        raise HTTPException(status_code=404, detail="없는 ERD예요.")
    return {"status": "ok"}


# 데스크톱 Dati와 할 일 맞추기 (dativus-desktop/src/engine/todosync.js)
class TodoSyncAdd(BaseModel):
    key: str = Field(max_length=80)
    text: str = Field(max_length=1000)
    at: Optional[float] = Field(None, ge=0, le=4102444800000)   # 2100년까지


class TodoRang(BaseModel):
    at: float = Field(ge=0, le=4102444800000)


@app.get("/api/v1/assistant/sync/todos")
async def todo_sync_list(token_payload: dict = Depends(verify_token)):
    return await asyncio.to_thread(_helper.sync_list, _helper_user(token_payload))


@app.post("/api/v1/assistant/sync/todos")
async def todo_sync_add(body: TodoSyncAdd, token_payload: dict = Depends(verify_token)):
    try:
        return await asyncio.to_thread(_helper.sync_add, _helper_user(token_payload), body.key, body.text, body.at)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/v1/assistant/sync/todos/{todo_id}/rang")
async def todo_sync_rang(todo_id: int, body: TodoRang, token_payload: dict = Depends(verify_token)):
    return {"ok": await asyncio.to_thread(_helper.sync_rang, _helper_user(token_payload), todo_id, body.at)}


@app.post("/api/v1/assistant/todos/due")
async def todo_due(token_payload: dict = Depends(verify_token)):
    """시각이 된 알림을 한 번만 꺼낸다 (화면이 30초마다 묻는다)."""
    return {"items": await asyncio.to_thread(_helper.due, _helper_user(token_payload))}


@app.post("/api/v1/assistant/todos/{todo_id}/done")
async def todo_done(todo_id: int, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_helper.finish, _helper_user(token_payload), todo_id):
        raise HTTPException(status_code=404, detail="없는 할 일이에요.")
    return {"status": "ok"}


@app.delete("/api/v1/assistant/todos/{todo_id}")
async def todo_delete(todo_id: int, token_payload: dict = Depends(verify_token)):
    if not await asyncio.to_thread(_helper.remove, _helper_user(token_payload), todo_id):
        raise HTTPException(status_code=404, detail="없는 할 일이에요.")
    return {"status": "ok"}


# ── Dati 목소리 (개인용, 허락된 계정만) ─────────────────────────────────────
from ai_core import voice as _voice


class VoiceRequest(BaseModel):
    text: str
    tone: Optional[str] = None


@app.get("/api/v1/voice/status")
async def voice_status(token_payload: dict = Depends(verify_token)):
    """Dati가 목소리 메뉴를 보여 줄지 정한다. 허락된 계정이 아니면 enabled=false."""
    return _voice.status(str(token_payload.get("user_id") or ""))


@app.post("/api/v1/voice/speak")
async def voice_speak(req: VoiceRequest, token_payload: dict = Depends(verify_token)):
    """글을 Dati 목소리(wav)로 흘려 보낸다. 만들면서 바로 보내서 첫 소리가 빨리 나온다."""
    if not _voice.is_allowed(str(token_payload.get("user_id") or "")):
        raise HTTPException(status_code=403, detail="이 계정은 목소리를 쓸 수 없습니다.")
    if not _voice.voice_url():
        raise HTTPException(status_code=503, detail="목소리 서버가 꺼져 있습니다.")
    text = _voice.clean_text(req.text)
    if not text:
        raise HTTPException(status_code=400, detail="읽을 글이 없습니다.")
    gen = _voice.stream(text, _voice.pick_emotion(req.tone))
    try:
        first = await gen.__anext__()   # 목소리 서버 오류는 여기서 잡아 502로 돌려준다
    except StopAsyncIteration:
        raise HTTPException(status_code=502, detail="목소리 서버가 빈 소리를 보냈습니다.")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"목소리를 만들지 못했습니다: {e}")

    async def body():
        yield first
        async for c in gen:
            yield c

    return StreamingResponse(body(), media_type="audio/wav", headers={"Cache-Control": "no-store"})
