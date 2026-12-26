// 100만 줄을 만들고 정렬하는 일은 화면이 멈추지 않게 따로 돈다
import { lookClick } from './clickSim.js';

self.onmessage = ({ data }) => { try { self.postMessage({ id: data.id, value: lookClick(data.cfg) }); } catch (e) { self.postMessage({ id: data.id, failed: e?.message || String(e) }); } };
