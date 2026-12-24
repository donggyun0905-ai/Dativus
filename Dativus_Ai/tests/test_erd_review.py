import copy
import re

import pytest

from ai_core import erd
from ai_core import erd_review as er


def found(sql):
    return er.review(erd.parse_ddl(sql))


def says(sql, word, level=None):
    return [f for f in found(sql) if word in f.what and (level is None or f.level == level)]


USERS = "CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(100) UNIQUE, updated_at TIMESTAMP);"
PRODUCTS = "CREATE TABLE products (id BIGINT PRIMARY KEY, name TEXT, price DECIMAL(12,2), updated_at TIMESTAMP);"

# (이름, 문제가 있는 SQL, 찾아야 할 말, 고친 SQL)
CASES = [
    ("기본 키 없음", "CREATE TABLE logs (msg TEXT);", "기본 키가 없", "CREATE TABLE logs (id BIGINT PRIMARY KEY, msg TEXT);"),
    ("돈이 FLOAT", "CREATE TABLE pays (id INT PRIMARY KEY, amount FLOAT);", "돈을 FLOAT", "CREATE TABLE pays (id INT PRIMARY KEY, amount DECIMAL(12,2));"),
    ("돈이 DOUBLE PRECISION", "CREATE TABLE pays (id INT PRIMARY KEY, total_price DOUBLE PRECISION);", "돈을 DOUBLE", "CREATE TABLE pays (id INT PRIMARY KEY, total_price NUMERIC(12,2));"),
    ("주문에 상품 하나", USERS + PRODUCTS + "CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), product_id BIGINT REFERENCES products(id), quantity INT);", "하나만 담을",
     USERS + PRODUCTS + "CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id)); CREATE TABLE order_items (order_id BIGINT REFERENCES orders(id), product_id BIGINT REFERENCES products(id), quantity INT, unit_price DECIMAL(12,2), PRIMARY KEY(order_id, product_id));"),
    ("살 때 가격", PRODUCTS + "CREATE TABLE orders (id BIGINT PRIMARY KEY); CREATE TABLE order_items (order_id BIGINT REFERENCES orders(id), product_id BIGINT REFERENCES products(id), quantity INT, PRIMARY KEY(order_id, product_id));", "살 때의 가격",
     PRODUCTS + "CREATE TABLE orders (id BIGINT PRIMARY KEY); CREATE TABLE order_items (order_id BIGINT REFERENCES orders(id), product_id BIGINT REFERENCES products(id), quantity INT, unit_price DECIMAL(12,2), PRIMARY KEY(order_id, product_id));"),
    ("짝 중복", USERS + "CREATE TABLE posts (id BIGINT PRIMARY KEY, title TEXT); CREATE TABLE likes (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), post_id BIGINT REFERENCES posts(id));", "짝이 두 번",
     USERS + "CREATE TABLE posts (id BIGINT PRIMARY KEY, title TEXT); CREATE TABLE likes (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), post_id BIGINT REFERENCES posts(id)); CREATE UNIQUE INDEX u ON likes (user_id, post_id);"),
    ("예약 겹침", USERS + "CREATE TABLE rooms (id BIGINT PRIMARY KEY); CREATE TABLE reservations (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), room_id BIGINT REFERENCES rooms(id), start_at TIMESTAMP, created_at TIMESTAMP);", "같은 시간에 두 사람",
     USERS + "CREATE TABLE rooms (id BIGINT PRIMARY KEY); CREATE TABLE reservations (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), room_id BIGINT REFERENCES rooms(id), start_at TIMESTAMP, UNIQUE KEY uk (room_id, start_at));"),
    ("날짜가 글자", "CREATE TABLE a (id INT PRIMARY KEY, birth_date VARCHAR(10));", "날짜를 글자", "CREATE TABLE a (id INT PRIMARY KEY, birth_date DATE);"),
    ("비밀번호", "CREATE TABLE a (id INT PRIMARY KEY, password VARCHAR(50));", "비밀번호를 그대로", "CREATE TABLE a (id INT PRIMARY KEY, password_hash VARCHAR(255));"),
    ("카드 번호", "CREATE TABLE a (id INT PRIMARY KEY, card_number VARCHAR(20));", "개인정보", "CREATE TABLE a (id INT PRIMARY KEY, card_token VARCHAR(80));"),
    ("한 칸에 여러 값", "CREATE TABLE a (id INT PRIMARY KEY, tags VARCHAR(255));", "여러 값", "CREATE TABLE a (id INT PRIMARY KEY, tags JSONB);"),
    ("번호 붙은 칸", "CREATE TABLE a (id INT PRIMARY KEY, phone1 TEXT, phone2 TEXT);", "번호 붙은", "CREATE TABLE a (id INT PRIMARY KEY, phone TEXT);"),
    ("타입 다름", "CREATE TABLE a (id BIGINT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id));", "타입이 달라", "CREATE TABLE a (id BIGINT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id BIGINT REFERENCES a(id));"),
    ("재고", "CREATE TABLE products (id INT PRIMARY KEY, stock INT, updated_at TIMESTAMP);", "0 아래", "CREATE TABLE products (id INT PRIMARY KEY, stock INT CHECK (stock >= 0), updated_at TIMESTAMP);"),
    ("상태 글자", "CREATE TABLE a (id INT PRIMARY KEY, status VARCHAR(20), updated_at TIMESTAMP);", "아무 글자", "CREATE TABLE a (id INT PRIMARY KEY, status VARCHAR(20), updated_at TIMESTAMP, CHECK (status IN ('a','b')));"),
    ("이메일 중복", "CREATE TABLE users (id INT PRIMARY KEY, email TEXT);", "두 번 가입", "CREATE TABLE users (id INT PRIMARY KEY, email TEXT); ALTER TABLE users ADD CONSTRAINT u UNIQUE (email);"),
    # 아래는 12/24 성능 시험(공유 자전거)에서 놓친 것
    ("빌려 간 것을 또", USERS + "CREATE TABLE bikes (id BIGINT PRIMARY KEY); CREATE TABLE rentals (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), bike_id BIGINT REFERENCES bikes(id), started_at TIMESTAMP, ended_at TIMESTAMP);", "동시에 빌릴 수", USERS + "CREATE TABLE bikes (id BIGINT PRIMARY KEY); CREATE TABLE rentals (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), bike_id BIGINT REFERENCES bikes(id), started_at TIMESTAMP, ended_at TIMESTAMP); CREATE UNIQUE INDEX one ON rentals (bike_id) WHERE ended_at IS NULL;"),
    ("사진 주소 여러 개", "CREATE TABLE reports (id BIGINT PRIMARY KEY, photo_urls TEXT);", "한 칸에 여러 값", "CREATE TABLE reports (id BIGINT PRIMARY KEY, photo_url TEXT);"),
    ("남은 자전거 수", "CREATE TABLE stations (id BIGINT PRIMARY KEY, bikes_available INT, updated_at TIMESTAMP);", "0 아래", "CREATE TABLE stations (id BIGINT PRIMARY KEY, bikes_available INT CHECK (bikes_available >= 0), is_available BOOLEAN, updated_at TIMESTAMP);"),
    ("쿠폰 코드", "CREATE TABLE coupons (id BIGINT PRIMARY KEY, code VARCHAR(30));", "같은 code가", "CREATE TABLE coupons (id BIGINT PRIMARY KEY, code VARCHAR(30) UNIQUE);"),
    ("예약어", "CREATE TABLE `order` (id INT PRIMARY KEY);", "이미 쓰는 낱말", "CREATE TABLE orders (id INT PRIMARY KEY);"),
    ("외래 키 빠짐", "CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE posts (id INT PRIMARY KEY, user_id INT);", "외래 키가 하나도 없", "CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE posts (id INT PRIMARY KEY, user_id INT REFERENCES users(id));"),
    ("서로 물림", "CREATE TABLE a (id INT PRIMARY KEY, b_id INT REFERENCES b(id)); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id));", "서로를 가리켜", "CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id));"),
    ("바뀐 때 모름", "CREATE TABLE a (id INT PRIMARY KEY, status INT);", "언제 바뀌었는지", "CREATE TABLE a (id INT PRIMARY KEY, status INT, updated_at TIMESTAMP);"),
    ("홀로 있음", "CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id)); CREATE TABLE c (id INT PRIMARY KEY);", "이어져 있지", "CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT REFERENCES a(id)); CREATE TABLE c (id INT PRIMARY KEY, b_id INT REFERENCES b(id));"),
]


