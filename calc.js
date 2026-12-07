/**
 * 우리집 난방비 손익분기 계산기 — 순수 계산 엔진 v1.0
 * ------------------------------------------------------------------
 * DOM·fetch를 건드리지 않는다. 브라우저(ESM)와 Node 테스트가 같은 코드를 쓴다.
 * 요금·계수는 상수로 박지 않고 전부 `rates`(rates.json)에서 받는다.
 * 금액은 원 단위 정수로 맞추되, floor/round 시점은 기획서 §4.1 순서를 그대로 따른다.
 *
 *  전기요금계 = floor(기본료) + floor(전력량요금) + 기타(기후환경+연료비조정)
 *  부가세     = round(전기요금계 × 10%)
 *  기금       = floor(전기요금계 × 2.7% / 10) × 10
 *  청구액     = floor((전기요금계 + 부가세 + 기금) / 10) × 10
 *  // VAT_BASE: total (공개 계산기 5건 원단위 일치, 2026-12-07 확인)
 */

const EPS = 1e-9;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ 전기 */

export function seasonOf(month) {
  return month === 7 || month === 8 ? 'summer' : 'other';
}

export function tiersOf(rates, month) {
  const table = rates.electricity.tiers[seasonOf(month)];
  if (!Array.isArray(table) || table.length === 0) {
    throw new Error(`electricity.tiers.${seasonOf(month)} 요금표가 없습니다`);
  }
  return table;
}

export function superuserApplies(rates, month) {
  const su = rates.electricity.superuser;
  return Boolean(su && Array.isArray(su.months) && su.months.includes(month));
}

/** u kWh가 속한 구간 index (0부터) */
export function tierIndex(u, rates, month) {
  const table = tiersOf(rates, month);
  for (let i = 0; i < table.length; i += 1) {
    const cap = table[i].up_to;
    if (cap === null || cap === undefined || u <= cap + EPS) return i;
  }
  return table.length - 1;
}

export function basicFee(u, rates, month) {
  return tiersOf(rates, month)[tierIndex(u, rates, month)].basic.value;
}

/** 전력량요금(누적). 1,000kWh 초과분은 동·하계에 슈퍼유저 단가. */
export function energyCharge(u, rates, month) {
  if (u <= 0) return 0;
  const table = tiersOf(rates, month);
  const su = rates.electricity.superuser;
  const suOn = superuserApplies(rates, month) && isNum(su.threshold);
  let prev = 0;
  let sum = 0;
  for (let i = 0; i < table.length; i += 1) {
    const last = i === table.length - 1;
    let cap = table[i].up_to;
    if (last) cap = suOn ? Math.min(su.threshold, cap ?? Infinity) : (cap ?? Infinity);
    if (cap === null || cap === undefined) cap = Infinity;
    if (u <= prev + EPS) break;
    sum += (Math.min(u, cap) - prev) * table[i].rate.value;
    prev = cap;
    if (u <= cap + EPS) break;
  }
  if (suOn && u > su.threshold) sum += (u - su.threshold) * su.rate.value;
  return sum;
}

/** 전기요금 전체 내역. u는 kWh, 결과 금액은 원 단위 정수(청구액은 10원 절사). */
export function electricityBill(u, rates, month = 12) {
  const kwh = Math.max(0, Number(u) || 0);
  const table = tiersOf(rates, month);
  const idx = tierIndex(kwh, rates, month);
  const basic = table[idx].basic.value;
  const energy = energyCharge(kwh, rates, month);
  const climateRate = rates.electricity.climate.value;
  const fuelRate = rates.electricity.fuel_adjust.value;
  const climate = kwh * climateRate;
  const fuel = kwh * fuelRate;
  const other = climate + fuel;
  const base = Math.floor(basic) + Math.floor(energy) + other;
  const vat = Math.round(base * rates.electricity.vat_rate.value);
  const fund = Math.floor((base * rates.electricity.fund_rate.value) / 10) * 10;
  const total = Math.floor((base + vat + fund) / 10) * 10;
  return {
    kwh, month, season: seasonOf(month), tier: idx, basic, energy,
    climate, fuel, other, base, vat, fund, total,
  };
}

