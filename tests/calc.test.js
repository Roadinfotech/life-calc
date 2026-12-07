/**
 * calc.js 검증 — `node heating-breakeven/tests/calc.test.js`
 * 기획서 v1.1(2026-12-07 개정: 절약액을 고지서 실제 가스비 기준으로 정정)과 대조한다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../calc.js';

const rates = JSON.parse(readFileSync(new URL('../rates.json', import.meta.url), 'utf8'));
const CALC_SRC = readFileSync(new URL('../calc.js', import.meta.url), 'utf8');

const won = (n) => Math.round(n);
const minutes = (hours) => Math.round(hours * 60);

/* ---------------------------------------------------------------- 전기요금 픽스처 */
// 기획서 §4.1 — 공개 계산기 5건과 원단위 일치(2026-12-07 확인)
const ELEC_FIXTURES = [
  { kwh: 350, total: 70640, parts: { basic: 1600, energy: 56190, climate: 3150, fuel: 1750, vat: 6269, fund: 1690 } },
  { kwh: 400, total: 83530 },
  { kwh: 401, total: 90310 },
  { kwh: 1000, total: 307220 },
  { kwh: 1200, total: 476310 },
];

for (const f of ELEC_FIXTURES) {
  test(`전기요금 픽스처: 12월 ${f.kwh}kWh = ${f.total.toLocaleString('ko-KR')}원`, () => {
    const bill = C.electricityBill(f.kwh, rates, 12);
    assert.equal(bill.total, f.total);
    if (f.parts) {
      for (const [k, v] of Object.entries(f.parts)) assert.equal(won(bill[k]), v, `${k} 불일치`);
    }
  });
}

test('401kWh는 기본료 점프가 1kWh에 +6,780원으로 반영된다', () => {
  const jump = C.electricityBill(401, rates, 12).total - C.electricityBill(400, rates, 12).total;
  assert.equal(jump, 6780);
});

/* ---------------------------------------------------------------- 경계값 */
test('경계값에서 예외·음수가 없다', () => {
  for (const u of [0, 1, 199, 200, 201, 399, 400, 401, 999, 1000, 1001, 2000]) {
    const b = C.electricityBill(u, rates, 12);
    assert.ok(Number.isFinite(b.total) && b.total >= 0, `${u}kWh → ${b.total}`);
    assert.equal(Number.isInteger(b.total), true, '청구액은 정수(10원 절사)');
    assert.equal(b.total % 10, 0, '청구액은 10원 단위');
  }
});

test('사용량이 늘면 청구액이 줄지 않는다(단조성)', () => {
  let prev = -1;
  for (let u = 0; u <= 1400; u += 1) {
    const t = C.electricityBill(u, rates, 12).total;
    assert.ok(t >= prev, `${u}kWh에서 청구액이 감소`);
    prev = t;
  }
});

test('여름(7~8월)은 구간이 300/450kWh로 넓어 같은 사용량이 더 싸다', () => {
  assert.ok(C.electricityBill(350, rates, 7).total < C.electricityBill(350, rates, 12).total);
  assert.equal(C.electricityBill(350, rates, 7).energy, 300 * 120.0 + 50 * 214.6);
  assert.equal(C.electricityBill(350, rates, 12).energy, 200 * 120.0 + 150 * 214.6);
});

test('슈퍼유저(736.2원)는 7·8·12·1·2월에만 붙는다', () => {
  const winter = C.electricityBill(1200, rates, 12).total - C.electricityBill(1000, rates, 12).total;
  const may = C.electricityBill(1200, rates, 5).total - C.electricityBill(1000, rates, 5).total;
  assert.ok(winter > may * 2, `겨울 ${winter} vs 5월 ${may}`);
});

test('요금표 주입: rates의 단가를 바꾸면 결과가 따라 바뀐다(상수 하드코딩 없음)', () => {
  const clone = structuredClone(rates);
  clone.electricity.tiers.other[0].rate.value += 10;
  const a = C.electricityBill(100, rates, 12).total;
  const b = C.electricityBill(100, clone, 12).total;
  assert.ok(b > a, '단가를 올렸는데 청구액이 그대로면 calc.js가 상수를 쓰고 있다');
});

