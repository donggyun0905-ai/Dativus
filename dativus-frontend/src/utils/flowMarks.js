const RANK = { 위험: 0, 주의: 1, 제안: 2 };

/** 단계 이름 → { level: 가장 무거운 것, count } */
export function stageMarks(issues) {
  const out = {};
  for (const f of issues || []) {
    const was = out[f.stage];
    out[f.stage] = { level: was && RANK[was.level] <= RANK[f.level] ? was.level : f.level, count: (was?.count || 0) + 1 };
  }
  return out;
}
