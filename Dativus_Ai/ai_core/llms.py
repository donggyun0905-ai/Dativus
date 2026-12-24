from langchain_groq import ChatGroq
from langchain_community.chat_models import ChatOllama
import os

from ai_core import active_model as _active_model
from ai_core import local_only as _local_only

# 🌐 1. 메인 엔진 (외부 API - 고성능/빠른 속도)
# 주로 초안 작성(External LLM)과 1차 판단에 사용됩니다.
external_llm = ChatGroq(
    temperature=0.2, # 관리자와 초안 작성용이므로 약간의 일관성 유지
    model_name=os.getenv("GROQ_MAIN_MODEL", "openai/gpt-oss-120b"),   # llama3-70b-8192는 Groq에서 내려감
    api_key=os.environ.get("GROQ_API_KEY"),
    max_retries=1 # 💡 에러 시 빠르게 Fallback(로컬)으로 넘어가도록 재시도 횟수 제한
)

# 🏠 2. 보조 엔진 (로컬 LLM - 무비용/검수 및 비상용)
# O/X 검수(Critic)와 Groq 한도 초과 시 비상용으로 사용됩니다.
local_llm = ChatOllama(
    model=_active_model.name(),  # LOCAL_LLM_MODEL 또는 켜 둔 학습 모델. 서버 사양에 맞춰 .env로 바꾼다 (예: qwen2.5:7b)
    temperature=0.1,
    base_url=os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
    keep_alive=_local_only.KEEP_ALIVE if _local_only.on() else None,   # nodes.py와 같은 값 (마지막 요청 값을 따름)
)