/** 1kWh를 더 쓸 때 실제로 늘어나는 돈(부가세·기금 포함 유효단가). */
export function marginalUnitRate(u, rates, month = 12) {
  const kwh = Math.max(0, Number(u) || 0);
  const table = tiersOf(rates, month);
  const idx = tierIndex(kwh, rates, month);
  const su = rates.electricity.superuser;
  const rate = superuserApplies(rates, month) && kwh >= su.threshold && isNum(su.rate?.value)
    ? su.rate.value
    : table[idx].rate.value;
  const adders = rates.electricity.climate.value + rates.electricity.fuel_adjust.value;
  return (rate + adders) * (1 + rates.electricity.vat_rate.value) * (1 + rates.electricity.fund_rate.value);
}

/** 월 요금 → kWh 역산(이분 탐색, 1kWh 정확도) */
export function electricityFromBill(targetWon, rates, month = 12) {
  const target = Math.max(0, Number(targetWon) || 0);
  let lo = 0;
  let hi = 3000;
  if (electricityBill(hi, rates, month).total < target) {
    return { kwh: hi, bill: electricityBill(hi, rates, month).total, exact: false, over: true };
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (electricityBill(mid, rates, month).total < target) lo = mid + 1;
    else hi = mid;
  }
  const bill = electricityBill(lo, rates, month).total;
  return { kwh: lo, bill, diff: bill - target, exact: bill === target, over: false };
}

/** 히터를 h시간 켰을 때 늘어나는 월 전기요금 */
export function heaterBillDelta(u0, watt, hoursPerDay, days, rates, month = 12) {
  const add = heaterKwh(watt, hoursPerDay, days);
  return electricityBill(u0 + add, rates, month).total - electricityBill(u0, rates, month).total;
}

/* -------------------------------------------------------------------- 가스 */

export function findRegion(rates, id) {
  return (rates.gas.regions || []).find((r) => r.id === id) || null;
}

/** 직접 입력 지역(custom). 단가만 사용자가 넣는다. */
export function customRegion(ratePerMj, name = '직접 입력') {
  return {
    id: 'custom', name, provider: '사용자 입력',
    heating_rate: { value: Number(ratePerMj) || 0, unit: '원/MJ', source: { org: '사용자 입력', doc: '직접 입력 단가', url: null, effective_from: null, checked_at: null, status: 'U', basis: '사용자 입력' } },
    cooking_rate: { value: Number(ratePerMj) || 0, unit: '원/MJ', source: null },
    basic_fee: { value: 0, unit: '원/월', source: null },
    correction_factor: { value: 1, unit: '-', source: null },
  };
}

export function resolveRegion(rates, id, customRate) {
  if (id === 'custom') return customRegion(customRate);
  const r = findRegion(rates, id);
  if (!r) throw new Error(`알 수 없는 지역: ${id}`);
  return r;
}

export function monthKey(month) {
  return `2026-${String(month).padStart(2, '0')}`;
}

/** 월 평균열량(MJ/㎥). 지역·월 공시가 없으면 default로 대체하고 fallback=true. */
export function heatValueFor(rates, regionId, month = 12) {
  const mhv = rates.gas.monthly_heat_value;
  const key = monthKey(month);
  const own = mhv.by_region?.[regionId]?.[key];
  if (own && isNum(own.value) && own.value > 0) return { ...own, fallback: false };
  return { ...mhv.default, fallback: true };
}

/** ㎥ → 사용열량(MJ). 사용열량 = ㎥ × 온압보정계수 × 월 평균열량 */
export function mjFromM3(m3, region, rates, month = 12) {
  const factor = isNum(region.correction_factor?.value) ? region.correction_factor.value : 1;
  return (Number(m3) || 0) * factor * heatValueFor(rates, region.id, month).value;
}

