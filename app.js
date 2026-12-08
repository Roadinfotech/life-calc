/**
 * app.js — 입력 바인딩, 상태, URL 파라미터, 화면 렌더링
 * 계산은 전부 calc.js(순수 함수)가 한다. 이 파일은 DOM만 다룬다.
 */
import {
  analyze, electricityBill, electricityFromBill, mjFromM3, mjFromGasBill,
  findRegion, customRegion, heatValueFor, formatHours, expiredRates, marginalUnitRate,
  sameHeatMultipleAtTier, tiersOf, seasonOf,
} from './calc.js';
import { makeCard } from './share-card.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Math.round(Number(n) || 0).toLocaleString('ko-KR');
const won = (n) => `${num(n)}원`;
const signedWon = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${won(Math.abs(n))}`;
const pct = (v) => `${(Number(v) * 100).toFixed(1).replace(/\.0$/, '')}%`;
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const HOUSE_PRESETS = {
  studio: { watt: 800, label: '원룸 23㎡' },
  two: { watt: 1200, label: '투룸 46㎡' },
  small: { watt: 1200, label: '59㎡' },
  apt: { watt: 2000, label: '84㎡' },
};

/**
 * 저전력 히터 참고 영역의 판매 링크 설정(제휴).
 * enabled:false로 두면 링크도 공정위 고지 문구도 화면에 그리지 않는다.
 * 지금은 쿠팡 파트너스 제품 링크 3종(400·600·800W)과 모델명을 넣고 켜 둔 상태라
 * 각 카드에 '쿠팡에서 보기'와 고지 문구가 함께 표시된다. (rates.json의 partner 슬롯과 별개 설정)
 */
const HEATER_LINKS = {
  enabled: true,
  disclosure: '이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.',
  products: {
    400: 'https://link.coupang.com/a/ji1ZoC3X0C',
    600: 'https://link.coupang.com/a/ji12n1qJYO',
    800: 'https://link.coupang.com/a/ji15pw8Qii',
  },
  models: {
    400: '신일 SEH-CB400AT',
    600: '신일 SEH-SY600WAT',
    800: '신일 SEH-SY800CP',
  },
};

const state = {
  rates: null,
  last: null,
  gasUnit: 'm3',
  month: new Date().getMonth() + 1,
  house: null,
  cardBlob: null,
};

/* ------------------------------------------------------------------ 초기화 */

init();

async function init() {
  try {
    const res = await fetch('./rates.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`rates.json ${res.status}`);
    state.rates = await res.json();
  } catch (err) {
    showFatal('요금표(rates.json)를 불러오지 못했습니다. 로컬 파일을 직접 열었다면 간단한 정적 서버로 열어 주세요.');
    return;
  }

  paintMeta();
  buildControls();
  bindEvents();
  renderHeaterLinks();
  hydrateFromUrl();
  setupStickyCta();
}

function showFatal(msg) {
  const box = $('#formError');
  box.hidden = false;
  box.textContent = msg;
  $('#submitBtn').disabled = true;
  $('#basisBody').innerHTML = `<p class="basis__loading">${esc(msg)}</p>`;
}

function paintMeta() {
  const { meta, gas } = state.rates;
  $('#rateBadgeDate').textContent = meta.checked_at;
  $('#basisDate').textContent = meta.checked_at;
  $('#footerDate').textContent = meta.checked_at;
  $('#footerNext').textContent = meta.next_review;
  $('#disclaimer').textContent = meta.notice;

  const expired = expiredRates(state.rates, new Date());
  if (expired.length) {
    const list = expired.map((e) => `${e.org} ${e.doc}(~${e.effective_to})`).join(', ');
    $('#expiredBanner').hidden = false;
    $('#expiredText').innerHTML = `이 계산은 <b>${esc(list)}</b>의 적용기간이 지난 값으로 계산됩니다. 이후 요금이 바뀌었을 수 있습니다.`;
  }
  // 화면에서 쓰지 않는 값이지만 참조만 해 둔다(스키마 확인용)
  void gas.wholesale;
}

function buildControls() {
  const { rates } = state;
  const regionSel = $('#region');
  regionSel.innerHTML = [
    ...rates.gas.regions.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`),
    '<option value="custom">직접 입력 (단가)</option>',
  ].join('');

  const effSel = $('#boilerEff');
  effSel.innerHTML = rates.constants.boiler_efficiency.options
    .map((o) => `<option value="${o.value}"${o.value === rates.constants.boiler_efficiency.default ? ' selected' : ''}>${esc(o.label)}</option>`)
    .join('') + '<option value="custom">직접 입력</option>';
  effSel.value = String(rates.constants.boiler_efficiency.default);

  const hEffSel = $('#heaterEff');
  hEffSel.innerHTML = rates.constants.heater_efficiency.options
    .map((o) => `<option value="${o.value}"${o.value === rates.constants.heater_efficiency.default ? ' selected' : ''}>${esc(o.label)}</option>`)
    .join('');
  hEffSel.value = String(rates.constants.heater_efficiency.default);

  $('#region').value = 'seoul';
  syncPressed();
}

