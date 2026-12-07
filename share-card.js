/**
 * share-card.js — 결과 카드 PNG (Canvas 2D, 의존성 0)
 * 1080×1350. 공유된 뒤에도 기준일과 출처가 따라가도록 하단에 고정 표기한다.
 */
const W = 1080;
const H = 1350;

const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';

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

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wonText(n) {
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

function wrap(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(' ');
  let line = '';
  let curY = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      line = word;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, x, curY);
  return curY;
}

function draw(ctx, data) {
  const { a, rates, region, metric, kicker, dailyWon, multiple, cutText, state3, checkedAt, url } = data;

  // 배경
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.86, H * 0.9, 40, W * 0.86, H * 0.9, 620);
  glow.addColorStop(0, 'rgba(245, 158, 11, 0.26)');
  glow.addColorStop(1, 'rgba(11, 18, 32, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.1, -60, 20, W * 0.1, -60, 520);
  glow2.addColorStop(0, 'rgba(194, 65, 12, 0.20)');
  glow2.addColorStop(1, 'rgba(11, 18, 32, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // 브랜드
  ctx.save();
  ctx.fillStyle = '#C2410C';
  ctx.beginPath();
  ctx.arc(88, 92, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.arc(88, 92, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 30px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('우리집 난방비 계산기', 124, 94);

  ctx.fillStyle = '#8C99AD';
  ctx.font = `600 23px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`요금 기준일 ${checkedAt}`, W - 80, 94);
  ctx.textAlign = 'left';

  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 150);
  ctx.lineTo(W - 80, 150);
  ctx.stroke();

  // 메인
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F59E0B';
  ctx.font = `800 26px ${FONT}`;
  ctx.fillText(kicker || '하루 손익분기', 80, 268);

  ctx.fillStyle = '#FFFFFF';
  const metricSize = metric && metric.length > 7 ? 132 : 168;
  ctx.font = `800 ${metricSize}px ${FONT}`;
  ctx.fillText(metric || '—', 74, 420);

  ctx.fillStyle = '#E4E7EC';
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText('까지가 보일러보다 쌉니다', 80, 492);

  ctx.fillStyle = '#8C99AD';
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText('단, 보일러를 끄고 방 하나만 데울 때', 80, 552);

  // 통계 패널
  const px = 80;
  const pw = W - 160;
  const py = 640;
  const ph = 330;
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  roundRect(ctx, px, py, pw, ph, 30);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.11)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const rows = [];
  if (dailyWon) rows.push(['보일러를 끄면 하루', wonText(dailyWon), '절약']);
  if (multiple) rows.push(['같은 열량이면 보일러의', `${multiple.toFixed(1)}배`, '비쌈']);
  if (cutText) rows.push(['3단계(400kWh)까지', cutText, '남음']);
  if (!rows.length) rows.push(['1kWh당 실제 부담', `${Math.round(a.unitRate)}원`, '']);

  const rowH = ph / rows.length;
  rows.forEach((row, i) => {
    const cy = py + rowH * i + rowH / 2;
    if (i > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(px + 40, py + rowH * i);
      ctx.lineTo(px + pw - 40, py + rowH * i);
      ctx.stroke();
    }
    ctx.fillStyle = '#C3CCD9';
    ctx.font = `600 31px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(row[0], px + 44, cy - 14);
    if (row[2]) {
      ctx.fillStyle = '#7E8BA0';
      ctx.font = `600 22px ${FONT}`;
      ctx.fillText(row[2], px + 44, cy + 24);
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 48px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(row[1], px + pw - 44, cy);
    ctx.textAlign = 'left';
  });

  // 한 줄 요약 (모드 B)
  if (a.gas) {
    ctx.fillStyle = '#8C99AD';
    ctx.font = `500 25px ${FONT}`;
    ctx.fillText(`보일러 켜 둔 채 히터 하루 ${a.assist.hours}시간 = 월 +${wonText(a.assist.delta).replace('원', '')}원`, 80, 1046);
  } else {
    ctx.fillStyle = '#8C99AD';
    ctx.font = `500 25px ${FONT}`;
    ctx.fillText('가스 사용량을 넣으면 손익분기 시간까지 나옵니다', 80, 1046);
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(80, 1110);
  ctx.lineTo(W - 80, 1110);
  ctx.stroke();

  // 푸터: 기준일·출처
  ctx.fillStyle = '#C3CCD9';
  ctx.font = `600 25px ${FONT}`;
  const srcLine = `한전 ${rates.electricity.plan} ${rates.electricity.tiers_source.effective_from} · ${region.name} 도시가스 ${region.heating_rate.source?.effective_from || ''}`;
  ctx.fillText(srcLine, 80, 1162);

  ctx.fillStyle = '#8C99AD';
  ctx.font = `500 23px ${FONT}`;
  ctx.fillText(`요금 기준일 ${checkedAt} · 공개 요금표 기반 추정, 실제 청구액은 고지서 기준`, 80, 1204);

  ctx.fillStyle = '#F59E0B';
  ctx.font = `700 26px ${FONT}`;
  ctx.fillText(url || 'heating-breakeven.pages.dev', 80, 1262);

  // 상태별 작은 표식
  if (state3 === 'N3') {
    ctx.fillStyle = 'rgba(180,35,24,0.22)';
    roundRect(ctx, W - 330, 182, 250, 52, 26);
    ctx.fill();
    ctx.fillStyle = '#FECACA';
    ctx.font = `700 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('이미 3단계', W - 205, 216);
    ctx.textAlign = 'left';
  }
}