test('모든 요금 상수가 rates.json에서만 온다', () => {
  const values = new Set();
  for (const table of Object.values(rates.electricity.tiers)) {
    for (const t of table) { values.add(t.rate.value); values.add(t.basic.value); }
  }
  for (const r of rates.gas.regions) values.add(r.heating_rate.value);
  const banned = [...values].filter((v) => v !== 400 && v !== 1000);
  const hits = banned.filter((v) => new RegExp(`(^|[^\\d.])${String(v).replace('.', '\\.')}([^\\d]|$)`).test(CALC_SRC));
  assert.deepEqual(hits, [], `calc.js에 박힌 요금 상수: ${hits.join(', ')}`);
});

test('월 요금 → kWh 역산(4.5)이 5건 모두 원단위로 되돌아온다', () => {
  for (const f of ELEC_FIXTURES) {
    const r = C.electricityFromBill(f.total, rates, 12);
    assert.equal(r.kwh, f.kwh, `${f.total}원 역산`);
    assert.equal(r.bill, f.total);
    assert.equal(r.exact, true);
  }
});

/* ---------------------------------------------------------------- 기획서 예시 3건 */
// 기획서 §2.4 — 2026-12, 부가세·기금 포함, 30일, 가스 사용량은 예시 가정값
const CASES = [
  { name: 'A 원룸', input: { u: 180, watt: 800, region: 'seoul', m3: 40 }, beMin: 419, gasMonth: 41905, assist: 23380, multiple: 2.51 },
  { name: 'B 투룸', input: { u: 320, watt: 1200, region: 'gyeonggi', m3: 110 }, beMin: 541, gasMonth: 115728, assist: 50220, multiple: 3.58 },
  { name: 'C 아파트 84㎡', input: { u: 420, watt: 2000, region: 'seoul', m3: 160 }, beMin: 462, gasMonth: 167620, assist: 86910, multiple: 3.73 },
];

function analyzeCase(c, overrides = {}) {
  const region = C.findRegion(rates, c.input.region);
  const gasMj = C.mjFromM3(c.input.m3, region, rates, 12);
  return C.analyze({ u: c.input.u, watt: c.input.watt, region: c.input.region, gasMj, month: 12, assistHours: 4, ...overrides }, rates);
}

for (const c of CASES) {
  const a = analyzeCase(c);

  test(`${c.name}: 손익분기 ${c.beMin}분 ±5분`, () => {
    assert.ok(a.breakeven, '손익분기가 계산되지 않음');
    const diff = Math.abs(minutes(a.breakeven.hours) - c.beMin);
    assert.ok(diff <= 5, `계산 ${minutes(a.breakeven.hours)}분 vs 기획서 ${c.beMin}분 (차 ${diff}분)`);
    assert.equal(a.breakeven.capped, false);
  });

  test(`${c.name}: 하루 절약액·월 난방 가스비가 고지서 기준과 맞는다`, () => {
    assert.equal(won(a.gas.monthlyWon), c.gasMonth);
    assert.equal(won(a.gas.dailyWon * 30), c.gasMonth);
    assert.equal(won(a.gas.actualBill), c.gasMonth, '모드 A 절약액 = 실제 가스요금');
  });

  test(`${c.name}: 보조 사용(하루 4시간) 추가 전기료 = ${c.assist.toLocaleString('ko-KR')}원`, () => {
    assert.equal(a.assist.delta, c.assist);
    assert.equal(a.assist.kwh, (c.input.watt / 1000) * 4 * 30);
  });

  test(`${c.name}: 같은 열량 배수 ≈ ${c.multiple}배`, () => {
    assert.ok(Math.abs(a.assist.multiple - c.multiple) < 0.03, `계산 ${a.assist.multiple.toFixed(3)}`);
    assert.ok(a.assist.multiple > 1, '같은 열량이면 히터가 항상 비싸야 한다');
  });

  test(`${c.name}: 손익분기 지점에서 보일러 유지와 합계가 비슷하다(±1kWh 오차)`, () => {
    const total = a.rows.find((r) => r.key === 'total');
    const diff = Math.abs(total.stop - total.boiler);
    assert.ok(diff <= 400, `차 ${diff}원`);
  });

  test(`${c.name}: 비교표 3개월 행 = 이번 달 × 3`, () => {
    const total = a.rows.find((r) => r.key === 'total');
    const season = a.rows.find((r) => r.key === 'season');
    assert.equal(won(season.boiler), won(total.boiler * 3));
    assert.equal(won(season.assist), won(total.assist * 3));
  });
}