function bindEvents() {
  const form = $('#calcForm');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    compute({ scroll: true });
  });

  $('#stickyBtn')?.addEventListener('click', () => {
    form.requestSubmit();
  });

  // 1) 월 요금 역산
  const invBtn = $('#openInvert');
  invBtn.addEventListener('click', () => {
    const panel = $('#invertPanel');
    const open = panel.hidden;
    panel.hidden = !open;
    invBtn.setAttribute('aria-expanded', String(open));
    if (open) $('#invertWon').focus();
  });
  $('#doInvert').addEventListener('click', doInvert);
  $('#invertWon').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doInvert(); } });
  $('#invertOut').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-apply-kwh]');
    if (!btn) return;
    $('#u').value = btn.dataset.applyKwh;
    $('#invertPanel').hidden = true;
    invBtn.setAttribute('aria-expanded', 'false');
    $('#u').focus();
    compute({ scroll: true });
  });

  // 2) 집 프리셋
  $$('.chip[data-house]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.dataset.house;
      $$('.chip[data-house]').forEach((c) => c.classList.toggle('is-on', c === chip));
      state.house = key;
      syncPressed();
      const preset = HOUSE_PRESETS[key];
      if (preset) {
        $('#watt').value = preset.watt;
        syncWattChips();
        $('#houseHint').innerHTML = `<b>${esc(preset.label)}</b> 프리셋 — 히터를 ${num(preset.watt)}W로 채웠습니다. 가스 사용량은 고지서 값을 넣어 주세요(평균값은 확인 전이라 채우지 않습니다).`;
      } else {
        $('#houseHint').innerHTML = '평수를 고르지 않고 직접 입력합니다. 히터 소비전력과 가스 사용량을 직접 넣어 주세요.';
      }
    });
  });

  // 3) 히터 프리셋
  $$('.chip[data-watt]').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('#watt').value = chip.dataset.watt;
      syncWattChips();
    });
  });
  $('#watt').addEventListener('input', syncWattChips);

  // 4) 지역
  $('#region').addEventListener('change', (e) => {
    const custom = e.target.value === 'custom';
    $('#customRateWrap').hidden = !custom;
    if (custom) $('#customRate').focus();
    updateRegionHint();
  });

  // 가스 단위
  $$('.seg__btn[data-gas-unit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.seg__btn[data-gas-unit]').forEach((b) => b.classList.toggle('is-on', b === btn));
      state.gasUnit = btn.dataset.gasUnit;
      syncPressed();
      $('#gasUnitLabel').textContent = state.gasUnit === 'm3' ? '㎥' : state.gasUnit === 'mj' ? 'MJ' : '원';
      $('#gas').placeholder = state.gasUnit === 'm3' ? '예: 160' : state.gasUnit === 'mj' ? '예: 6764' : '예: 167620';
      $('#gasHint').innerHTML = state.gasUnit === 'won'
        ? '고지서 <b>총 요금</b>을 넣으면 난방분 단가로 사용열량을 역산합니다(기본료·취사분이 섞이면 차이가 납니다).'
        : state.gasUnit === 'mj'
          ? '고지서에 <b>사용열량(MJ)</b>이 있으면 그 값을 그대로 넣는 것이 가장 정확합니다.'
          : '고지서의 <b>사용량(㎥)</b>입니다. 온압보정계수와 월 평균열량으로 MJ로 환산합니다.';
    });
  });

  // 결과 조작
  $('#assistHours').addEventListener('change', () => compute({ scroll: false }));
  $('#assistHours').addEventListener('input', debounce(() => compute({ scroll: false }), 400));
  $('#saveCard').addEventListener('click', saveCard);
  $('#copyLink').addEventListener('click', copyLink);
  $('#verdictInfo').addEventListener('click', openBasisAtRates);

  // 특수 세대 체크 → 계산 중단 안내
  ['#isDistrict', '#isNight'].forEach((sel) => {
    $(sel).addEventListener('change', () => {
      const on = $('#isDistrict').checked || $('#isNight').checked;
      if (!on) { $('#formError').hidden = true; return; }
      $('#result').hidden = true;
      $('#formError').hidden = false;
      $('#formError').textContent = $('#isDistrict').checked
        ? '지역난방(집단에너지) 세대는 난방비가 관리비에 포함되고 요금 구조가 달라 이 계산기로 계산할 수 없습니다. 정확한 비교는 관리사무소 난방비 단가를 확인해 주세요.'
        : '심야전기 요금제는 경부하·중간부하·최대부하 단가가 따로 적용되어 이 계산기 범위 밖입니다. 한전 심야전력 요금표로 별도 계산이 필요합니다.';
    });
  });
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** 월 요금 → kWh 역산 (기획서 §4.5). 이분 탐색 1kWh 정확도. */
function doInvert() {
  const out = $('#invertOut');
  const raw = $('#invertWon').value.trim();
  const target = Number(raw);
  if (!raw || !(target > 0)) {
    out.textContent = '고지서의 월 전기요금(원)을 넣어 주세요.';
    $('#invertWon').focus();
    return;
  }
  const r = electricityFromBill(target, state.rates, state.month);
  const note = r.exact
    ? '고지서 금액과 정확히 일치하는 사용량을 찾았습니다.'
    : `이 사용량의 청구액은 ${won(r.bill)}입니다(차이 ${signedWon(r.diff)}, 10원 절사 때문). 고지서 사용량과 차이가 크면 사용량을 직접 넣어 주세요.`;
  out.innerHTML = `<b>약 ${num(r.kwh)}kWh</b>로 보입니다. ${esc(note)}`
    + ` <button type="button" class="ghost-btn" data-apply-kwh="${r.kwh}">이 값 적용</button>`;
}