export function m3FromMj(mj, region, rates, month = 12) {
  const factor = isNum(region.correction_factor?.value) ? region.correction_factor.value : 1;
  return (Number(mj) || 0) / (factor * heatValueFor(rates, region.id, month).value);
}

/** 가스 고지서 요금 → 사용열량(MJ). 난방분 단가 기준. */
export function mjFromGasBill(won, region, rates) {
  return (Number(won) || 0) / (1 + rates.gas.vat_rate.value) / region.heating_rate.value;
}

/** 사용열량(MJ)의 가스요금(난방분, 기본료 제외, 부가세 포함) */
export function gasHeatingBill(mj, region, rates) {
  return (Number(mj) || 0) * region.heating_rate.value * (1 + rates.gas.vat_rate.value);
}

/**
 * 보일러로 집 전체를 데울 때 하루 비용 — 실제 고지서 기준.
 * 고지서의 ㎥/MJ는 이미 연소된 연료량이므로 효율을 다시 나누지 않는다.
 * (보일러를 끄면 사라지는 돈 = 지금 내고 있는 가스요금 그 자체)
 * efficiency_adjusted 모드는 기획서 v1.0의 옛 정의로, 회귀 확인용으로만 남긴다.
 */
export function boilerDailyWon(mjPerDay, region, rates, boilerEff) {
  const eff = rates.model?.boiler_savings_basis === 'efficiency_adjusted'
    ? clamp(Number(boilerEff) || rates.constants.boiler_efficiency.default, 0.3, 1)
    : 1;
  return (mjPerDay / eff) * region.heating_rate.value * (1 + rates.gas.vat_rate.value);
}

/* ------------------------------------------------------------------ 히터·누진 */

export function heaterKwh(watt, hoursPerDay, days) {
  return ((Number(watt) || 0) / 1000) * (Number(hoursPerDay) || 0) * (Number(days) || 0);
}

/** limit kWh까지 남은 양으로 버티는 하루 가동 시간 */
export function tierCutHours(u0, watt, days, limit) {
  const remaining = Math.max(0, limit - u0);
  const perDay = ((Number(watt) || 0) / 1000) * days;
  if (perDay <= 0) return null;
  return remaining / perDay;
}

/**
 * 손익분기 시간: C_heat(h) = 하루 보일러 비용 × D 를 만족하는 최대 h.
 * 요금이 계단식이라 닫힌 해가 없다 → 1분 단위 이분 탐색(최대 24시간).
 * 후보 h마다 청구액 전체 차액을 계산하므로 기본료 점프도 그대로 반영된다.
 */
export function breakevenHours({ u0, watt, targetWon, days, rates, month = 12, maxHours = 24 }) {
  const step = rates.model?.breakeven_step_hours || 1 / 60;
  const steps = Math.max(1, Math.round(maxHours / step));
  const costAt = (i) => heaterBillDelta(u0, watt, i * step, days, rates, month);
  const atZero = costAt(0);
  if (atZero >= targetWon) return { hours: 0, achieved: atZero, capped: false, hitAtZero: true };
  const atMax = costAt(steps);
  if (atMax < targetWon) return { hours: maxHours, achieved: atMax, capped: true, hitAtZero: false };
  let lo = 0;
  let hi = steps;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (costAt(mid) <= targetWon) lo = mid; else hi = mid;
  }
  return { hours: lo * step, achieved: costAt(lo), capped: false, hitAtZero: false };
}

/**
 * 같은 열량을 냈을 때 히터가 보일러의 몇 배인지 (보조 사용분 평균 단가 기준).
 * 여기서는 '같은 유효열량' 비교이므로 보일러 효율과 히터 효율을 모두 적용한다.
 *   히터가 낸 열 = kWh × 3.6 × η_heater → 그 열을 가스로 내려면 ÷ η_boiler
 */
