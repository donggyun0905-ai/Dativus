"""SQL 짜기: 모델은 빈칸만 고르고(여기서는 흉내) 조립·고치기·돌려 보기는 코드가 한다."""
import re
import datetime as dt
import json

import pytest

from ai_core import sql_plan as sp
from ai_core import sql_writer as w

DAY = dt.date(2026, 12, 24)
BIKE = "\n테이블: users(id, name), stations(id, name), rentals(id, user_id, start_station_id, started_at, ended_at), payments(id, rental_id, amount, paid_at)"
BLOG = "\n테이블: users(id, name), posts(id, user_id, title, created_at), comments(id, post_id, user_id), likes(id, post_id, user_id)"


def never(*_):
    raise AssertionError("모델에게 SQL을 쓰게 하지 않는다")


def made(q, **plan):
    got = w.write(q, never, today=DAY, fill=lambda *_: json.dumps({"기간칸": "없음", "조건": [], **plan}, ensure_ascii=False))
    assert got["tries"] == 0 and got["run"]["ok"], got
    return " ".join(got["sql"].split()), got


@pytest.mark.parametrize("q,yes", [
    ("회원별 주문 수 구하는 SQL 짜줘", True), ("PostgreSQL에서 지난달 매출 뽑는 쿼리 작성해줘", True), ("SQL로 사용자별 마지막 주문 1건만 뽑는 쿼리 짜줘", True),
    ("SQL이 뭐야?", False), ("이 SQL 설명해줘", False), ("JPA로 회원 조회하는 쿼리 짜줘", False), ("파이썬으로 SQL 실행하는 코드 짜줘", False), ("회원 테이블 만드는 SQL 짜줘", False),
    ("SELECT id FROM users 이 쿼리 고쳐서 써줘", False), ("SQL 조인이 느린데 인덱스를 어떻게 걸어야 해?", False), ("재고를 수정하는 SQL 짜줘", False),
])
def test_wants(q, yes):
    assert w.wants(q) is yes


@pytest.mark.parametrize("q,start,end", [
    ("이번 달", "2026-12-01", "2027-01-01"), ("지난달", "2026-11-01", "2026-12-01"), ("12월", "2026-12-01", "2027-01-01"), ("2024년 2월", "2024-02-01", "2024-03-01"), ("최근 7일", "2026-12-18", "2026-12-25"),
    ("이번 주", "2026-12-21", "2026-12-28"), ("작년", "2025-01-01", "2026-01-01"), ("어제", "2026-12-23", "2026-12-24"),
])
def test_period(q, start, end):
    assert tuple(map(str, w.period(q + " 매출", DAY)[1:])) == (start, end)


def test_last_month_in_january():
    assert str(w.period("지난달", dt.date(2027, 1, 5))[1]) == "2026-12-01"


@pytest.mark.parametrize("q,want", [
    ("회원별 주문 횟수와 총 구매 금액을 구하는 SQL 짜줘", [("주문 횟수", "개수"), ("총 구매 금액", "합계")]), ("학생별 가장 높은 점수를 구하는 쿼리 짜줘", [("가장 높은 점수", "최대")]),
    ("댓글이 가장 많은 글 5개를 뽑는 SQL 짜줘", [("댓글 수", "개수")]), ("영화별 판매 수와 매출을 매출이 높은 순으로 구하는 SQL 짜줘", [("판매 수", "개수"), ("매출", "합계")]),
    ("과목을 3개 이상 듣는 학생을 뽑는 SQL 짜줘", [("과목 수", "개수")]), ("이번 달 주문 수를 구하는 SQL 짜줘", [("주문 수", "개수")]),
])
def test_numbers_asked_for(q, want):
    assert sp.wanted(q) == want


@pytest.mark.parametrize("q,kind", [("한 번도 주문하지 않은 회원을 찾는 SQL", "missing"), ("결제 기록이 없는 대여를 찾는 SQL", "missing"), ("주문이 없는 회원도 0으로 나오게 회원별 주문 건수", "aggregate"),
                                    ("회원별 마지막 주문 1건만 뽑는 쿼리", "latest"), ("아직 반납하지 않은 대여 목록", "list"), ("상태별 주문 건수", "aggregate")])
def test_intent(q, kind):
    assert sp.intent(q) == kind