function syncWattChips() {
  const v = String(Number($('#watt').value) || '');
  $$('.chip[data-watt]').forEach((c) => c.classList.toggle('is-on', c.dataset.watt === v));
  syncPressed();
}

function syncPressed() {
  $$('.chip, .seg__btn').forEach((b) => b.setAttribute('aria-pressed', b.classList.contains('is-on') ? 'true' : 'false'));
}

function updateRegionHint() {
  const { rates } = state;
  const id = $('#region').value;
  if (id === 'custom') {
    $('#regionHint').innerHTML = '공급사 고지서의 <b>난방용 단가(원/MJ)</b>를 넣으세요. 부가세는 별도로 10%를 더합니다.';
    return;
  }
  const r = findRegion(rates, id);
  const grade = r.heating_rate.source.status === 'B' ? ' <b>(2차 자료)</b>' : '';
  $('#regionHint').innerHTML = `${esc(r.provider)} · ${esc(r.name)} 주택용 ${r.heating_rate.value}원/MJ, 기본료 ${num(r.basic_fee.value)}원/월${grade} · 적용 ${esc(r.heating_rate.source.effective_from)}`;
}

/* ------------------------------------------------------------------ 입력 → 계산 */

function readForm() {
  const uRaw = $('#u').value.trim();
  const wattRaw = $('#watt').value.trim();
  const gasRaw = $('#gas').value.trim();
  const region = $('#region').value;
  const customRate = Number($('#customRate').value) || 0;
  const boilerEff = Number($('#boilerEff').value) || state.rates.constants.boiler_efficiency.default;
  const heaterEff = Number($('#heaterEff').value) || state.rates.constants.heater_efficiency.default;
  const assistHours = Number($('#assistHours').value);
  const gasValue = gasRaw === '' ? null : Number(gasRaw);

  return {
    u: uRaw === '' ? null : Number(uRaw),
    watt: wattRaw === '' ? null : Number(wattRaw),
    gasValue, gasUnit: state.gasUnit, region, customRate,
    boilerEff, heaterEff,
    assistHours: Number.isFinite(assistHours) ? assistHours : 4,
  };
}

function validate(input) {
  const errs = [];
  if (input.u === null) errs.push('지난달 전기 사용량을 넣어 주세요.');
  else if (!Number.isFinite(input.u) || input.u < 0 || input.u > 3000) errs.push('전기 사용량은 0~3,000kWh 사이로 넣어 주세요.');
  if (input.watt === null || !Number.isFinite(input.watt) || input.watt < 50 || input.watt > 6000) errs.push('히터 소비전력은 50~6,000W 사이로 넣어 주세요.');
  if (input.gasValue !== null && (!Number.isFinite(input.gasValue) || input.gasValue <= 0)) errs.push('가스 사용량은 0보다 큰 숫자로 넣거나, 비워 주세요.');
  if (input.region === 'custom' && !(input.customRate > 0)) errs.push('직접 입력 지역은 난방 단가(원/MJ)가 필요합니다.');
  return errs;
}

function compute({ scroll }) {
  if (!state.rates) return;
  if ($('#isDistrict').checked || $('#isNight').checked) {
    $('#result').hidden = true;
    return;
  }
  const raw = readForm();
  const errs = validate(raw);
  if (errs.length) {
    const box = $('#formError');
    box.hidden = false;
    box.textContent = errs[0];
    (raw.u === null ? $('#u') : raw.watt === null ? $('#watt') : $('#gas')).focus();
    return;
  }
  $('#formError').hidden = true;

  const rates = state.rates;
  const month = state.month;
  const region = raw.region === 'custom' ? customRegion(raw.customRate) : findRegion(rates, raw.region);

  let gasMj = null;
  if (raw.gasValue !== null) {
    gasMj = raw.gasUnit === 'm3' ? mjFromM3(raw.gasValue, region, rates, month)
      : raw.gasUnit === 'mj' ? raw.gasValue
        : mjFromGasBill(raw.gasValue, region, rates);
  }

  const a = analyze({
    u: raw.u, watt: raw.watt, region: raw.region, customRate: raw.customRate,
    gasMj, month, boilerEff: raw.boilerEff, heaterEff: raw.heaterEff, assistHours: raw.assistHours,
  }, rates);

  state.last = { a, raw, gasMj };
  state.cardBlob = null;
  $('#cardPreview').hidden = true;

  renderResult(a);
  $('#result').hidden = false;
  $('#stickyCta').hidden = true;
  updateUrl(raw, gasMj);
  countRun();

  if (scroll) {
    const top = $('#result').getBoundingClientRect().top + window.scrollY - 72;
    window.scrollTo({ top, behavior: 'smooth' });
  }
}

/* ------------------------------------------------------------------ 렌더 */

function renderResult(a) {
  renderVerdict(a);
  renderSameHeat(a);
  renderGauge(a);
  renderTable(a);
  renderPartner(a);
  renderHeaterGuide(a);
  renderBasis(a);
}

/**
 * 저전력 히터 규격 참고(결과 하단).
 * 월 전기료는 지금 이 집의 1kWh당 단가로 계산한 증가분 추정이다(하루 8시간·30일).
 * 제휴 링크는 HEATER_LINKS.enabled일 때만 붙인다.
 */
function renderHeaterGuide(a) {
  const rate = Number(a.unitRate) || 0;
  $$('[data-heater-won]').forEach((el) => {
    const w = Number(el.dataset.heaterWon);
    const kwh = (w / 1000) * 8 * 30;
    el.textContent = `약 ${won(Math.round((kwh * rate) / 10) * 10)}`;
  });

  renderHeaterLinks();
}

