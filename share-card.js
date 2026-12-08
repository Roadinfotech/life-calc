/**
 * share-card.js — 결과 카드 PNG (Canvas 2D, 의존성 0)
 * 1080×1350. 흰 바탕 + 얇은 선 + 숫자 위계.
 * 공유된 뒤에도 기준일과 출처가 따라가도록 하단에 고정 표기한다.
 */
const W = 1080;
const H = 1350;

const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';

const INK = '#111827';
const LABEL = '#6B7280';
const MUTED = '#667085';
const LINE = '#E5E8EB';
const WARN = '#B54708';

export async function makeCard(data) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  draw(canvas.getContext('2d'), data);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG 생성 실패'))), 'image/png');
  });
}

export function drawCardTo(canvas, data) {
  canvas.width = W;
  canvas.height = H;
  draw(canvas.getContext('2d'), data);
}

function wonText(n) {
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

function rule(ctx, y) {
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(80, y + 0.5);
  ctx.lineTo(W - 80, y + 0.5);
  ctx.stroke();
}

function draw(ctx, data) {
  const { a, rates, region, metric, kicker, dailyWon, multiple, cutText, state3, checkedAt, url } = data;
  const noGas = state3 === 'N4';

  // 배경: 흰 바탕
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // 상단: 서비스명 · 기준일
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = INK;
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText('우리집 난방비 계산기', 80, 96);

  ctx.fillStyle = MUTED;
  ctx.font = `400 14px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`요금 기준일 ${checkedAt}`, W - 80, 96);
  ctx.textAlign = 'left';

  if (state3 === 'N3') {
    ctx.fillStyle = WARN;
    ctx.font = `500 13px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('이미 3단계 구간', W - 80, 122);
    ctx.textAlign = 'left';
  }

  rule(ctx, 142);

  // 결론
  ctx.fillStyle = LABEL;
  ctx.font = `400 16px ${FONT}`;
  ctx.fillText(kicker || '하루 손익분기', 80, 250);

  ctx.fillStyle = INK;
  const metricSize = metric && metric.length > 7 ? 64 : 78;
  ctx.font = `700 ${metricSize}px ${FONT}`;
  ctx.fillText(metric || '—', 78, 380);

  const headline = noGas
    ? '까지는 3단계 진입 전입니다'
    : state3 === 'N2'
      ? '이면 400kWh — 3단계 벽이 먼저입니다'
      : '까지가 보일러보다 쌉니다';
  ctx.fillStyle = INK;
  ctx.font = `500 26px ${FONT}`;
  ctx.fillText(headline, 80, 444);

  ctx.fillStyle = LABEL;
  ctx.font = `400 19px ${FONT}`;
  ctx.fillText(
    noGas
      ? '가스 사용량을 넣으면 하루 손익분기 시간이 나옵니다'
      : '보일러를 끄고 방 하나만 데울 때',
    80, 492,
  );

  rule(ctx, 540);

  // 3~4행 요약
  const rows = [];
  if (dailyWon) rows.push(['보일러를 끄면 하루 절약', wonText(dailyWon)]);
  if (multiple) rows.push(['같은 열량이면 보일러의', `${multiple.toFixed(1)}배`]);
  if (cutText) rows.push(['3단계(400kWh) 진입까지', cutText]);
  if (a.gas && a.assist) rows.push([`보일러 켜 둔 채 히터 ${a.assist.hours}시간`, `월 ${a.assist.delta > 0 ? '+' : ''}${wonText(a.assist.delta)}`]);
  if (!cutText || !a.gas) rows.push(['지금 1kWh당 실제 부담', `${Math.round(a.unitRate)}원`]);

  const rowTop = 540;
  const rowH = Math.min(190, Math.floor((1150 - rowTop) / rows.length));
  rows.forEach((row, i) => {
    const top = rowTop + rowH * i;
    const mid = top + rowH / 2;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = LABEL;
    ctx.font = `400 16px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(row[0], 80, mid + 6);
    ctx.fillStyle = INK;
    ctx.font = `700 22px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(row[1], W - 80, mid + 8);
    ctx.textAlign = 'left';
    rule(ctx, top + rowH);
  });

  // 하단: 출처 · 기준일 · 주소
  rule(ctx, 1150);

  ctx.fillStyle = LABEL;
  ctx.font = `400 13px ${FONT}`;
  const srcLine = `한전 ${rates.electricity.plan} ${rates.electricity.tiers_source.effective_from} · ${region.name} 도시가스 ${region.heating_rate.source?.effective_from || ''}`;
  ctx.fillText(srcLine, 80, 1196);

  ctx.fillStyle = MUTED;
  ctx.font = `400 13px ${FONT}`;
  ctx.fillText(`요금 기준일 ${checkedAt} · 공개 요금표 기반 추정, 실제 청구액은 고지서 기준`, 80, 1228);

  ctx.fillStyle = MUTED;
  ctx.font = `400 13px ${FONT}`;
  ctx.fillText(url || 'heating-breakeven.pages.dev', 80, 1260);
}
