// 분석용 표 설계 문제. pick: 정답의 번호. why는 고른 뒤에 보인다. wrong: 고른 보기가 왜 아닌지 (번호 → 말)
export const PARTS = ['한 줄 정하기', '더해도 되는 숫자', '표 나누기', '값이 바뀔 때', '매일 채우기'];
export const QUIZ = [
  { id: 'grain-item', part: 0, title: '분류별 매출이 필요하다', ask: '쇼핑몰에서 “상품 분류별 매출”을 보고 싶어요. 주문 하나에 상품이 여러 개 담겨요. 기록 표의 한 줄은 무엇이어야 할까요?', options: ['주문 하나', '주문에 담긴 상품 하나', '하루', '회원 하나'], pick: 1, why: '주문 하나를 한 줄로 두면, 문구와 간식을 함께 산 주문을 어느 분류에 넣을지 정할 수 없어요. 가장 잘게 나눈 것을 한 줄로 두면 나중에 무엇으로든 묶을 수 있어요.', wrong: { 0: '한 주문에 분류가 여럿이면 나눌 수 없어요.', 2: '이미 더해 버려서 분류로 다시 나눌 수 없어요.', 3: '회원은 일어난 일이 아니라 설명하는 것이에요.' } },
  { id: 'grain-first', part: 0, title: '가장 먼저 정할 것', ask: '분석용 표를 설계할 때 가장 먼저 정해야 하는 것은 무엇일까요?', options: ['칸의 이름', '기록 표의 한 줄이 무엇인지', '인덱스', '어떤 도구를 쓸지'], pick: 1, why: '한 줄이 무엇인지(grain)가 정해져야 어떤 숫자를 넣어도 되는지, 어떤 설명 표를 이을 수 있는지가 따라 정해져요. 면접에서도 이것부터 말하면 좋아요.' },
  { id: 'grain-mixed', part: 0, title: '배송비를 어디에', ask: '한 줄이 “주문에 담긴 상품 하나”인 표에 배송비(주문마다 3,000원)를 그대로 넣었어요. 상품이 3개인 주문의 배송비를 더하면?', options: ['3,000원', '9,000원', '1,000원', '0원'], pick: 1, why: '배송비가 세 줄에 되풀이돼서 9,000원이 돼요. 주문 단위의 기록 표를 따로 두거나, 1,000원씩 나눠 넣어야 해요(안분).' },
  { id: 'grain-snapshot', part: 0, title: '재고를 보고 싶다', ask: '창고마다 재고가 날마다 어떻게 변했는지 보고 싶어요. 어떤 기록 표가 맞을까요?', options: ['상품 하나에 한 줄, 지금 재고만', '날짜 × 창고 × 상품마다 한 줄', '입고할 때만 한 줄', '창고 하나에 한 줄'], pick: 1, why: '남은 양은 하루에 한 번 사진 찍듯 적어요. 이런 표를 스냅샷 기록 표라고 해요. 변화가 없던 날도 줄이 있어서 “그날의 재고”를 바로 볼 수 있어요.', wrong: { 0: '어제의 재고가 남지 않아요.', 2: '팔려 나간 것을 알 수 없어요.' } },
  { id: 'grain-factless', part: 0, title: '숫자가 없는 기록', ask: '학생의 출석을 기록해요. 더할 금액도 수량도 없어요. 기록 표로 만들어도 될까요?', options: ['숫자가 없으니 만들 수 없다', '된다. 줄 수를 세면 된다', '학생 표에 출석 횟수를 넣는다', '출석을 글자로 이어 붙인다'], pick: 1, why: '일어난 일 자체가 정보예요. 줄 수를 세면 출석 횟수가 돼요. 이런 표를 숫자 없는 기록 표(factless fact)라고 해요.', wrong: { 2: '세어 둔 숫자는 곧 낡고, 요일이나 과목으로 나눌 수 없어요.' } },
  { id: 'add-price', part: 1, title: '단가를 더하면', ask: '기록 표에 수량(quantity)과 단가(unit_price)가 있어요. 매출은 어떻게 구할까요?', options: ['SUM(unit_price)', 'SUM(quantity) * SUM(unit_price)', 'SUM(quantity * unit_price)', 'AVG(unit_price)'], pick: 2, why: '줄마다 곱한 다음에 더해야 해요. 먼저 더하고 곱하면 전혀 다른 숫자가 돼요. 자주 쓰니 amount 칸으로 미리 만들어 두면 더 좋아요.' },
  { id: 'add-stock', part: 1, title: '재고를 더하면', ask: '월요일 재고가 10개, 화요일 재고가 10개예요. 이번 주 재고를 어떻게 말해야 할까요?', options: ['20개', '마지막 날 기준 10개', '100개', '알 수 없다'], pick: 1, why: '남은 양은 날짜끼리 더하면 안 돼요. 하지만 같은 날 여러 창고의 재고는 더해도 돼요. 이런 숫자를 반만 더할 수 있다고 해서 준가산(semi-additive)이라고 불러요.' },
  { id: 'add-rate', part: 1, title: '평균 할인율', ask: '주문마다 할인율(discount_rate)을 넣어 뒀어요. 전체 할인율을 AVG(discount_rate)로 구하면 왜 틀릴까요?', options: ['AVG가 느려서', '1,000원 주문과 100만 원 주문을 똑같이 치기 때문에', '빈 값이 있어서', '소수라서'], pick: 1, why: '할인 금액과 원래 금액을 넣어 두고, 볼 때 SUM(할인 금액) / SUM(원래 금액)으로 나눠야 해요. 나눗셈은 맨 마지막에 해요.' },
  { id: 'add-distinct', part: 1, title: '방문자 수를 더하면', ask: '요약 표에 “하루 방문자 수”가 있어요. 30일 치를 더하면 “한 달 방문자 수”가 될까요?', options: ['된다', '안 된다. 여러 날 온 사람이 여러 번 세어진다', '주말만 빼면 된다', '평균을 내면 된다'], pick: 1, why: '사람 수처럼 겹치지 않게 세는 숫자는 더할 수 없어요. 한 달 방문자는 기록 표에서 다시 세어야 해요.' },
  { id: 'split-fact', part: 2, title: '기록일까 설명일까', ask: '다음 가운데 기록 표(fact)가 되어야 하는 것은?', options: ['상품', '회원', '환불', '지점'], pick: 2, why: '환불은 어느 날 일어난 일이고 금액이 있어요. 상품·회원·지점은 그 일을 설명하는 것이에요.' },
  { id: 'split-snow', part: 2, title: '분류를 따로 둘까', ask: '상품 표가 분류 표를 가리키고 있어요. 스타 스키마로 바꿀 때 보통 어떻게 할까요?', options: ['그대로 두 표로 둔다', '분류 이름을 상품 설명 표에 합친다', '분류를 기록 표에 글자로 넣는다', '분류를 없앤다'], pick: 1, why: '합치면 표를 하나 덜 이어도 돼요. 같은 글자가 되풀이되지만 분석용에서는 괜찮아요. 따로 두는 모양은 눈송이(snowflake)라고 불러요.', wrong: { 2: '분류 이름이 바뀌면 수백만 줄을 고쳐야 해요.' } },
  { id: 'split-key', part: 2, title: '번호가 두 개인 까닭', ask: '설명 표에 user_key(이 표만의 번호)와 user_id(원래 번호)를 둘 다 두는 까닭은?', options: ['보기 좋아서', '같은 사람의 옛 모습과 지금 모습을 다른 줄로 남길 수 있어서', '번호가 짧아져서', '외래 키를 안 써도 돼서'], pick: 1, why: '이사하면 user_id는 같고 user_key는 다른 줄이 생겨요. 옛 기록은 옛 줄을, 새 기록은 새 줄을 가리켜요. 원본 시스템의 번호가 바뀌어도 버틸 수 있어요.' },
  { id: 'split-two', part: 2, title: '주문과 환불을 함께', ask: '회원별로 “주문 금액”과 “환불 금액”을 나란히 보고 싶어요. 두 기록 표를 user_key로 바로 JOIN하면?', options: ['정확하다', '금액이 불어난다', '줄이 사라지기만 한다', '오류가 난다'], pick: 1, why: '주문 3건과 환불 2건인 회원은 6줄이 돼요. 각각 회원별로 더한 다음에 합쳐야 해요. 이렇게 하려면 두 기록이 같은 회원 표를 나눠 써야 해요.' },
  { id: 'split-role', part: 2, title: '날짜가 셋이다', ask: '주문에 주문일·결제일·배송일이 있어요. 날짜 설명 표는 몇 개 만들어야 할까요?', options: ['3개', '1개를 세 번 잇는다', '만들지 않는다', '달마다 1개'], pick: 1, why: '같은 날짜 표를 order_date_key, paid_date_key처럼 다른 이름으로 여러 번 이으면 돼요. 같은 표를 다른 역할로 쓴다고 말해요.' },
  { id: 'change-overwrite', part: 3, title: '회원이 이사했다', ask: '3월에 서울에서 산 회원이 5월에 부산으로 이사했어요. 설명 표를 덮어쓰면 3월 서울 매출은?', options: ['그대로다', '줄어든다', '늘어난다', '사라진다'], pick: 1, why: '3월에 산 것까지 부산으로 옮겨 가서 서울 매출이 줄어요. 이미 보고한 숫자가 달라져요. 지난 숫자를 지키려면 이력을 남겨야 해요(SCD 2).' },
  { id: 'change-which', part: 3, title: '무엇에 이력을 남길까', ask: '다음 가운데 덮어써도 괜찮은 것은?', options: ['회원의 등급', '상품의 분류', '오타를 고친 상품 이름', '지점이 속한 지역'], pick: 2, why: '오타는 틀린 값이 옳은 값으로 바뀐 것이라 옛 값을 남길 까닭이 없어요. 나머지는 “그때의 모습”으로 나눠 봐야 할 수 있어요.' },
  { id: 'change-join', part: 3, title: '이력이 있는 표를 잇기', ask: '이력을 남기는 설명 표에 기록을 채울 때, user_id만으로 이으면 어떻게 될까요?', options: ['잘 된다', '옛 줄과 새 줄이 모두 붙어서 기록이 불어난다', '오류가 난다', '새 줄만 붙는다'], pick: 1, why: '일어난 날이 valid_from과 valid_to 사이인 줄만 붙여야 해요. 이 조건을 빠뜨리는 것이 가장 흔한 실수예요.' },
  { id: 'load-twice', part: 4, title: '두 번 돌았다', ask: '어제 것을 채우는 작업이 실수로 두 번 돌았어요. 매출이 두 배가 되지 않게 하려면?', options: ['조심한다', '그날 것을 지우고 다시 넣는다', '뒤에 붙이기만 한다', '한 번만 돌게 잠근다'], pick: 1, why: '몇 번을 돌려도 결과가 같은 성질을 멱등성이라고 해요. 작업은 언젠가 꼭 다시 돌게 되니, 막기보다 다시 돌아도 괜찮게 만들어요.' },
  { id: 'load-order', part: 4, title: '무엇을 먼저 채울까', ask: '설명 표와 기록 표 가운데 무엇을 먼저 채워야 할까요?', options: ['기록 표', '설명 표', '아무거나', '같이'], pick: 1, why: '기록 표는 설명 표의 번호(key)를 찾아서 넣어요. 설명 표가 아직 없으면 어제 가입한 회원의 주문이 모두 ‘모름’이 돼요.' },
  { id: 'load-missing', part: 4, title: '짝이 없는 기록', ask: '주문은 들어왔는데 그 회원이 회원 표에 없어요. 어떻게 하는 것이 좋을까요?', options: ['그 주문을 버린다', '‘모름’ 줄(-1번)에 이어 두고 알린다', '작업을 멈추고 아무것도 넣지 않는다', '회원 번호를 0으로 지어낸다'], pick: 1, why: '버리면 매출 합계가 말없이 줄어요. ‘모름’에 이어 두면 합계는 맞고, 모름이 몇 건인지 세어 문제를 알아챌 수 있어요.' },
];

