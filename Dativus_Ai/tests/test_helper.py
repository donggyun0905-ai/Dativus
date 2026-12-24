import pytest

from ai_core import helper, private


class Fake:
    MAX_OPEN = 2

    class Full(RuntimeError):
        pass

    def __init__(self):
        self.rows, self.n = [], 0

    def open_items(self, u):
        return [r for r in self.rows if r["user"] == u]

    def add(self, u, text, at=None, timed=False, repeat=""):
        if len(self.open_items(u)) >= self.MAX_OPEN:
            raise self.Full()
        self.n += 1
        r = {"id": self.n, "user": u, "text": text, "at": at, "timed": timed, "repeat": repeat}
        self.rows.append(r)
        return r

    def finish(self, u, i, now):
        r = next((r for r in self.rows if r["id"] == i and r["user"] == u), None)
        if r and not r["repeat"]:
            self.rows.remove(r)
        return r

    def remove(self, u, i):
        r = next((r for r in self.rows if r["id"] == i and r["user"] == u), None)
        if r:
            self.rows.remove(r)
        return r


@pytest.fixture
def db(monkeypatch):
    f = Fake()
    monkeypatch.setattr(helper, "store", f)
    return f


def test_flow(db):
    say = lambda q, u="a": helper.answer(q, u, True)
    assert "내일 오후 3시" in say("내일 3시에 회의 알려줘")
    assert "우유 사기" in say("우유 사기 할 일에 추가해줘")
    assert "가득" in say("빵 사기 할 일에 추가해줘")
    assert "할 일 2개" in say("할 일 보여줘")
    assert "없어요" in say("할 일 보여줘", "b")          # 다른 사람 것은 안 보인다
    assert helper.wants("2번 끝", "a") and not helper.wants("2번 끝", "b") and not helper.wants("5번 끝", "a")
    assert "우유 사기" in say("2번 끝")
    assert helper.wants("회의 끝났어", "a") and not helper.wants("시험 끝났어", "a")
    assert "모두 끝냈어요" in say("회의 끝났어")


def test_team_is_closed(db):
    assert "개인 공간" in helper.answer("할 일 보여줘", "a", False)
    helper.answer("내일 3시에 회의 알려줘", "a", False)
    assert db.rows == []


def test_store_down(monkeypatch):
    class Down(Fake):
        def open_items(self, u):
            raise OSError("db")
    monkeypatch.setattr(helper, "store", Down())
    assert helper.answer("할 일 보여줘", "a", True) == helper.DOWN
    assert not helper.wants("1번 끝", "a")


def test_box(db):
    v = helper.add_from_box("a", "내일 3시 치과")
    assert v["text"] == "치과" and v["when"] == "내일 오후 3시"
    assert helper.add_from_box("a", "그냥 적기")["when"] == ""
    with pytest.raises(ValueError):
        helper.add_from_box("a", "   ")


def test_todo_answers_are_masked_from_llm_history():
    h = [{"role": "user", "content": "할 일 보여줘"}, {"role": "ai", "content": "할 일 1개예요. 병원"}]
    assert "병원" not in private.mask_history(h)[1]["content"]


def test_sync_list_hides_user_number_and_uses_ms(db):
    helper.answer("내일 3시에 회의 알려줘", "a", True)
    got = helper.sync_list("a")
    assert got["owner"] != "a" and len(got["owner"]) == 16 and got["owner"] != helper.sync_list("b")["owner"]
    i = got["items"][0]
    assert i["timed"] and isinstance(i["at"], int) and i["text"] == "회의" and helper.sync_list("b")["items"] == []
    with pytest.raises(ValueError):
        helper.sync_add("a", "k", "  ", None)