/**
 * 히터 카드의 쿠팡 파트너스 링크·공정위 고지.
 * HEATER_LINKS.enabled일 때만 붙는다. 계산 전에도 보이도록 초기화 때 한 번,
 * 결과를 그릴 때 한 번 호출한다(중복 삽입은 기존 링크를 지우고 다시 그린다).
 */
function renderHeaterLinks() {
  const cards = $$('[data-heater-guide]');
  cards.forEach((card) => {
    const old = card.querySelector('.heater-card__link');
    if (old) old.remove();
  });

  const note = $('#heaterDisclosure');
  if (!HEATER_LINKS.enabled) {
    if (note) { note.textContent = ''; note.hidden = true; }
    return;
  }

  cards.forEach((card) => {
    const key = card.dataset.heaterGuide;
    const href = HEATER_LINKS.products[key];
    if (!href) return;
    const link = document.createElement('a');
    link.className = 'heater-card__link';
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer sponsored';
    link.textContent = '쿠팡에서 보기';
    const label = HEATER_LINKS.models[key] ? `${HEATER_LINKS.models[key]} 상품` : `${key}W 히터`;
    link.setAttribute('aria-label', `${label} — 쿠팡 상품 페이지 새 창에서 열기`);
    card.appendChild(link);
  });

  if (note) {
    note.textContent = HEATER_LINKS.disclosure;
    note.hidden = false;
  }
}

/**
 * 제휴 슬롯(§3.4). 쿠팡파트너스 미가입·미승인 상태라 rates.json의 partner.enabled=false —
 * 지금은 빈 박스도 남기지 않고 숨긴다. 승인 뒤 enabled를 true로 바꾸면
 * 공정위 고지 문구와 매칭 슬롯이 이 자리에 그려진다(링크 삽입은 승인 후 작업).
 */