def test_the_question_that_went_wrong():
    """12/24 성능 시험: 횟수가 결제 수만큼 불어나고, 31일이 빠지고, 동명이인이 합쳐졌다."""
    sql, got = made("회원별 이번 달 이용 횟수와 총 결제 금액을 구하는 SQL 짜줘." + BIKE, **{"무엇별": "users", "1. 이용 횟수": "rentals", "2. 총 결제 금액": "payments.amount", "기간칸": "payments.paid_at"})
    assert "COUNT(DISTINCT r.id)" in sql and "LEFT JOIN payments" in sql and "GROUP BY u.id, u.name" in sql
    assert "r.started_at >= '2026-12-01' AND r.started_at < '2027-01-01'" in sql            # 기간은 결제한 때가 아니라 이용한 때
    assert "이렇게 읽었어요" in got["answer"] and "2026-12-31" in got["answer"]


def test_two_branches_are_summed_apart():
    sql, _ = made("글별 댓글 수와 좋아요 수를 구하는 SQL 짜줘. 없는 글도 0으로" + BLOG, **{"무엇별": "posts", "1. 댓글 수": "comments", "2. 좋아요 수": "likes"})
    assert sql.count("GROUP BY") == 2 and sql.count("LEFT JOIN") == 2 and "COALESCE" in sql


def test_received_likes_are_not_given_likes():
    sql, _ = made("회원별 쓴 글 수와 받은 좋아요 수를 구하는 SQL 짜줘" + BLOG, **{"무엇별": "users", "1. 쓴 글 수": "posts", "2. 받은 좋아요 수": "likes"})
    assert "l.post_id = p.id" in sql and "l.user_id" not in sql


def test_made_up_conditions_are_dropped():
    sql, _ = made("회원별 대여 횟수를 구하는 SQL 짜줘" + BIKE, **{"무엇별": "users", "1. 대여 횟수": "rentals", "조건": [{"칸": "users.name", "비교": "=", "값": "completed"}, {"칸": "rentals.ended_at", "비교": "비어 있음", "값": ""}]})
    assert "WHERE" not in sql


def test_named_empty_column():
    sql, _ = made("아직 반납하지 않은 대여 목록을 뽑는 SQL 짜줘. ended_at이 비어 있으면 타는 중이야" + BIKE, **{"뽑을것": "rentals", "한일이있는": "없음"})
    assert "WHERE r.ended_at IS NULL" in sql


def test_missing_and_latest_and_top():
    assert "NOT EXISTS" in made("한 번도 빌리지 않은 회원을 찾는 SQL 짜줘" + BIKE, 찾을것="users", 없는것="rentals")[0]
    assert "NOT EXISTS" in made("결제 기록이 없는 대여를 찾는 SQL 짜줘" + BIKE, 찾을것="payments", 없는것="rentals")[0]        # 거꾸로 골라도
    assert "PARTITION BY user_id ORDER BY started_at DESC, id DESC" in made("회원별 마지막 대여 1건만 뽑는 SQL 짜줘" + BIKE, 무엇별="users", 뽑을것="rentals", 시각칸="rentals.started_at")[0]
    assert made("가장 많이 빌린 회원 3명을 뽑는 SQL 짜줘" + BIKE, **{"무엇별": "users", "1. 빌린 횟수": "rentals"})[0].endswith("DESC, u.id LIMIT 3")


def test_nonsense_pair_is_asked_again_without_it(monkeypatch):
    monkeypatch.setattr(w.sql_ask, "build", lambda *_: None)      # 모델에게 빈칸을 묻는 길
    asked = []

    def fill(_s, _u, form):
        asked.append(form["properties"]["무엇별"]["enum"])
        return json.dumps({"무엇별": "comments" if len(asked) == 1 else "posts", "1. 댓글 수": "comments", "기간칸": "없음", "조건": []}, ensure_ascii=False)
    got = w.write("글별 댓글 수를 구하는 SQL 짜줘" + BLOG, never, today=DAY, fill=fill)
    assert got["tries"] == 0 and "comments" not in asked[1] and "FROM posts" in got["sql"]


# ── 모델이 직접 쓴 SQL을 고치는 길 ────────────────────────────