export function sameHeatMultiple({ watt, hoursPerDay, days, deltaWon, region, rates, boilerEff, heaterEff }) {
  const kwh = heaterKwh(watt, hoursPerDay, days);
  const heatMj = kwh * rates.constants.kwh_to_mj.value * clamp(Number(heaterEff) || rates.constants.heater_efficiency.default, 0.3, 1);
  const gasWon = (heatMj / clamp(boilerEff, 0.3, 1)) * region.heating_rate.value * (1 + rates.gas.vat_rate.value);
  if (!(gasWon > 0)) return null;
  return deltaWon / gasWon;
}

/* ------------------------------------------------------------------ 표기 */

export function formatHours(hours) {
  const total = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return { h, m, text: h > 0 ? `${h}시간 ${m}분` : `${m}분`, short: h > 0 ? `${h}시간 ${m}분` : `${m}분` };
}

export function formatWon(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
}

/* ------------------------------------------------------------------ 시나리오 */

export function normalizeInput(input, rates) {
  const days = rates.model?.month_days || 30;
  const month = clamp(Number(input.month) || 12, 1, 12);
  const u = clamp(Number(input.u), 0, 5000);
  const watt = clamp(Number(input.watt) || 1200, 50, 6000);
  const boilerEff = clamp(Number(input.boilerEff) || rates.constants.boiler_efficiency.default, 0.3, 1);
  const heaterEff = clamp(Number(input.heaterEff) || rates.constants.heater_efficiency.default, 0.3, 1);
  const assistHours = clamp(Number(input.assistHours) || 4, 0, 24);
  const region = resolveRegion(rates, input.region || 'seoul', input.customRate);
  const gasMj = isNum(Number(input.gasMj)) && Number(input.gasMj) > 0 ? Number(input.gasMj) : null;
  return { u, watt, boilerEff, heaterEff, assistHours, month, days, region, gasMj };
}

/**
 * 화면이 쓰는 전체 시나리오. 모든 숫자·상태 판정을 여기서 끝낸다.
 */
export function analyze(input, rates) {
  const p = normalizeInput(input, rates);
  const { u, watt, boilerEff, assistHours, month, days, region, gasMj } = p;
  const bill0 = electricityBill(u, rates, month);
  const unitRate = marginalUnitRate(u, rates, month);
  const tierNow = bill0.tier;

  const cut400 = u <= 400 ? tierCutHours(u, watt, days, 400) : null;
  const cut1000 = u < 1000 ? tierCutHours(u, watt, days, 1000) : null;

  const hasGas = gasMj !== null;
  const heat = heatValueFor(rates, region.id, month);
  const heatPerDay = hasGas ? gasMj / days : null;
  const dailyWon = hasGas ? boilerDailyWon(heatPerDay, region, rates, boilerEff) : null;
  const monthlyGasWon = hasGas ? dailyWon * days : null;
  const actualGasBill = hasGas ? gasHeatingBill(gasMj, region, rates) : null;

  let breakeven = null;
  if (hasGas) {
    breakeven = breakevenHours({
      u0: u, watt, targetWon: monthlyGasWon, days, rates, month,
      maxHours: rates.model?.heater_max_hours || 24,
    });
  }

  // 보조 사용(보일러 유지 + 히터 하루 assistHours시간)
  const assistKwh = heaterKwh(watt, assistHours, days);
  const assistBill = electricityBill(u + assistKwh, rates, month);
  const assistDelta = assistBill.total - bill0.total;
  const assistMultiple = sameHeatMultiple({
    watt, hoursPerDay: assistHours, days, deltaWon: assistDelta, region, rates, boilerEff, heaterEff: p.heaterEff,
  });

  // 히터만(보일러 정지) — 손익분기 시간 기준
  const stopKwh = breakeven ? heaterKwh(watt, breakeven.hours, days) : null;
  const stopBill = breakeven ? electricityBill(u + stopKwh, rates, month) : null;

  const banner = bannerFor({
    hasGas, u, watt, tierNow, unitRate, breakeven, cut400, bill0, month, rates, dailyWon,
  });

  const rows = buildRows({
    bill0, assistBill, stopBill, monthlyGasWon, assistDelta, hasGas,
  });

  return {
    input: p, bill0, unitRate, tierNow,
    cut400, cut1000,
    gas: hasGas ? {
      fuelMj: gasMj, heatPerDay, heatValue: heat.value, heatFallback: heat.fallback,
      dailyWon, monthlyWon: monthlyGasWon, actualBill: actualGasBill,
    } : null,
    breakeven,
    assist: { hours: assistHours, kwh: assistKwh, bill: assistBill, delta: assistDelta, multiple: assistMultiple },
    stop: stopBill ? { kwh: stopKwh, bill: stopBill, delta: stopBill.total - bill0.total } : null,
    banner,
    rows,
    suOn: superuserApplies(rates, month) && u >= (rates.electricity.superuser?.threshold ?? 1000),
  };
}