/** 보기의 차례. 정답이 한자리에 몰리지 않게 문제마다 섞되, 늘 같은 차례로 */
export function orderOf(q) {
  const at = QUIZ.indexOf(q), want = [2, 0, 3, 1][at % 4] ^ (at % 3 === 2 ? 1 : 0), rest = q.options.map((_, i) => i).filter(i => i !== q.pick);
  if (at % 2) rest.reverse();
  rest.splice(want, 0, q.pick);
  return rest;
}

const SHOP = 'CREATE TABLE users (  -- 회원\n  id INT PRIMARY KEY,\n  name TEXT NOT NULL,\n  grade TEXT NOT NULL,  -- 등급: BRONZE, GOLD\n  city TEXT NOT NULL\n);\nCREATE TABLE products (  -- 상품\n  id INT PRIMARY KEY,\n  name TEXT NOT NULL,\n  category TEXT NOT NULL  -- 분류\n);\nCREATE TABLE orders (  -- 주문\n  id INT PRIMARY KEY,\n  user_id INT NOT NULL REFERENCES users(id),\n  shipping_fee INT NOT NULL,  -- 배송비\n  ordered_at TIMESTAMP NOT NULL\n);\nCREATE TABLE order_items (  -- 주문에 담긴 상품\n  id INT PRIMARY KEY,\n  order_id INT NOT NULL REFERENCES orders(id),\n  product_id INT NOT NULL REFERENCES products(id),\n  quantity INT NOT NULL,\n  unit_price INT NOT NULL\n);';
const ACADEMY = 'CREATE TABLE students (  -- 수강생\n  id INT PRIMARY KEY,\n  name TEXT NOT NULL,\n  phone TEXT,\n  region TEXT NOT NULL  -- 지역\n);\nCREATE TABLE teachers (  -- 강사\n  id INT PRIMARY KEY,\n  name TEXT NOT NULL\n);\nCREATE TABLE courses (  -- 강의\n  id INT PRIMARY KEY,\n  teacher_id INT NOT NULL REFERENCES teachers(id),\n  title TEXT NOT NULL,\n  level TEXT NOT NULL  -- 난이도\n);\nCREATE TABLE enrollments (  -- 수강 신청\n  id INT PRIMARY KEY,\n  student_id INT NOT NULL REFERENCES students(id),\n  course_id INT NOT NULL REFERENCES courses(id),\n  paid_amount INT NOT NULL,  -- 낸 금액\n  enrolled_at TIMESTAMP NOT NULL\n);';
const DELIVERY = 'CREATE TABLE stores (  -- 가게\n  id INT PRIMARY KEY,\n  name TEXT NOT NULL,\n  district TEXT NOT NULL  -- 동네\n);\nCREATE TABLE riders (  -- 라이더\n  id INT PRIMARY KEY,\n  phone TEXT NOT NULL,\n  vehicle TEXT NOT NULL  -- 탈것\n);\nCREATE TABLE deliveries (  -- 배달\n  id INT PRIMARY KEY,\n  store_id INT NOT NULL REFERENCES stores(id),\n  rider_id INT REFERENCES riders(id),\n  fee INT NOT NULL,  -- 배달비\n  minutes INT,  -- 걸린 시간(분)\n  requested_at TIMESTAMP NOT NULL\n);';
/** 그려서 채점받기. needs: 설계가 답할 수 있어야 하는 것 — in: 어느 쪽 표에, col: 이런 칸이 */
export const DRAWS = [
  { id: 'draw-shop', title: '쇼핑몰 매출', ddl: SHOP, ask: ['달마다 상품 분류별 매출', '회원 등급별 매출', '요일별로 팔린 개수'], needs: [{ say: '언제 팔렸나', date: true }, { say: '상품 분류', in: 'dim', col: /categor|분류/ }, { say: '회원 등급', in: 'dim', col: /grade|level|등급/ }, { say: '팔린 개수', in: 'fact', col: /quantity|qty|수량/ }, { say: '매출(수량 × 단가)', in: 'fact', col: /amount|sales|revenue|매출|금액/ }] },
  { id: 'draw-academy', title: '학원 수강료', ddl: ACADEMY, ask: ['달마다 강사별 수강료', '지역별 수강 신청 건수', '난이도별 수강료'], needs: [{ say: '언제 신청했나', date: true }, { say: '강사', in: 'dim', col: /teacher|instructor|강사/ }, { say: '지역', in: 'dim', col: /region|city|area|지역/ }, { say: '난이도', in: 'dim', col: /level|difficulty|난이도/ }, { say: '낸 금액', in: 'fact', col: /amount|paid|fee|price|sales|금액/ }] },
  { id: 'draw-delivery', title: '배달 시간', ddl: DELIVERY, ask: ['동네별 평균 배달 시간', '주마다 배달비 합계', '탈것별 배달 건수'], needs: [{ say: '언제 배달했나', date: true }, { say: '동네', in: 'dim', col: /district|town|region|area|동네|지역/ }, { say: '탈것', in: 'dim', col: /vehicle|탈것/ }, { say: '배달비', in: 'fact', col: /fee|amount|배달비/ }, { say: '걸린 시간', in: 'fact', col: /minute|duration|time_taken|elapsed|시간/ }] },
];

