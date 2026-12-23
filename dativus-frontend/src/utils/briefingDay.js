// 브리핑은 하루에 한 번. 새벽 5시 전은 전날로 본다 (밤늦게 쓰다가 자정에 뜨지 않게)
export function briefingDay(t = new Date()) {
  const d = new Date(t.getTime() - 5 * 3600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
