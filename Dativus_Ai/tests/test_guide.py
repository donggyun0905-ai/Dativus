import pathlib

import pytest

from ai_core import guide


@pytest.mark.parametrize("q", ["뭐 할 수 있어?", "너 뭐 할 수 있어?", "넌 뭘 할 줄 알아?", "할 수 있는 게 뭐야?", "할 수 있는 거 알려줘",
                               "무슨 기능 있어?", "어떤 기능이 있어?", "기능 목록 보여줘", "도움말", "사용법 알려줘", "뭘 도와줄 수 있어?",
                               "이거 어떻게 쓰는 거야?", "Dati는 뭐 할 수 있어?"])
def test_help(q):
    assert guide.is_help(q)


@pytest.mark.parametrize("q", ["파이썬으로 뭐 할 수 있어?", "도커 사용법 알려줘", "이거 어떻게 해?", "안녕", "주말에 뭐 하지?",
                               "React 기능 목록 정리해줘", "어제 내가 뭐 했지?", "", "useEffect는 어떻게 쓰는 거야?"])
def test_not_help(q):
    assert not guide.is_help(q)


def test_answer_hides_private_in_team():
    assert "어제 내가 뭐 했지?" in guide.answer(True)
    team = guide.answer(False)
    assert "어제 내가 뭐 했지?" not in team and "개인 공간" in team


def test_same_list_as_screen():
    js = pathlib.Path(__file__).resolve().parents[2] / "dativus-frontend/src/utils/features.js"
    if not js.exists():
        pytest.skip("화면 소스가 없는 곳")
    text = js.read_text(encoding="utf-8")
    for f in guide.FEATURES:
        assert f.title in text and f.say.replace("\n", "\\n") in text, f.title