function buildRows({ bill0, assistBill, stopBill, monthlyGasWon, assistDelta, hasGas }) {
  const boilTotal = bill0.total + (hasGas ? monthlyGasWon : 0);
  const assistTotal = assistBill.total + (hasGas ? monthlyGasWon : 0);
  const stopTotal = stopBill ? stopBill.total : null;
  return [
    { key: 'elec', label: '전기요금', boiler: bill0.total, assist: assistBill.total, stop: stopBill ? stopBill.total : null },
    hasGas ? { key: 'gas', label: '가스요금(난방분)', boiler: monthlyGasWon, assist: monthlyGasWon, stop: 0 } : null,
    { key: 'total', label: '합계', boiler: boilTotal, assist: assistTotal, stop: stopTotal, strong: true },
    { key: 'diff', label: '차액', boiler: null, assist: assistTotal - boilTotal, stop: stopTotal !== null ? stopTotal - boilTotal : null, diff: true },
    { key: 'season', label: '12~2월 3개월', boiler: boilTotal * 3, assist: assistTotal * 3, stop: stopTotal ? stopTotal * 3 : null, sub: true },
  ].filter(Boolean);
}

/** 지금 사용량의 전기 단가 기준, 같은 열량에서 히터가 보일러의 몇 배인지 */
export function sameHeatMultipleAtTier({ u, region, rates, month = 12, boilerEff, heaterEff }) {
  const hη = clamp(Number(heaterEff) || rates.constants.heater_efficiency.default, 0.3, 1);
  const bη = clamp(Number(boilerEff) || rates.constants.boiler_efficiency.default, 0.3, 1);
  const electricPerMj = marginalUnitRate(u, rates, month) / rates.constants.kwh_to_mj.value / hη;
  const gasPerMj = region.heating_rate.value / bη * (1 + rates.gas.vat_rate.value);
  if (!(gasPerMj > 0)) return null;
  return electricPerMj / gasPerMj;
}