const FACT = /^(?:fact|fct|f)_|_(?:fact|fct)$|팩트/i, DIM = /^(?:dim|d)_|_dim$|차원/i;
/** 그린 것을 본다. model: toModel(readDdl(sql)), found: 점검 결과 → {ok, needs: [{say, ok, why}], found} */
export function gradeDraw(task, model, found) {
  const facts = model.tables.filter(t => FACT.test(t.name)), linked = (f) => model.relations.filter(r => r.from === f.name).map(r => r.to), dims = (f) => model.tables.filter(t => linked(f).includes(t.name) && !FACT.test(t.name));
  if (!facts.length) return { ok: false, needs: [], found: [], why: `기록 표를 찾지 못했어요. 가운데에 둘 표의 이름을 fact_로, 둘레의 표는 dim_으로 시작해 주세요.${model.tables.some(t => DIM.test(t.name)) ? '' : ' 원래 표는 지우거나 그대로 둬도 돼요.'}` };
  const see = (f) => task.needs.map(n => {
    if (n.date) return { say: n.say, ok: dims(f).some(d => /date|calendar|날짜/i.test(d.name)) || f.columns.some(c => /^(?:DATE|TIMESTAMP)/i.test(c.type)), why: '날짜 표(dim_date)로 잇거나 날짜 칸을 넣어 주세요.' };
    const where = n.in === 'fact' ? [f] : dims(f), hit = where.some(t => t.columns.some(c => n.col.test(`${c.name} ${c.note || ''}`.toLowerCase()))), stray = !hit && model.tables.find(t => DIM.test(t.name) && t.columns.some(c => n.col.test(c.name.toLowerCase())));
    return { say: n.say, ok: hit, why: n.in === 'fact' ? `${f.name}에 이 숫자를 담을 칸이 없어요.` : stray ? `${stray.name}에는 있는데 ${f.name}과 이어져 있지 않아요. 바로 이어 주세요.` : `${f.name}에 이어진 설명 표에 이 칸이 없어요.` };
  });
  const best = facts.map(f => ({ f, needs: see(f) })).sort((a, b) => b.needs.filter(n => n.ok).length - a.needs.filter(n => n.ok).length)[0], star = new Set([best.f.name, ...dims(best.f).map(d => d.name)]), mine = found.filter(x => star.has(x.table) && x.level !== '제안');
  return { ok: best.needs.every(n => n.ok) && !mine.some(x => x.level === '위험'), fact: best.f.name, needs: best.needs, found: found.filter(x => star.has(x.table)) };
}
