"""P2 만족도 추정·반응 고르기·에이전트 점수 (LLM 없이)."""
import numpy as np
from ai_core import feedback as fb


def test_followup_signals():
    assert fb.judge_followup("파이썬 정렬", "아니 그게 아니라 역순으로") == "negative"
    assert fb.judge_followup("에러 고쳐줘", "여전히 같은 에러 나") == "negative"
    assert fb.judge_followup("에러 고쳐줘", "오 됐다 고마워") == "positive"
    assert fb.judge_followup("에러 고쳐줘", "에러 고쳐줘") == "negative"
    assert fb.judge_followup("에러 고쳐줘", "점심 뭐 먹지") == "neutral"
    assert fb.judge_followup("", "고마워") == "neutral"


def test_followup_repeat_by_meaning():
    enc = lambda xs: np.array([[1.0, 0.0], [0.99, 0.141]])
    assert fb.judge_followup("리액트 빌드 에러 해결법", "리액트 빌드할 때 에러 어떻게 고쳐", enc) == "negative"


def test_reactions():
    assert fb.pick_reaction("오늘 너무 힘들다", "푹 쉬세요", "general_agent") == "user_tired"
    assert fb.pick_reaction("이거 맞아? 2+2=4", "네, 맞습니다.", "general_agent") == "user_correct"
    assert fb.pick_reaction("2+2=5 맞지?", "아니요, 4입니다.", "general_agent") == "user_wrong"
    assert fb.pick_reaction("캐시를 레디스로 하면 어때?", "좋은 생각이에요.", "expert_agent") == "idea_ok"
    assert fb.pick_reaction("캐시를 레디스로 하면 어때?", "레디스보다는 로컬 캐시를 추천해요.", "expert_agent") == "suggest_better"
    assert fb.pick_reaction("정렬 코드 짜줘", "```py\nsorted(x)\n```", "coding_math_agent") == "task_done"
    assert fb.pick_reaction("도커가 뭐야?", "컨테이너 도구예요.", "general_agent") == "answer_info"
    assert fb.pick_reaction("다시 설명해줘", "네", "general_agent", "negative") == "answer_missed"


def test_stats(tmp_path):
    s = fb.AgentStats(str(tmp_path / "f.json"))
    assert s.rate("expert_agent") == 0.5
    for _ in range(3):
        s.add("expert_agent", "positive")
    s.add("expert_agent", "neutral")
    assert s.rate("expert_agent") == 0.8 and s.bonus("expert_agent") > 0
    assert fb.AgentStats(str(tmp_path / "f.json")).rate("expert_agent") == 0.8   # 파일로 남음
