"""ERD에 적힌 우리말 이름으로 표와 칸을 찾기. 12/26 큰 ERD 시험에서 나온 것들."""
import datetime as dt

import pytest

from ai_core import erd, erd_review, sql_label, sql_plan, sql_writer as w

DAY = dt.date(2026, 12, 26)
DDL = """CREATE TABLE members (  -- 회원
  member_id BIGINT PRIMARY KEY,
  name TEXT NOT NULL,
  grade TEXT  -- 등급: BRONZE, GOLD
);
CREATE TABLE leave_requests (
  leave_request_id BIGINT PRIMARY KEY,
  member_id BIGINT NOT NULL REFERENCES members(member_id),
  kind VARCHAR(20) NOT NULL,  -- 휴가 종류: YEAR, SICK
  fee NUMERIC(12,2),  -- 처리 비용
  starts_on DATE NOT NULL,
  requested_at TIMESTAMP NOT NULL  -- 신청 시각
);
COMMENT ON TABLE leave_requests IS '휴가 신청';
CREATE TABLE exam_scores (  -- 시험 점수
  id BIGINT PRIMARY KEY, member_id BIGINT NOT NULL REFERENCES members(member_id), "takenAt" TIMESTAMP);
CREATE TABLE "order" (  -- 주문
  id BIGINT PRIMARY KEY, "memberId" BIGINT NOT NULL REFERENCES members(member_id));
"""


def never(*_):
    raise AssertionError("모델을 부르면 안 된다")


def sql(q):
    got = w.write(q + " SQL 짜줘", never, DDL, today=DAY, fill=never)
    assert not got["unmet"], got["unmet"]
    return " ".join(got["sql"].split())


@pytest.mark.parametrize("q,parts", [
    ("회원별 휴가 신청 건수", ["FROM leave_requests", "COUNT(*)", "GROUP BY m.member_id", "ORDER BY m.member_id"]),
    ("휴가 종류별 휴가 신청 건수", [".kind", "COUNT(*)"]),
    ("월별 처리 비용 합계", ["SUM(", ".fee)", "requested_at"]),                      # 시작일이 아니라 신청한 때
    ("회원별 시험 점수 건수", ["FROM exam_scores", "COUNT(*)"]),
    ("시험 점수가 하나도 없는 회원 목록", ["NOT EXISTS", "exam_scores"]),
    ("휴가 신청이 없는 회원도 0으로 나오게 회원별 휴가 신청 수", ["LEFT JOIN leave_requests", "COUNT("]),
    ("휴가 종류가 SICK인 휴가 신청만 회원별로 세는", ["kind = 'SICK'", "GROUP BY"]),
    ("회원 하나당 평균 휴가 신청 수", ["FROM members", "/ COUNT(*)"]),
    ("회원별 주문 건수", ['FROM "order"', '."memberId"']),
    ("월별 시험 점수 건수", ['"takenAt"']),
    ("등급별 비율", ["m.grade", "SUM(COUNT(*)) OVER ()"]),
])
def test_reads_the_names_written_in_the_erd(q, parts):
    s = sql(q)
    for p in parts:
        assert p in s, s


def test_names_only():
    assert sql_label.clean("결제 수단: CARD, BANK") == "결제 수단"
    assert sql_label.clean("수정하면 안 됩니다") == sql_label.clean("the user") == sql_label.clean("월") == ""
    db = sql_plan.read(DDL)
    assert db.labels == {"회원": "members", "휴가신청": "leave_requests", "시험점수": "exam_scores", "주문": "order"}
    assert sql_label.join("휴가 종류별 휴가 신청 건수\n테이블: 휴가 신청", db) == "휴가종류별 휴가신청 건수\n테이블: 휴가 신청"


def test_quotes_only_what_needs_them():
    assert sql_label.quote("SELECT o.memberId, 'order' FROM order o ORDER BY o.memberId", DDL) == """SELECT o."memberId", 'order' FROM "order" o ORDER BY o."memberId\""""
    assert sql_label.quote("SELECT a FROM b", 'CREATE TABLE "b" ("a" INT);') == "SELECT a FROM b"


def test_two_ways_to_the_same_table_are_said():
    ddl = """CREATE TABLE course (id INT PRIMARY KEY, title TEXT); -- 강의
CREATE TABLE lesson (id INT PRIMARY KEY, course_id INT REFERENCES course(id));
CREATE TABLE enrollment (id INT PRIMARY KEY, course_id INT REFERENCES course(id));
CREATE TABLE attendance (  -- 출석
  id INT PRIMARY KEY, enrollment_id INT REFERENCES enrollment(id), lesson_id INT REFERENCES lesson(id));"""
    assert "가는 길이 둘" in w.write("강의별 출석 건수 SQL 짜줘", never, ddl, today=DAY, fill=never)["answer"]


def test_review_does_not_blame_what_is_right():
    said = lambda ddl: " ".join(f.what for f in erd_review.review(erd.parse_ddl(ddl)))
    base = "CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE products (id INT PRIMARY KEY, price INT);"
    assert "하나만 담을" not in said(base + "CREATE TABLE carts (id INT PRIMARY KEY, user_id INT REFERENCES users(id), product_id INT REFERENCES products(id), quantity INT);")
    assert "짝이 두 번" not in said("CREATE TABLE inquiries (id INT PRIMARY KEY); CREATE TABLE agents (id INT PRIMARY KEY); CREATE TABLE inquiry_replies (id INT PRIMARY KEY, inquiry_id INT REFERENCES inquiries(id), agent_id INT REFERENCES agents(id), content TEXT);")
    assert [c["name"] for c in erd.parse_ddl("CREATE TABLE s (key VARCHAR(20) NOT NULL, v INT, KEY ix (v));")["tables"][0]["columns"]] == ["key", "v"]