BAD = """```sql
SELECT u.name, COUNT(r.id) AS c, SUM(p.amount) AS s FROM users u JOIN rentals r ON r.user_id = u.id JOIN payments p ON p.rental_id = r.id
WHERE r.started_at >= '2026-12-01' AND r.started_at < '2026-12-31' GROUP BY u.name;
```"""


def test_model_sql_is_repaired():
    got = w.write("회원별 이번 달 이용 횟수와 결제 금액 구하는 SQL 짜줘" + BIKE, lambda *_: BAD, today=DAY)
    sql = " ".join(got["sql"].split())
    assert "COUNT(DISTINCT r.id)" in sql and "'2027-01-01'" in sql and "GROUP BY u.id, u.name" in sql and "LEFT JOIN payments" in sql
    assert got["tries"] == 1 and got["run"]["ok"] and "고친 것" in got["answer"]


def test_sum_is_folded_before_the_join():
    sql, done = w.repair("SELECT u.id, SUM(o.total) AS t, COUNT(v.id) AS c FROM users u JOIN orders o ON o.user_id = u.id LEFT JOIN reviews v ON v.user_id = u.id GROUP BY u.id", w.ddl_of("orders(id, user_id, total), reviews(id, user_id), users(id, name)"))
    assert done and not [f for f in w.sr.review(sql, w.ddl_of("orders(id, user_id, total), reviews(id, user_id), users(id, name)")) if f.level == "위험"]


def test_what_cannot_be_fixed_is_said(monkeypatch):
    monkeypatch.setattr(w.sql_ask, "build", lambda *_: None)      # 모델이 통째로 쓰는 길
    got = w.write("회원별 대여 횟수 구하는 SQL 짜줘" + BIKE, lambda *_: "```sql\nSELECT u.nickname FROM users u\n```", today=DAY)
    assert got["tries"] == 2 and "그대로 쓰면 안 돼요" in got["answer"] and "nickname" in got["answer"]
    assert "제대로 쓰지 못했어요" in w.write("회원별 대여 횟수 구하는 SQL 짜줘", lambda *_: "모르겠어요", today=DAY)["answer"]


def test_without_tables_it_guesses_and_says_so():
    def fill(system, _u, form):
        if "표" in form["properties"]:
            return json.dumps({"표": [{"이름": "users", "칸": ["id", "name"]}, {"이름": "orders", "칸": ["user_id", "created_at"]}]}, ensure_ascii=False)
        return json.dumps({"무엇별": "users", "뽑을것": "orders", "시각칸": "orders.created_at"}, ensure_ascii=False)
    got = w.write("사용자별 마지막 주문 1건만 뽑는 쿼리 짜줘", never, today=DAY, fill=fill)
    assert "PARTITION BY user_id" in got["sql"] and "짐작하고" in got["answer"] and "`orders(id, user_id, created_at)`" in got["answer"]


def test_without_tables_it_says_the_names_are_guesses():
    a = w.write("회원별 주문 수 구하는 SQL 짜줘", lambda *_: "```sql\nSELECT u.id, COUNT(o.id) FROM users u JOIN orders o ON o.user_id = u.id GROUP BY u.id\n```", today=DAY)["answer"]
    assert "짐작이에요" in a and "`users`" in a


@pytest.mark.parametrize("sql", ["ATTACH DATABASE '/tmp/x.db' AS x", "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT COUNT(*) FROM n", "SELECT hex(zeroblob(2000000000))", "DELETE FROM users"])
def test_the_try_out_cannot_do_harm(sql):
    assert w.run(sql, w.ddl_of("users(id, name)"))["ok"] is not True


def test_movies_have_a_singular():
    assert sp.read(w.ddl_of("movies(id, title), screenings(id, movie_id, starts_at)")).links == {("screenings", "movie_id"): "movies"}


def test_exam_questions_all_come_here():
    from pathlib import Path
    for name in ("cases_sql.jsonl", "cases_sql_holdout.jsonl"):
        for line in (Path(__file__).parent.parent / "evalset" / name).read_text(encoding="utf-8").splitlines():
            c = json.loads(line)
            assert w.wants(c["query"]), c["query"]
            assert w.run(c["reference"], w.ddl_of(c["query"]), w.period(c["query"], DAY))["rows"], c["id"]      # 정답이 0줄이면 맞았는지 알 수 없다