function bannerFor({ hasGas, u, watt, tierNow, unitRate, breakeven, cut400, bill0, month, rates, dailyWon }) {
  const rate = Math.round(unitRate);
  const suThreshold = rates.electricity.superuser?.threshold ?? 1000;

  if (!hasGas) {
    // N4: 가스 미입력 → 전기 모드
    const cut = u <= 400 ? tierCutHours(u, watt, (rates.model?.month_days || 30), 400) : null;
    if (cut !== null) {
      return {
        state: 'N4',
        kicker: '전기 계산',
        headline: `전기 1kWh가 ${rate}원입니다.`,
        sub: `지금 ${Math.round(u).toLocaleString('ko-KR')}kWh에서 400kWh까지는 하루 ${formatHours(cut).text}. 손익분기 시간은 가스 사용량(지난겨울 ㎥·MJ·요금)을 넣으면 나옵니다.`,
        metricLabel: '400kWh까지',
        metricValue: formatHours(cut).text,
      };
    }
    return {
      state: 'N4',
      kicker: '이미 3단계',
      headline: `전기 1kWh가 ${rate}원입니다.`,
      sub: '이미 400kWh를 넘어 3단계입니다. 가스 사용량을 넣으면 이 히터의 하루 손익분기 시간이 나옵니다.',
      metricLabel: '1kWh당 실제 부담',
      metricValue: `${rate}원`,
    };
  }

  const beText = formatHours(breakeven.hours).text;
  if (u > 400) {
    // N3: 이미 3단계
    const perHour = Math.round((watt / 1000) * unitRate);
    const per8h = Math.round((watt / 1000) * 8 * (rates.model?.month_days || 30) * unitRate);
    return {
      state: 'N3',
      kicker: '3단계 · 손익분기',
      headline: `이미 3단계입니다. 전기 1kWh가 ${rate}원.`,
      sub: `${Math.round(watt).toLocaleString('ko-KR')}W 히터 1시간이면 ${perHour.toLocaleString('ko-KR')}원, 하루 8시간이면 월 ${per8h.toLocaleString('ko-KR')}원. 보일러를 끄면 하루 ${Math.round(dailyWon).toLocaleString('ko-KR')}원 아끼니 손익분기는 하루 ${beText}.`,
      metricLabel: '하루 손익분기',
      metricValue: beText,
      warning: u >= suThreshold,
    };
  }

  if (cut400 !== null && breakeven.hours > cut400 + EPS) {
    // N2: 400kWh 벽이 손익분기보다 먼저 옴 (금액은 전부 rates에서 계산)
    const table = tiersOf(rates, month);
    const basicBefore = table[1].basic.value;
    const basicAfter = table[2].basic.value;
    const jumpBase = basicAfter - basicBefore;
    const limit = table[1].up_to ?? 400;
    const jumpTotal = electricityBill(limit + 1, rates, month).total - electricityBill(limit, rates, month).total;
    return {
      state: 'N2',
      kicker: '3단계 벽이 먼저',
      headline: `히터 ${formatHours(cut400).text}이면 ${Math.round(limit + 1).toLocaleString('ko-KR')}kWh입니다.`,
      sub: `기본료가 ${basicBefore.toLocaleString('ko-KR')}원→${basicAfter.toLocaleString('ko-KR')}원(+${jumpBase.toLocaleString('ko-KR')}원), 부가세·기금 포함 1kWh에 +${jumpTotal.toLocaleString('ko-KR')}원. 손익분기 ${beText}보다 벽이 먼저 옵니다.`,
      metricLabel: '3단계까지',
      metricValue: formatHours(cut400).text,
      jumpTotal,
    };
  }

  // N1: 정상
  return {
    state: 'N1',
    kicker: '보일러를 끈다면',
    headline: `보일러를 끄면 하루 ${Math.round(dailyWon).toLocaleString('ko-KR')}원 아낍니다.`,
    sub: `이 히터로 하루 ${beText}까지가 손익분기. 그보다 짧게 쓰면 이득, 길면 손해입니다.`,
    metricLabel: '하루 손익분기',
    metricValue: beText,
  };
}

/** 요금표 유효기간 만료 검사 (화면 상단 배너) */
export function expiredRates(rates, today = new Date()) {
  const out = [];
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = iso(today);
  const visit = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (node.source && typeof node.source === 'object') {
      const to = node.source.effective_to;
      if (to && to < now) out.push({ path, org: node.source.org, doc: node.source.doc, effective_to: to });
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'source') continue;
      if (v && typeof v === 'object') visit(v, `${path}.${k}`);
    }
  };
  visit(rates.electricity, 'electricity');
  visit(rates.gas, 'gas');
  return out;
}
