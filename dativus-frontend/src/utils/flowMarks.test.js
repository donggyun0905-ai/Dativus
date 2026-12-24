import test from 'node:test';
import assert from 'node:assert/strict';
import { stageMarks } from './flowMarks.js';

test('단계마다 가장 무거운 것과 개수', () => {
  assert.deepEqual(stageMarks([{ stage: 'Kafka', level: '주의' }, { stage: 'Kafka', level: '위험' }, { stage: 'Flink', level: '제안' }]),
    { Kafka: { level: '위험', count: 2 }, Flink: { level: '제안', count: 1 } });
  assert.deepEqual(stageMarks(undefined), {});
});