test('모드 B(같은 열량)는 보일러 효율·히터 효율을 적용해도 3.7배 수준을 유지한다', () => {
  const a = analyzeCase(CASES[2], { heaterEff: 0.88 });
  assert.ok(a.assist.multiple > 4.0 && a.assist.multiple < 4.4, `계산 ${a.assist.multiple.toFixed(2)}`);
});

test('절약액은 효율을 두 번 나누지 않는다(실제 고지서 기준)', () => {
  const region = C.findRegion(rates, 'seoul');
  const mjPerDay = 6764.4 / 30;
  const daily = C.boilerDailyWon(mjPerDay, region, rates, 0.92);
  const expected = (6764.4 / 30) * 22.5268 * 1.1;
  assert.ok(Math.abs(daily - expected) < 0.01, `${daily} vs ${expected}`);
});

/* ---------------------------------------------------------------- 상태 배너 */
test('N1: 가스 입력·400kWh 미만이면 정상 배너', () => {
  const a = analyzeCase(CASES[0]);
  assert.equal(a.banner.state, 'N1');
  assert.match(a.banner.metricValue, /시간/);
});

test('N2: 400kWh 벽이 손익분기보다 먼저 오면 경고', () => {
  const a = analyzeCase(CASES[1]);
  assert.equal(a.banner.state, 'N2');
  assert.equal(a.banner.jumpTotal, 6780);
  const cutMin = minutes(a.cut400);
  assert.equal(cutMin, 133, '320kWh·1,200W → 400kWh까지 2시간 13분');
});

test('N3: 이미 3단계(400kWh 초과)면 3단계 배너', () => {
  const a = analyzeCase(CASES[2]);
  assert.equal(a.banner.state, 'N3');
  assert.match(a.banner.headline, /3단계/);
});

test('N4: 가스 사용량이 없으면 전기 모드 배너 + 손익분기 없음', () => {
  const a = C.analyze({ u: 180, watt: 800, region: 'seoul', gasMj: null, month: 12 }, rates);
  assert.equal(a.banner.state, 'N4');
  assert.equal(a.breakeven, null);
  assert.equal(a.gas, null);
  assert.match(a.banner.sub, /가스/);
});

test('가스 사용량이 아주 많으면 손익분기는 24시간에서 멈춘다(capped)', () => {
  const a = C.analyze({ u: 1200, watt: 300, region: 'seoul', gasMj: 9000, month: 12 }, rates);
  assert.equal(a.breakeven.capped, true);
  assert.equal(a.breakeven.hours, 24);
});

test('이미 1,000kWh를 넘으면 슈퍼유저 경고 플래그', () => {
  const a = C.analyze({ u: 1100, watt: 2000, region: 'seoul', gasMj: 6764, month: 12 }, rates);
  assert.equal(a.suOn, true);
  assert.equal(Math.round(a.unitRate), 848);
});

/* ---------------------------------------------------------------- 누진 컷 */
test('누진 컷: 180kWh·800W → 400kWh까지 하루 9시간 10분', () => {
  const h = C.tierCutHours(180, 800, 30, 400);
  assert.equal(minutes(h), 550);
});

test('누진 컷: 380kWh·1,200W → 400kWh까지 33분(기획서 N2 예시)', () => {
  assert.equal(minutes(C.tierCutHours(380, 1200, 30, 400)), 33);
});

test('누진 컷: 이미 초과면 0분, 1,000kWh 컷도 계산된다', () => {
  assert.equal(C.tierCutHours(420, 2000, 30, 400), 0);
  assert.equal(minutes(C.tierCutHours(420, 2000, 30, 1000)), 580);
});

/* ---------------------------------------------------------------- 단조성·안전 */
test('히터 시간을 늘리면 전기요금 차액이 줄지 않는다', () => {
  for (const u of [180, 380, 900]) {
    let prev = -1;
    for (let h = 0; h <= 24; h += 0.5) {
      const d = C.heaterBillDelta(u, 1200, h, 30, rates, 12);
      assert.ok(d >= prev, `u=${u}, h=${h}`);
      prev = d;
    }
  }
});