function renderPartner(a) {
  const partner = state.rates.partner || {};
  const box = $('#partnerBlock');
  if (!partner.enabled || !Array.isArray(partner.slots) || partner.slots.length === 0) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const h = a.breakeven ? a.breakeven.hours : null;
  const match = h === null ? 'long' : h <= 4 ? 'short' : h >= 8 ? 'long' : a.input.u > 380 ? 'tier3' : 'long';
  const slots = partner.slots.filter((s) => s.match === match);
  if (!slots.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.innerHTML = `<p class="partner__disclosure">${esc(partner.disclosure)}</p>`
    + slots.map((s) => `<div class="card block"><strong>${esc(s.title)}</strong><p class="table-note">${(s.items || []).map(esc).join(' · ')}</p></div>`).join('');
  box.hidden = false;
}

function renderVerdict(a) {
  const b = a.banner;
  $('#verdictKicker').textContent = b.kicker || '';
  $('#verdictMetric').textContent = b.metricValue || '—';
  $('#verdictMetricLabel').textContent = b.metricLabel || '';
  $('#verdictHeadline').textContent = b.headline || '';
  $('#verdictSub').textContent = b.sub || '';

  const chips = [];
  if (a.gas) chips.push(`<span class="vchip">보일러 하루 <b>${won(a.gas.dailyWon)}</b></span>`);
  chips.push(`<span class="vchip">지금 전기 <b>${Math.round(a.unitRate)}원</b>/kWh</span>`);
  if (a.gas) chips.push(`<span class="vchip">보조 ${a.assist.hours}시간 <b>${signedWon(a.assist.delta)}</b>/월</span>`);
  if (b.state === 'N2' && a.cut400 !== null) {
    chips.push(`<span class="vchip vchip--warn">3단계까지 <b>${formatHours(a.cut400).text}</b></span>`);
  }
  if (b.state === 'N3') chips.push('<span class="vchip vchip--warn">3단계 · 슈퍼유저 구간</span>');
  $('#verdictChips').innerHTML = chips.join('');

  const v = $('#verdict');
  v.classList.toggle('is-warn', b.state === 'N2' || b.state === 'N3');
}

/** 같은 열량 배수 — 보조 사용분(하루 assistHours) 평균 기준, 없으면 현재 단계 기준 */
function multipleFor(a) {
  if (a.assist && a.assist.hours > 0 && a.assist.multiple) return a.assist.multiple;
  return sameHeatMultipleAtTier({
    u: a.input.u, region: hedgeRegion(a), rates: state.rates, month: a.input.month,
    boilerEff: a.input.boilerEff, heaterEff: a.input.heaterEff,
  });
}

function hedgeRegion(a) {
  return state.rates.gas.regions.find((r) => r.id === a.input.region.id) || a.input.region;
}

function renderSameHeat(a) {
  const el = $('#sameHeatText');
  if (!a.gas) {
    el.innerHTML = '가스 사용량을 넣으면 <b>같은 열량 비교</b>와 손익분기 시간이 함께 나옵니다. 지금은 전기 요금만 계산했습니다.';
    return;
  }
  const mult = multipleFor(a);
  el.innerHTML = `같은 온도로 <b>집 전체</b>를 데우려면 히터는 보일러보다 <b>${mult.toFixed(1)}배</b> 비쌉니다. 이 계산은 히터가 있는 <b>방 하나만</b> 데우는 경우입니다.`;
}

function renderGauge(a) {
  const { u, watt } = a.input;
  const max = 1000;
  const nowPct = Math.min(100, (u / max) * 100);
  const ghostKwh = u + a.assist.kwh;
  const ghostPct = Math.min(100, (ghostKwh / max) * 100);

  $('#gaugeNow').style.left = `${nowPct}%`;
  $('#gaugeNowLabel').textContent = `${num(u)}kWh`;

  const ghost = $('#gaugeGhost');
  if (a.assist.kwh > 0) {
    ghost.hidden = false;
    ghost.style.left = `${ghostPct}%`;
    $('#gaugeGhostLabel').textContent = `+${num(a.assist.kwh)}kWh`;
  } else {
    ghost.hidden = true;
  }

  const rates = state.rates;
  const month = a.input.month;
  const table = tiersOf(rates, month);
  const limit = table[1].up_to ?? 400;
  const b1 = table[1].basic.value;
  const b2 = table[2].basic.value;
  const jump = electricityBill(limit + 1, rates, month).total - electricityBill(limit, rates, month).total;
  const seasonLabel = seasonOf(month) === 'summer' ? '여름(7~8월) 구간 300/450kWh' : month >= 12 || month <= 2 ? '12~2월 구간 200/400kWh' : '그 외 기간 구간 200/400kWh';
  $('.block__head p', $('#gaugeBlock')).textContent = `한전 주택용(저압) · ${seasonLabel}`;

  const msg = $('#gaugeMsg');
  if (u > limit) {
    msg.innerHTML = `이미 <b>3단계</b>입니다. 지금 ${num(u)}kWh에 히터 하루 ${a.assist.hours}시간(월 ${num(a.assist.kwh)}kWh)을 더하면 <b>${num(ghostKwh)}kWh</b>, 1kWh당 실제 부담은 <b>${Math.round(a.unitRate)}원</b>입니다.`;
  } else if (a.cut400 !== null) {
    const cut = formatHours(a.cut400);
    msg.innerHTML = `지금 <b>${num(u)}kWh</b> → ${num(watt)}W 히터를 하루 ${cut.text}만 켜도 <b>${num(limit)}kWh</b>를 넘어 3단계(기본료 ${num(b1)}→${num(b2)}원, 부가세·기금 포함 1kWh에 <b>+${num(jump)}원</b>)가 됩니다.`;
  } else {
    msg.innerHTML = `지금 <b>${num(u)}kWh</b>는 3단계 구간입니다.`;
  }

  const su = rates.electricity.superuser;
  const cut1000 = a.cut1000 !== null && a.cut1000 !== undefined ? ` 1,000kWh까지는 하루 ${formatHours(a.cut1000).text}.` : '';
  $('#gaugeNote').textContent = `${num(su.threshold)}kWh를 넘는 ${su.months.includes(month) ? '겨울·여름' : '해당 월'} 사용분에는 ${su.rate.value}원/kWh(슈퍼유저)가 붙습니다.${cut1000}`;
}

function renderTable(a) {
  const body = $('#compareBody');
  $('#thAssist').textContent = String(a.input.hours ?? a.assist.hours);
  body.innerHTML = a.rows.map((r) => {
    const cls = r.strong ? 'is-total' : r.diff ? 'is-diff' : r.sub ? 'is-season' : '';
    if (r.diff) {
      const aCell = r.assist === null ? '<td>—</td>' : `<td class="${r.assist > 0 ? 'pos' : r.assist < -400 ? 'pos' : 'zero'}">${signedWon(r.assist)}</td>`;
      const sCell = r.stop === null ? '<td>—</td>' : `<td class="${Math.abs(r.stop) <= 400 ? 'zero' : 'pos'}">${signedWon(r.stop)}</td>`;
      return `<tr class="${cls}"><th scope="row">${esc(r.label)}</th><td>—</td>${aCell}${sCell}</tr>`;
    }
    const delta = (r.key === 'elec' || r.key === 'total') && r.boiler !== null ? r.assist - r.boiler : null;
    const chip = delta ? `<span class="delta ${delta > 0 ? 'pos' : 'zero'}">${signedWon(delta)}</span>` : '';
    return `<tr class="${cls}"><th scope="row">${esc(r.label)}</th>`
      + `<td>${r.boiler === null ? '—' : won(r.boiler)}</td>`
      + `<td>${won(r.assist)}${chip}</td>`
      + `<td>${r.stop === null ? '—' : won(r.stop)}</td></tr>`;
  }).join('');

  const notes = [
    `12~2월 3개월은 매달 같은 사용량을 쓴다고 가정한 단순 3배입니다.`,
    a.gas ? `가스 기본료는 보일러를 꺼도 부과되므로 난방분 비교에서 제외했습니다.` : '',
    a.breakeven ? `‘히터만’ 열은 손익분기 ${formatHours(a.breakeven.hours).text} 기준이라 1분 탐색 오차(±1kWh)로 0원에 딱 맞지 않을 수 있습니다.` : '',
  ].filter(Boolean);
  $('#tableNote').textContent = notes.join(' ');
  $('#compareCaption').textContent = `보일러 유지, 하루 ${a.assist.hours}시간 보조 사용, 보일러 정지 세 경우의 월 요금 비교`;
}

/* ------------------------------------------------------------------ 근거 아코디언 */

function srcCell(source, opts = {}) {
  if (!source) return '<td class="src">—</td>';
  const badge = `<span class="badge badge--${esc(source.status || 'U')}">${esc(source.status || 'U')}</span>`;
  const org = shortOrg(source.org);
  const doc = shortDoc(source.doc);
  const full = `${source.org} ${source.doc}${source.note ? ' — ' + source.note : ''}`;
  const name = source.url
    ? `<a href="${esc(source.url)}" target="_blank" rel="noopener" title="${esc(full)}">${esc(org)} ${esc(doc)}</a>`
    : `${esc(org)} ${esc(doc)}`;
  const when = source.effective_from
    ? `${esc(source.effective_from)}${source.effective_to ? `~${esc(source.effective_to)}` : '~'}`
    : esc(source.basis || '—');
  const checked = source.checked_at ? esc(String(source.checked_at).slice(2)) : '—';
  return `<td class="src">${name}${badge}<br><span>${when}</span> <span class="src__chk">· 확인 ${checked}</span></td>`;
}

const SHORT_ORG = {
  '한국전력공사': '한전', '산업통상자원부': '산업부', '한국도시가스협회': '도시가스협회',
  '한국가스공사': '가스공사', '한국에너지공단': '에너지공단', '인천광역시': '인천시',
  '부산광역시': '부산시', '서울도시가스': '서울도시가스', '삼천리': '삼천리',
};
const SHORT_DOC = [
  ['별표1', '별표1'],
  ['별표7', '별표7'],
  ['연료비조정', '4분기 공지'],
  ['제36조', '시행령 제36조'],
  ['제30조', '법 제30조'],
  ['인증기준', '보일러 인증기준'],
  ['효율관리제도', '효율 공시'],
  ['열량제도', '열량제도'],
  ['도매요금', '도매요금'],
];

function shortOrg(org) {
  return SHORT_ORG[org] || org || '';
}

function shortDoc(doc) {
  const s = String(doc || '');
  for (const [key, label] of SHORT_DOC) if (s.includes(key)) return label;
  const base = s.split('(')[0].split('—')[0].trim();
  return base.length > 18 ? `${base.slice(0, 17)}…` : base;
}

function renderBasis(a) {
  const { rates } = state;
  const region = hedgeRegion(a);
  const month = a.input.month;
  const table = tiersOf(rates, month);
  const tierNames = ['1단계', '2단계', '3단계'];
  const su = rates.electricity.superuser;

  const tierRows = table.map((t, i) => {
    const range = i === 0 ? `~${t.up_to}kWh` : t.up_to ? `${table[i - 1].up_to}~${t.up_to}kWh` : `${table[i - 1].up_to}kWh 초과`;
    return `<tr><td>${tierNames[i]} <span class="src">(${range})</span></td>`
      + `<td class="num">${num(t.basic.value)}원/월<br>${t.rate.value}원/kWh</td>`
      + `${srcCell(t.rate.source)}</tr>`;
  }).join('');

  const effRows = [100, 300, 500, su.threshold + 100].map((u, i) => {
    const label = i === 0 ? '1단계 (≤200kWh)' : i === 1 ? '2단계 (201~400)' : i === 2 ? '3단계 (401~1,000)' : `겨울 ${num(su.threshold)}kWh 초과`;
    const rate = marginalUnitRate(u, rates, month);
    return `<tr><td>${label}</td><td class="num">약 ${Math.round(rate)}원/kWh</td></tr>`;
  }).join('');

  const jump = electricityBill(401, rates, month).total - electricityBill(400, rates, month).total;

  const gasRate = region.heating_rate;
  const heat = heatValueFor(rates, region.id, month);
  const gasRows = `
    <tr><td>주택용 난방 단가</td><td class="num">${gasRate.value}원/MJ</td>${srcCell(gasRate.source)}</tr>
    ${region.cooking_rate && region.cooking_rate.value !== gasRate.value ? `<tr><td>취사용 단가</td><td class="num">${region.cooking_rate.value}원/MJ</td>${srcCell(region.cooking_rate.source)}</tr>` : ''}
    <tr><td>기본료 <span class="src">(난방분 비교에서 제외)</span></td><td class="num">${num(region.basic_fee?.value || 0)}원/월</td>${srcCell(region.basic_fee?.source || gasRate.source)}</tr>
    <tr><td>온압보정계수</td><td class="num">${region.correction_factor?.value ?? 1}</td>${srcCell(region.correction_factor?.source)}</tr>
    <tr><td>월 평균열량${heat.fallback && region.id !== 'seoul' ? ' <span class="src">(서울 공시값 대체)</span>' : ''}</td><td class="num">${heat.value}MJ/㎥</td>${srcCell(heat.source)}</tr>
    <tr><td>부가가치세</td><td class="num">${pct(rates.gas.vat_rate.value)}</td>${srcCell(rates.gas.vat_rate.source)}</tr>`;

  const mjPerDay = a.gas ? a.gas.heatPerDay : 0;
  const eff = a.input.boilerEff;
  const formulas = [
    `전기요금계 = floor(기본료) + floor(전력량요금) + 사용량 × (기후환경 ${rates.electricity.climate.value} + 연료비조정 ${rates.electricity.fuel_adjust.value})`,
    `부가세     = round(전기요금계 × ${rates.electricity.vat_rate.value})      ← 전기요금계 전체 기준 (공개 계산기 5건 원단위 일치)`,
    `기금       = floor(전기요금계 × ${rates.electricity.fund_rate.value} / 10) × 10`,
    `청구액     = floor((전기요금계 + 부가세 + 기금) / 10) × 10`,
    '',
    `가스 사용열량 = ㎥ × 온압보정 ${region.correction_factor?.value ?? 1} × 월평균열량 ${heat.value}MJ`,
    `난방 가스비   = 사용열량 × ${gasRate.value}원/MJ × ${1 + rates.gas.vat_rate.value}`,
    '',
    `하루 보일러비 = 하루 사용열량 ${mjPerDay ? mjPerDay.toFixed(1) + 'MJ' : '(가스 입력 시)'} × ${gasRate.value} × ${1 + rates.gas.vat_rate.value}`,
    `손익분기 h*   = 전기 차액(h) ≤ 하루 보일러비 × ${rates.model.month_days} 를 만족하는 최대 h`,
    `              (요금이 계단식이라 닫힌 해가 없어 1분 단위 이분 탐색, 최대 ${rates.model.heater_max_hours}시간)`,
  ].join('\n');

  const assumptions = [
    ...rates.assumptions,
    `보일러 효율 ${pct(eff)} 적용 · 같은 열량 비교에만 사용`,
    `1kWh = ${rates.constants.kwh_to_mj.value}MJ`,
    `이번 계산의 월 일수 ${rates.model.month_days}일`,
  ].map((t) => `<li>${esc(t)}</li>`).join('');

  const exclusions = rates.exclusions.map((t) => `<li>${esc(t)}</li>`).join('');

  const body = $('#basisBody');
  body.innerHTML = `
    <div class="bb">
      <p class="bb__title"><span>①</span>적용 요금표 — 전기</p>
      <p class="bb__sub">${esc(rates.electricity.provider)} ${esc(rates.electricity.plan)} · ${esc(rates.electricity.tiers_source.doc)} (${esc(rates.electricity.tiers_source.effective_from)} 시행)</p>
      <table class="btable">
        <thead><tr><th>항목</th><th style="text-align:right">값</th><th>출처 · 적용기간</th></tr></thead>
        <tbody>
          ${tierRows}
          <tr><td>슈퍼유저 (1,000kWh 초과)</td><td class="num">${su.rate.value}원/kWh</td>${srcCell(su.rate.source)}</tr>
          <tr><td>기후환경요금</td><td class="num">${rates.electricity.climate.value}원/kWh</td>${srcCell(rates.electricity.climate.source)}</tr>
          <tr><td>연료비조정단가</td><td class="num">+${rates.electricity.fuel_adjust.value}원/kWh</td>${srcCell(rates.electricity.fuel_adjust.source)}</tr>
          <tr><td>전력산업기반기금</td><td class="num">${pct(rates.electricity.fund_rate.value)}</td>${srcCell(rates.electricity.fund_rate.source)}</tr>
          <tr><td>부가가치세</td><td class="num">${pct(rates.electricity.vat_rate.value)}</td>${srcCell(rates.electricity.vat_rate.source)}</tr>
        </tbody>
      </table>

      <p class="bb__title" style="margin-top:20px"><span></span>1kWh를 더 쓸 때 실제로 늘어나는 돈</p>
      <p class="bb__sub">부가세·기금·기후환경·연료비조정을 모두 반영한 유효단가입니다. 400→401kWh 경계에서는 기본료 점프까지 더해져 1kWh에 <b>${num(jump)}원</b>이 됩니다.</p>
      <table class="btable">
        <thead><tr><th>구간</th><th style="text-align:right">유효단가</th></tr></thead>
        <tbody>${effRows}
          <tr><td>경계 점프 (400→401kWh)</td><td class="num">1kWh에 ${num(jump)}원</td></tr>
        </tbody>
      </table>

      <p class="bb__title" style="margin-top:20px"><span>②</span>적용 요금표 — 가스</p>
      <p class="bb__sub">${esc(region.provider)} · ${esc(region.name)} 주택용${region.source_status_text || ''}</p>
      <table class="btable">
        <thead><tr><th>항목</th><th style="text-align:right">값</th><th>출처 · 적용기간</th></tr></thead>
        <tbody>${gasRows}</tbody>
      </table>
      ${region.cross_check ? `<p class="bb__sub" style="margin-top:8px">교차 확인: <a href="${esc(region.cross_check.url)}" target="_blank" rel="noopener">${esc(region.cross_check.doc)}</a>${region.cross_check.result ? ' — ' + esc(region.cross_check.result) : ''}</p>` : ''}
    </div>

    <div class="bb">
      <p class="bb__title"><span>③</span>계산식</p>
      <div class="formula">${esc(formulas)}</div>
    </div>

    <div class="bb">
      <p class="bb__title"><span>④</span>가정</p>
      <ul class="assume">${assumptions}</ul>
    </div>

    <div class="bb">
      <p class="bb__title"><span>⑤</span>계산하지 않은 것</p>
      <ul class="assume">${exclusions}</ul>
    </div>

    <div class="bb">
      <p class="bb__title"><span>⑥</span>고지</p>
      <p class="notice">${esc(rates.meta.notice)}<br>
      기준일 <b>${esc(rates.meta.checked_at)}</b> · 다음 갱신 예정 <b>${esc(rates.meta.next_review)}</b>. ${esc(rates.meta.next_review_note)}<br>
      가스 요금은 시·도 승인 사항이라 같은 지역에서도 공급사별로 다를 수 있습니다. 고지서 단가를 직접 넣으면 더 정확합니다.</p>
    </div>`;
}

function openBasisAtRates() {
  const basis = $('#basis');
  basis.open = true;
  const first = $('.bb', basis);
  first?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (first) {
    first.style.transition = 'background-color .3s';
    first.style.backgroundColor = '#F3F4F6';
    setTimeout(() => { first.style.backgroundColor = ''; }, 1500);
  }
}

/* ------------------------------------------------------------------ URL */

function updateUrl(raw, gasMj) {
  const p = new URLSearchParams();
  p.set('u', String(raw.u));
  p.set('w', String(raw.watt));
  p.set('r', raw.region);
  if (raw.region === 'custom') p.set('cr', String(raw.customRate));
  if (gasMj) {
    p.set('g', String(raw.gasValue));
    p.set('gu', raw.gasUnit);
  }
  if (raw.boilerEff && raw.boilerEff !== state.rates.constants.boiler_efficiency.default) p.set('be', String(raw.boilerEff));
  if (raw.heaterEff && raw.heaterEff !== 1) p.set('he', String(raw.heaterEff));
  if (raw.assistHours !== 4) p.set('ah', String(raw.assistHours));
  p.set('m', String(state.month));
  try { history.replaceState(null, '', `${location.pathname}?${p.toString()}`); } catch { /* file:// */ }
}

function hydrateFromUrl() {
  const p = new URLSearchParams(location.search);
  if (!p.has('u')) { updateRegionHint(); return; }

  $('#u').value = p.get('u') || '';
  if (p.has('w')) { $('#watt').value = p.get('w'); syncWattChips(); }
  if (p.has('r')) {
    $('#region').value = p.get('r');
    if (p.get('r') === 'custom') {
      $('#customRateWrap').hidden = false;
      $('#customRate').value = p.get('cr') || '';
    }
  }
  if (p.has('g')) {
    $('#gas').value = p.get('g');
    const gu = p.get('gu') || 'm3';
    const btn = $(`.seg__btn[data-gas-unit="${gu}"]`);
    if (btn) btn.click();
  }
  if (p.has('be')) $('#boilerEff').value = p.get('be');
  if (p.has('he')) $('#heaterEff').value = p.get('he');
  if (p.has('ah')) $('#assistHours').value = p.get('ah');
  if (p.has('m')) state.month = Number(p.get('m')) || state.month;
  updateRegionHint();
  compute({ scroll: false });
}

async function copyLink() {
  const url = location.href;
  const status = $('#shareStatus');
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = '링크를 복사했습니다. 같은 숫자로 결과가 바로 열립니다.';
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); status.textContent = '링크를 복사했습니다.'; } catch { status.textContent = '복사에 실패했습니다. 주소창의 링크를 복사해 주세요.'; }
    ta.remove();
  }
  setTimeout(() => { status.textContent = ''; }, 4000);
}

