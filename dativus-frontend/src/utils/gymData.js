// SQL 연습장의 가게. 씨앗이 다르면 자료도 다르다 (채점할 때 숨긴 자료로 한 번 더 돌려 본다).

export const SEEDS = [1, 2];   // 보이는 자료, 숨긴 자료

export const DDL = `CREATE TABLE users (  -- 회원
  id INT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  phone TEXT,  -- 안 적은 사람은 비어 있음
  joined_at TIMESTAMP NOT NULL
);
CREATE TABLE products (  -- 상품
  id INT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price INT NOT NULL
);
CREATE TABLE orders (  -- 주문
  id INT PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,  -- paid, cancelled, ready
  ordered_at TIMESTAMP NOT NULL
);
CREATE TABLE order_items (  -- 주문에 담긴 상품
  id INT PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id),
  product_id INT NOT NULL REFERENCES products(id),
  quantity INT NOT NULL,
  unit_price INT NOT NULL  -- 살 때의 값
);
CREATE TABLE reviews (  -- 후기
  id INT PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id),
  product_id INT NOT NULL REFERENCES products(id),
  rating INT NOT NULL,  -- 1~5
  created_at TIMESTAMP NOT NULL
);`;

const LAST = '김이박최정강조윤장임한오', FIRST = ['하나', '두리', '세찬', '나래', '다온', '라온', '마루', '바다', '사랑', '아름', '지우', '하늘'];
const CITIES = ['서울', '부산', '대구', '인천', '광주'], GOODS = { 문구: ['펜', '공책', '지우개', '자', '스티커'], 생활: ['컵', '수건', '우산', '방석', '바구니'], 간식: ['과자', '사탕', '젤리', '초콜릿', '견과'], 도서: ['소설', '시집', '만화', '여행책', '요리책'] };

/** 표마다 [칸 …] 줄들. 순서대로 넣으면 관계가 맞는다 */
export function makeShop(seed) {
  let s = seed * 7919 + 13;
  const R = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  const stamp = (days, minutes) => new Date(Date.UTC(2026, 7, 1) + days * 86400000 + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const users = Array.from({ length: 26 }, (_, i) => [i + 1, LAST[R(LAST.length)] + FIRST[(i * 5 + R(3)) % FIRST.length], CITIES[Math.min(R(6), 4)], R(5) === 0 ? null : `010-${1000 + R(9000)}-${1000 + R(9000)}`, stamp(-R(200), R(1440))]);
  if (!users.some(u => u[3] === null)) users[7][3] = null;
  const products = Object.entries(GOODS).flatMap(([category, names]) => names.map(name => [name, category])).map(([name, category], i) => [i + 1, name, category, (3 + R(60)) * 500]);
  const orders = [], items = [], reviews = [], quiet = new Set([3 + R(5), 12 + R(5), 20 + R(5)]), unsold = new Set([2 + R(6), 11 + R(8)]);
  const pickUser = () => { for (;;) { const u = 1 + Math.floor((R(1000) / 1000) ** 1.6 * 26); if (!quiet.has(u)) return u; } }, pickProduct = () => { for (;;) { const p = 1 + R(20); if (!unsold.has(p)) return p; } };
  for (let i = 1; i <= 170; i++) {
    const at = stamp(i === 1 ? 121 : R(146), 7 * 60 + R(16 * 60)), k   // 1번은 늘 11월 30일 낮: 달의 마지막 날을 빠뜨리는 실수를 잡는다
      = R(10);
    orders.push([i, pickUser(), k < 7 ? 'paid' : k < 9 ? 'cancelled' : 'ready', at]);
    const seen = new Set();
    for (let j = 0, n = 1 + R(3); j < n; j++) { const p = pickProduct(); if (seen.has(p)) continue; seen.add(p); items.push([items.length + 1, i, p, 1 + R(4), products[p - 1][3] + (R(3) - 1) * 500]); }
  }
  for (let i = 1; i <= 70; i++) reviews.push([i, pickUser(), pickProduct(), Math.min(5, 1 + R(6)), stamp(20 + R(126), R(1440))]);
  return { users, products, orders, order_items: items, reviews };
}

const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
export const insertSql = (table, rows, cols = '') => (rows.length ? `INSERT INTO ${table}${cols} VALUES\n${rows.map(r => `(${r.map(lit).join(', ')})`).join(',\n')};` : '');
export const shopSql = (seed) => [DDL, ...Object.entries(makeShop(seed)).map(([t, rows]) => insertSql(t, rows))].join('\n');
