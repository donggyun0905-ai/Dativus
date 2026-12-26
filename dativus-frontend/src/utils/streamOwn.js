// 내 ERD의 표를 Kafka로 나르기: 칸을 받는 쪽 종류로 옮기고, 지어낸 줄을 만드는 파이썬을 적는다 (순수 함수)
import { baseOf, choices, isInt, isNum, readForGym } from './gymErd.js';
import { calls, look, snake, typeIn } from './mart.js';

const js = (v) => JSON.stringify(v), bare = (n) => (n[0] === '"' ? n.slice(1, -1).replaceAll('""', '"') : n.toLowerCase());
/** 받는 쪽 종류. 정해진 값(ENUM)과 모르는 종류는 글자로 받는다 */
const pgType = (type) => { const t = type.trim(); return isInt(t) ? 'BIGINT' : isNum(t) ? 'NUMERIC' : /^BOOL/i.test(t) ? 'BOOLEAN' : /^TIMESTAMP|^DATETIME/i.test(t) ? 'TIMESTAMPTZ' : /^DATE\b/i.test(t) ? 'DATE' : /^UUID/i.test(t) && !/\]/.test(t) ? 'UUID' : /^JSONB?$/i.test(t) ? 'JSONB' : 'TEXT'; };

/** 나를 수 있는 표: 기본 키가 한 칸인 것. 기록이 쌓이는 표부터 */
export function ownTables(ddl) {
  const doc = readForGym(ddl);
  return doc.tables.map(t => [t, look(doc, t)]).filter(([t, l]) => l.pk && t.columns.length > 1).map(([t, l]) => ({ table: t.name, says: calls(t), n: 3 * Math.min(l.ups.length, 3) + (l.when ? 3 : 0) + (/order|sale|payment|event|log|주문|결제|기록/i.test(t.name) ? 3 : 0) })).sort((a, b) => b.n - a.n || a.table.localeCompare(b.table));
}
/** {table, raw, says, pk, key, keys, cols: [{name, raw, pg, must, set}]}. key: 순서를 지킬 단위 */
export function ownOf(ddl, table, key = '') {
  const doc = readForGym(ddl), t = doc.tables.find(x => x.name === table), l = t && look(doc, t); if (!l?.pk) return null;
  const cols = t.columns.map(({ col: c }) => { const pg = pgType(baseOf(doc, typeIn(doc, c))); return { name: bare(c.tok.text), raw: c.tok.text, pg, must: !!(c.notnull || c.pk || c === l.pk), set: pg === 'TEXT' ? choices(doc, t, c) : null }; }), pk = cols.find(c => c.raw === l.pk.tok.text);
  return { table: t.name, raw: t.tok.text, says: calls(t), pk, key: cols.find(c => c.name === key) || pk, keys: cols.filter(c => c.must && !['JSONB', 'NUMERIC', 'BOOLEAN'].includes(c.pg)).map(c => c.name), cols };
}
const made = (c, own) => {
  if (c === own.pk) return c.pg === 'BIGINT' ? 'number' : c.pg === 'UUID' ? 'str(uuid.UUID(int=number))' : c.pg === 'TEXT' ? 'str(number)' : c.pg === 'DATE' ? '(date(2000, 1, 1) + timedelta(days=number % 9000)).isoformat()' : c.pg === 'TIMESTAMPTZ' ? 'datetime.fromtimestamp(number / 1000, timezone.utc).isoformat()' : 'number';
  const n = snake(c.name);
  if (c.set?.length) return `random.choice(${js(c.set)})`;
  return { BIGINT: /_id$|_no$|_seq$/.test(n) ? 'random.randint(1, 200)' : /count|qty|quantity|수량|개수/.test(n) ? 'random.randint(1, 5)' : 'random.randint(1, 50) * 1000', NUMERIC: 'round(random.uniform(1, 500), 2)', BOOLEAN: 'random.random() < 0.5', TIMESTAMPTZ: 'now', DATE: 'now[:10]', UUID: 'str(uuid.UUID(int=random.randint(1, 200)))', JSONB: '{"sample": True}', TEXT: `f"${/^[a-z0-9_]+$/.test(n) ? n : '값'} {random.randint(1, 99)}"` }[c.pg];
};
/** 지어낸 줄 하나를 만드는 파이썬 */
export const ownSample = (own) => `def make(number):
    """지어낸 ${own.says} 하나. 진짜로 쓸 때는 앱이 저장한 줄을 넣으세요"""
    now = datetime.now(timezone.utc).isoformat()
    return {
${own.cols.map(c => `        ${js(c.name)}: ${made(c, own)},`).join('\n')}
    }`;