/** PNG를 파일로 내려받는다(공유 미지원·실패 시 대체 경로). */
function downloadBlob(blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'heating-breakeven-card.png';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

async function saveCard() {
  const { a } = state.last || {};
  if (!a) return;
  const status = $('#shareStatus');
  status.textContent = '카드를 만드는 중…';
  try {
    const blob = await makeCard({
      a, rates: state.rates, region: hedgeRegion(a),
      metric: a.banner.metricValue, kicker: a.banner.metricLabel,
      dailyWon: a.gas ? a.gas.dailyWon : null,
      multiple: a.gas ? multipleFor(a) : null,
      cutText: a.cut400 !== null && a.cut400 !== undefined ? formatHours(a.cut400).text : null,
      state3: a.banner.state,
      checkedAt: state.rates.meta.checked_at,
      url: location.host ? `${location.origin}${location.pathname}` : 'heating-breakeven.pages.dev',
    });
    state.cardBlob = blob;
    const file = new File([blob], 'heating-breakeven-card.png', { type: 'image/png' });

    const img = $('#cardImage');
    if (img.src) URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(blob);
    $('#cardPreview').hidden = false;

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '우리집 난방비 손익분기', text: `히터 하루 ${a.banner.metricValue}까지` });
        status.textContent = '공유했습니다.';
        return;
      } catch (err) {
        // 사용자가 공유 시트를 닫은 경우와, 공유 자체가 실패한 경우를 나눈다.
        if (err?.name === 'AbortError') { status.textContent = '공유를 취소했습니다. 카드는 아래 미리보기에서 저장할 수 있습니다.'; return; }
        // 공유가 실패하면 아래 다운로드로 넘어간다.
      }
    }
    downloadBlob(blob);
    status.textContent = '이미지를 저장했습니다. (기준일·출처가 함께 저장됩니다)';
  } catch (err) {
    status.textContent = `카드 저장에 실패했습니다: "${err?.message || err}". 브라우저에서 다시 시도해 주세요.`;
  }
}

/* ------------------------------------------------------------------ 기타 */

function setupStickyCta() {
  const submit = $('#submitBtn');
  if (!submit || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(([entry]) => {
    const mobile = window.matchMedia('(max-width: 900px)').matches;
    const show = mobile && !entry.isIntersecting && $('#result').hidden && entry.boundingClientRect.top < 0;
    $('#stickyCta').hidden = !show;
    document.body.classList.toggle('has-sticky-cta', show);
  }, { threshold: 0.1 });
  io.observe(submit);
}

function countRun() {
  try {
    const key = 'hb.calc.count';
    const n = Number(sessionStorage.getItem(key) || 0) + 1;
    sessionStorage.setItem(key, String(n));
    window.__hb = { calcRuns: n, at: new Date().toISOString() };
  } catch { /* 프라이빗 모드 무시 */ }
}