@pytest.mark.parametrize("bad,word,good", [c[1:] for c in CASES], ids=[c[0] for c in CASES])
def test_finds_problem_and_is_quiet_after_fix(bad, word, good):
    assert says(bad, word), [f.what for f in found(bad)]
    assert not says(good, word)


GOOD = """
CREATE TABLE users (id BIGINT PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, password_hash VARCHAR(255) NOT NULL, created_at TIMESTAMP, updated_at TIMESTAMP);
CREATE TABLE coupons (id BIGINT PRIMARY KEY, code VARCHAR(20) UNIQUE, discount_price DECIMAL(12,2) NOT NULL, updated_at TIMESTAMP);
CREATE TABLE products (id BIGINT PRIMARY KEY, name VARCHAR(200) NOT NULL, price DECIMAL(12,2) NOT NULL, stock INT CHECK (stock >= 0), updated_at TIMESTAMP);
CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), coupon_id BIGINT REFERENCES coupons(id), status VARCHAR(20) CHECK (status IN ('ready','paid')), created_at TIMESTAMP, updated_at TIMESTAMP);
CREATE TABLE order_items (order_id BIGINT REFERENCES orders(id), product_id BIGINT REFERENCES products(id), quantity INT NOT NULL, unit_price DECIMAL(12,2), PRIMARY KEY (order_id, product_id));
CREATE TABLE payments (id BIGINT PRIMARY KEY, order_id BIGINT REFERENCES orders(id), amount DECIMAL(12,2), paid_at TIMESTAMP, updated_at TIMESTAMP);
CREATE TABLE reviews (id BIGINT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), product_id BIGINT REFERENCES products(id), rating INT, content TEXT, created_at TIMESTAMP, UNIQUE (user_id, product_id));
CREATE INDEX ON orders (user_id); CREATE INDEX ON orders (coupon_id); CREATE INDEX ON payments (order_id);
"""