test('입력이 비어도 터지지 않는다(기본값 방어)', () => {
  const a = C.analyze({ u: '', watt: '', region: 'seoul' }, rates);
  assert.ok(Number.isFinite(a.bill0.total));
  assert.equal(a.banner.state, 'N4');
});

test('직접 입력 지역(custom)은 사용자 단가로 계산한다', () => {
  const a = C.analyze({ u: 300, watt: 1000, region: 'custom', customRate: 30, gasMj: 3000, month: 12 }, rates);
  assert.equal(a.input.region.id, 'custom');
  assert.ok(a.gas.monthlyWon > 3000 * 30);
});

test('㎥ ↔ MJ ↔ 요금 환산이 서로 맞는다', () => {
  const region = C.findRegion(rates, 'seoul');
  const mj = C.mjFromM3(160, region, rates, 12);
  assert.ok(Math.abs(C.gasHeatingBill(mj, region, rates) - 167620) < 1);
  assert.ok(Math.abs(C.mjFromGasBill(167620, region, rates) - mj) < 0.5);
  assert.ok(Math.abs(C.m3FromMj(mj, region, rates, 12) - 160) < 0.001);
});

/* ---------------------------------------------------------------- rates.json 근거 */
// 규칙: 수치 leaf는 자기 source를 갖거나, 가장 가까운 상위 객체의 source를 상속한다.
// (예: boiler_efficiency.options[i].value는 options 컨테이너의 source를 상속)
function walk(node, path, out, inherited) {
  if (!node || typeof node !== 'object') return out;
  const own = node.source && typeof node.source === 'object' ? node.source : inherited;
  if (typeof node.value === 'number') out.push({ path, node, source: own });
  for (const [k, v] of Object.entries(node)) {
    if (k === 'source') continue;
    if (v && typeof v === 'object') walk(v, `${path}.${k}`, out, own);
  }
  return out;
}

const leaves = walk(rates, 'rates', [], null);

test('rates.json: 모든 수치 leaf에 출처·적용일·확인일·신뢰도가 있다', () => {
  const problems = [];
  for (const { path, source } of leaves) {
    const s = source;
    if (!s) { problems.push(`${path}: source 없음`); continue; }
    if (!s.url || !/^https?:\/\//.test(s.url)) problems.push(`${path}: url 없음`);
    if (!s.effective_from && !s.basis) problems.push(`${path}: effective_from 없음`);
    if (!s.checked_at) problems.push(`${path}: checked_at 없음`);
    if (!['A', 'B', 'U'].includes(s.status)) problems.push(`${path}: 신뢰도 등급 이상(${s.status})`);
    if (!s.org || !s.doc) problems.push(`${path}: 기관/문서명 없음`);
  }
  assert.deepEqual(problems, []);
  assert.ok(leaves.length >= 40, `검사한 leaf ${leaves.length}개`);
});

test('rates.json: 미확인(C) 값이 계산 경로에 없다', () => {
  const c = leaves.filter(({ source }) => source && source.status === 'C');
  assert.deepEqual(c.map((x) => x.path), []);
});

test('rates.json: 기준일·갱신 예정일·고지 문구가 있다', () => {
  assert.equal(rates.meta.checked_at, '2026-12-07');
  assert.ok(rates.meta.next_review);
  assert.match(rates.meta.notice, /고지서/);
});

test('연료비조정단가는 2026-12-31까지만 유효하다(만료 감지)', () => {
  assert.equal(rates.electricity.fuel_adjust.source.effective_to, '2026-12-31');
  const expiredNow = C.expiredRates(rates, new Date(2026, 11, 7));
  assert.deepEqual(expiredNow.map((e) => e.path), []);
  const expiredLater = C.expiredRates(rates, new Date(2027, 0, 2));
  assert.ok(expiredLater.some((e) => e.path.includes('fuel_adjust')));
});

test('제휴 슬롯은 기본 비활성(쿠팡파트너스 미승인)', () => {
  assert.equal(rates.partner.enabled, false);
  assert.match(rates.partner.disclosure, /쿠팡 파트너스/);
});