RAIL = """CREATE TABLE route (route_id NUMBER PRIMARY KEY, route_name VARCHAR2(50));
CREATE TABLE train (train_id NUMBER PRIMARY KEY, route_id NUMBER REFERENCES route(route_id));
CREATE TABLE reservation (reservation_id NUMBER PRIMARY KEY, train_id NUMBER REFERENCES train(train_id), total_amount NUMBER(10),
  status VARCHAR2(12) -- HOLD / CONFIRMED / CANCELED
);
"""


def test_common_words_and_states_are_matched_by_code():
    """12/25: "노선별 확정된 예약"을 열차별로 읽고 '확정된'을 말없이 빠뜨렸다."""
    q = "노선별 확정된 예약의 총 금액을 구하는 SQL 짜줘"
    form = sp.schema(sp.read(RAIL), "aggregate", q)
    assert form["properties"]["무엇별"]["enum"] == ["route"]
    said = sp.wanted(q)[0][0]
    got = w.write(q, never, RAIL, today=DAY, fill=lambda *_: json.dumps({"무엇별": "route", f"1. {said}": "reservation.total_amount", "기간칸": "없음", "조건": []}, ensure_ascii=False))
    assert "status = 'CONFIRMED'" in got["sql"] and "SUM(re.total_amount)" in got["sql"]


def test_a_condition_left_out_is_said():
    ddl = RAIL.replace(" -- HOLD / CONFIRMED / CANCELED", "")
    q = "노선별 확정된 예약의 총 금액을 구하는 SQL 짜줘"
    got = w.write(q, never, ddl, today=DAY, fill=lambda *_: json.dumps({"무엇별": "route", f"1. {sp.wanted(q)[0][0]}": "reservation.total_amount", "기간칸": "없음", "조건": []}, ensure_ascii=False))
    assert re.search(r"“확정(?:된)?”(?: 조건은 넣지 못했어요|을\(를\) 반영하지 못했으니)", got["answer"])


def test_big_designs_are_narrowed_to_what_was_asked():
    ddl = RAIL + "CREATE TABLE cancellation (cancel_id NUMBER PRIMARY KEY, reservation_id NUMBER REFERENCES reservation(reservation_id), canceled_at TIMESTAMP);\n" + "".join(f"CREATE TABLE other{i} (id INT PRIMARY KEY, name TEXT);\n" for i in range(20))
    db = sp.read(ddl)
    small = sp.focus("노선별 확정된 예약의 총 금액을 구하는 SQL 짜줘", db)
    assert {"route", "train", "reservation"} <= set(small.cols) and not any(t.startswith("other") for t in small.cols)
    assert sp.focus("이상한 부탁 SQL 짜줘", db) is db
    form = sp.schema(db, "aggregate", "이번 달 취소 건수를 구하는 SQL 짜줘")
    assert form["properties"]["1. 취소 건수"]["enum"] == ["cancellation"]


def test_goes_down_the_tree_even_if_a_side_road_is_shorter():
    """노선 → 열차 → 예약보다 노선 → 기점역 → 예약이 짧지만, 역으로 돌아가면 뜻이 다르다."""
    ddl = "CREATE TABLE station (station_id INT PRIMARY KEY); " + RAIL.replace("route_name VARCHAR2(50)", "origin_station_id INT REFERENCES station(station_id)").replace("train_id NUMBER REFERENCES train(train_id), total", "train_id NUMBER REFERENCES train(train_id), from_station_id INT REFERENCES station(station_id), total")
    db = sp.read(ddl)
    plan = {"무엇별": "route", "1. 예약 수": "reservation", "기간칸": "없음", "조건": []}
    assert "JOIN train" in sp.build("노선별 예약 수 구하는 SQL 짜줘", db, "aggregate", plan, None) and "station s" not in sp.build("노선별 예약 수 구하는 SQL 짜줘", db, "aggregate", plan, None)


def test_summing_over_mixed_states_is_pointed_out():
    q = "노선별 예약의 총 금액을 구하는 SQL 짜줘"
    fill = lambda *_: json.dumps({"무엇별": "route", f"1. {sp.wanted(q)[0][0]}": "reservation.total_amount", "기간칸": "없음", "조건": []}, ensure_ascii=False)
    assert "HOLD / CONFIRMED / CANCELED" in w.write(q, never, RAIL, today=DAY, fill=fill)["answer"]