def test_good_design_is_left_alone():
    assert found(GOOD) == [], [(f.table, f.what) for f in found(GOOD)]
    assert "보이지 않아요" in er.text([])


def test_pg_dump_style_keys_are_read():
    """12/24: 실제 DB 두 곳에서 멀쩡한 표 26개에 '기본 키가 없다'고 했다."""
    sql = """CREATE TABLE public.users (id uuid NOT NULL, email character varying(255) NOT NULL);
    CREATE TABLE public.posts (id uuid NOT NULL, user_id uuid);
    ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
    ALTER TABLE ONLY public.posts
        ADD CONSTRAINT posts_pkey PRIMARY KEY (id);
    ALTER TABLE ONLY public.users ADD CONSTRAINT uk UNIQUE (email);
    ALTER TABLE ONLY public.posts ADD CONSTRAINT fk FOREIGN KEY (user_id) REFERENCES public.users(id);"""
    assert found(sql) == [], [(f.table, f.what) for f in found(sql)]


def test_quiet_on_real_project_shapes():
    """제자리·Dativus 설계에서 나온 헛지적 (12/24)."""
    sql = USERS + """CREATE TABLE seats (id BIGINT PRIMARY KEY);
    CREATE TABLE reservation (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), seat_id BIGINT REFERENCES seats(id), held_at TIMESTAMP, status VARCHAR(10) CHECK (status IN ('H','P')), updated_at TIMESTAMP);
    CREATE TABLE reservation_history (id BIGINT PRIMARY KEY, reservation_id BIGINT REFERENCES reservation(id), status INT, changed_at TIMESTAMP);
    CREATE TABLE outbox_event (id BIGINT PRIMARY KEY, payload TEXT);
    CREATE TABLE usage_logs (id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id), seat_id BIGINT REFERENCES seats(id));"""
    left = [f for f in found(sql) if not re.search("인덱스가 없|비어 있어도", f.what)]      # 줄여 적은 예라서 이 둘은 맞는 말
    assert left == [], [(f.table, f.what) for f in left]


def test_same_finding_on_many_tables_is_one_line():
    f = found("".join(f"CREATE TABLE t{i} (msg TEXT);" for i in range(9)))
    assert [x.what for x in f if "기본 키" in x.what] == ["기본 키가 없어요 (t0, t1, t2, t3 등 9개)"]


