# 우리집 난방비 계산기 (heating-breakeven)

"보일러 틀까, 히터 틀까?" — 지난 전기·가스 고지서 숫자 4개로 **하루 손익분기 시간**과
**누진 3단계 진입 컷**을 계산하는 1페이지 정적 웹툴입니다.

- 기획서: [`docs/SPEC.md`](docs/SPEC.md) (v1.1)
- 디자인 개편 요청서: [`docs/DESIGN-REVAMP.md`](docs/DESIGN-REVAMP.md)
- Claude Code 작업 지침: [`CLAUDE.md`](CLAUDE.md)
- 공연모아(gongyeonmoa)와 **코드·데이터·배포를 공유하지 않는 독립 프로젝트**입니다.

## 파일

| 파일 | 역할 |
|---|---|
| `index.html` | 1페이지 마크업 (SEO/OG/JSON-LD 포함) |
| `styles.css` | 순수 CSS (시스템 폰트, 프레임워크 없음) |
| `calc.js` | 순수 계산 엔진 — DOM·fetch 없음. 브라우저와 Node가 같이 씀 |
| `app.js` | 입력 바인딩·상태·URL 파라미터·화면 렌더링 |
| `share-card.js` | 결과 카드 PNG (Canvas 1080×1350) |
| `rates.json` | 요금표 + 출처·적용기간·확인일 (화면 근거 아코디언이 이 파일을 그대로 렌더) |
| `tests/calc.test.js` | `node:test` 51건 |
| `og.png` | 공유 미리보기 이미지 1200×630 |
| `docs/` | 기획서·디자인 개편 요청서 |

## 실행

```bash
# 테스트 (빌드 없음)
node tests/calc.test.js

# 로컬 확인 — rates.json을 fetch하므로 file://이 아니라 정적 서버로 연다
python3 -m http.server 4173
# http://localhost:4173
```

## 결과 링크

`?u=420&w=2000&r=seoul&g=160&m=12` — 사용량·히터W·지역·가스(㎥)·월.
추가: `gu=mj|won`(가스 단위), `be`(보일러 효율), `he`(히터 효율), `ah`(보조 시간), `cr`(직접 지역 단가).
숫자만 담기며 서버 저장은 없습니다.

## 요금 갱신 절차

1. `rates.json`의 값을 고치고 `meta.checked_at`을 오늘 날짜로 바꾼다.
2. 연료비조정단가는 분기(1·4·7·10월 1일)에 `effective_to`까지 함께 수정한다.
3. `node tests/calc.test.js` — 픽스처·출처 누락 검사가 통과해야 배포한다.
4. 화면 근거 아코디언과 결과 카드의 기준일은 자동으로 따라온다.

> `calc.js`·`rates.json`·`tests/calc.test.js`는 한전·도시가스 1차 고시와 실제 고지서로
> 검증을 마친 영역입니다. UI 작업 중에는 건드리지 않습니다.

## 설계 메모

- **모드 A(보일러를 끌 때)**: 아끼는 돈 = 고지서의 실제 난방 가스비
  (`사용열량 × 단가 × 1.1`). 고지서 MJ는 이미 연소된 연료량이므로 효율을 다시 나누지 않는다.
- **모드 B(같은 열량)**: 이때만 보일러 효율(0.92)·히터 효율(1.00)을 적용해 배수를 낸다.
- 금액은 원 단위 정수, `floor`/`round` 시점은 기획서 §4.1 순서 고정.
  손익분기는 1분 단위 이분 탐색(최대 24시간)이고, 후보마다 청구액 전체를 다시 계산해
  기본료 점프(400kWh)까지 반영한다.
- 요금 상수는 `calc.js`에 없다. 테스트가 `rates.json`의 단가가 코드에 박혀 있는지 검사한다.
- 쿠팡파트너스 슬롯은 `rates.json`의 `partner.enabled: false`로 숨겨져 있다(미승인 상태).
- 결과 하단 히터 3종(400·600·800W) 카드는 `app.js`의 `HEATER_LINKS`로 쿠팡 파트너스 제품 링크가 연결되어 있고,
  카드마다 '쿠팡에서 보기' 버튼과 공정위 고지 문구가 노출된다. 링크를 끄려면 `HEATER_LINKS.enabled`를 `false`로 둔다.

## 배포

정적 호스팅(Cloudflare Pages 등)으로 배포한다. 빌드 명령 없음, 출력 디렉터리는 저장소 루트.
저장소는 비공개로 두고 배포 결과만 공개한다.