def test_text_orders_by_level_and_limits():
    f = found(CASES[3][1] + "CREATE TABLE x (a FLOAT, phone1 TEXT, phone2 TEXT, tags TEXT, status TEXT, birth_date TEXT, card_number TEXT, password TEXT);")
    levels = [er.LEVELS.index(x.level) for x in f]
    assert levels == sorted(levels) and len(f) > er.SHOW
    t = er.text(f)
    assert f"그 밖에 {len(f) - er.SHOW}개" in t and t.index("🔴") < t.index("🟡") and "문제" not in t.split("\n")[0][:3]


def test_own_draft_is_fixed_before_showing():
    draft = erd.from_model({"tables": [
        {"name": "users", "korean": "회원", "columns": ["email", "password"], "belongs_to": []},
        {"name": "products", "korean": "상품", "columns": ["name", "price", "stock"], "belongs_to": []},
        {"name": "orders", "korean": "주문", "columns": ["quantity", "status"], "belongs_to": ["users", "products"]}]})
    done = er.improve(draft)
    names = {t["name"]: [c["name"] for c in t["columns"]] for t in draft["tables"]}
    assert "product_id" not in names["orders"] and {"order_id", "product_id", "quantity", "unit_price"} <= set(names["order_items"])
    assert "password_hash" in names["users"] and "updated_at" in names["products"] and len(done) >= 4
    assert [f for f in er.review(draft) if f.level != "제안"] == []
    back = erd.parse_ddl(erd.to_sql(draft))                   # 내준 SQL을 다시 붙여 넣어도 같은 결과
    assert [f for f in er.review(back) if f.level != "제안"] == [], [(f.table, f.what) for f in er.review(back)]
    again = copy.deepcopy(draft)
    assert not [x for x in er.improve(again) if "나눴어요" in x or "막아" in x and "예약" in x]


def booking(*columns):
    return erd.from_model({"tables": [{"name": "doctors", "korean": "의사", "columns": ["name"], "belongs_to": []}, {"name": "patients", "korean": "환자", "columns": ["name"], "belongs_to": []},
                                      {"name": "appointments", "korean": "예약", "columns": [*columns, "status"], "belongs_to": ["patients", "doctors"]}]})


@pytest.mark.parametrize("columns,unique", [(["appointment_date", "appointment_time"], "UNIQUE (doctor_id, appointment_date, appointment_time)"), (["appointment_at"], "UNIQUE (doctor_id, appointment_at)")])
def test_booking_draft(columns, unique):
    d = booking(*columns)
    assert says(erd.to_sql(d), "같은 시간에 두 사람")
    er.improve(d)
    assert unique in erd.to_sql(d) and not says(erd.to_sql(d), "같은 시간에 두 사람")


def test_booking_with_only_a_day_is_not_locked():
    """12/24: (의사, 날짜)를 묶어서 의사 한 명이 하루에 한 건밖에 못 받는 초안을 냈다."""
    d = booking("appointment_date")
    er.improve(d)
    assert "UNIQUE (doctor_id" not in erd.to_sql(d) and says(erd.to_sql(d), "몇 시인지가 없어요")


def test_stay_starts_on_a_day():
    sql = "CREATE TABLE rooms (id BIGINT PRIMARY KEY); CREATE TABLE bookings (id BIGINT PRIMARY KEY, room_id BIGINT REFERENCES rooms(id), check_in_date DATE);"
    assert says(sql, "같은 시간에 두 사람") and not says(sql, "몇 시인지")


@pytest.mark.parametrize("said,yes", [("이 테이블 설계 봐줘", True), ("이 구조 문제 없을까?", True), ("이거 괜찮아?", True), ("이 SQL 왜 오류나?", False), ("이거 실행하면 에러 나는데 봐줘", False)])
def test_review_request(said, yes):
    assert erd.is_erd(said + "\n" + USERS) is yes


def test_same_problem_names_every_column():
    f = next(f for f in er.review(erd.parse_ddl("CREATE TABLE a (id BIGINT PRIMARY KEY, started_at VARCHAR(30), ended_at VARCHAR(30));")) if "글자로 저장" in f.what)
    assert "ended_at" in f.when
