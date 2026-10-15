# 소개 영상 촬영 (실제 앱 화면 녹화)

소개 영상 콘티의 S5~S11 장면을 **실제 앱**에서 자동으로 조작하며 녹화한다.
Firebase 에뮬레이터에 가상 기관 하나를 시드하고, Playwright 가 장면마다 로그인 → 조작 → 녹화를 반복한다.
운영 데이터는 쓰지 않는다 (demo- 프로젝트라 운영 백엔드에 닿지 않는다).

## 실행

```bash
npm run video:record                 # 전 장면 (약 3분)
npm run video:record -- -g S9        # 한 장면만
VIDEO_CURSOR=0 npm run video:record  # 가짜 커서·터치 표시 없이 (편집에서 직접 그릴 때)
VIDEO_FRAME_SCALE=2 npm run video:record  # 데스크톱 프레임을 3840×2160 으로 (줌인용)
```

사전 요구사항은 에뮬레이터 E2E 와 같다 (JDK, firebase-tools, Playwright Chromium — `.claude/skills/run-app` 참고).

**언제 찍어도 된다 — 장면 시계.** 화면 속 '지금'은 평일 09~17시에 찍으면 실제 시각이고, 그 밖(밤·주말·공휴일)이면
실제 시각 이전의 가장 최근 평일 오전 10:20 이다. 시드와 브라우저(날짜만 옮기고 시간은 흐르게)가 같은 시계를 쓰므로
'지금' 버튼·오늘 등원 기록·작성 시각이 자연스럽게 맞는다. 직접 정하려면 `VIDEO_NOW=2026-10-08T10:20` (실제보다 과거만).

## 산출물 — `e2e/video/output/` (커밋하지 않음)

| 경로 | 내용 | 용도 |
|---|---|---|
| `<장면>/frames/frame_00001.jpg …` | 30fps 고정 이미지 시퀀스 (JPEG q95). 데스크톱 1920×1080, 모바일 1170×2532 | 편집 툴에서 **이미지 시퀀스**로 불러오는 본 소스 |
| `<장면>/stills/*.png` | 핵심 상태 정지 화면. 데스크톱 3840×2160, 모바일 1170×2532. 커서 없음 | 줌·팬·하이라이트 합성용 |
| `<장면>/markers.json` | 동작 시점(초)과 그 요소의 화면 위치 — `rec.mark('saved', 요소)` | 편집 프로젝트(`D:\apps\모션이팩트모음`의 `src/videos/weekly-activity/`)가 구간·줌·효과음을 맞춘다 |
| `playwright/<테스트>/video.webm` | Playwright 기본 녹화 (저화질, 로그인 포함) | 흐름 확인용 미리보기 |
| `결제승인_YYYY-MM.xlsx` | S8 에서 올리는 가상 결제승인 엑셀 | 장면 소품 |

## 장면

| 장면 | 화면 | 하는 일 |
|---|---|---|
| S5 | 관리자 `/admin/activity-plans` | 비워 둔 날(햇살반 'X')을 열어 오후 프로그램을 입력 → 'O' |
| S6 | 활동지원사 모바일 `/employee/today` | 김민준 일지 작성('지금' → 내용 → 등록) → 내 기록 월 요약 |
| S7 | 관리자 `/admin/dashboard` | 방금 쓴 일지가 검토 대기 맨 위에 뜬다 |
| S8 | 관리자 `/admin/vouchers` | 결제승인 엑셀 업로드 → 요약 카드 |
| S9 | 관리자 `/admin/monthly-activity-report` (전월) | 20명 중 이서연만 '검수 필요' → 시간다름 칩 → 6시간 vs 6시간 30분 |
| S10 | 관리자 `/admin/analytics` 활동 분석 (전월) | 당사자별 누적 현황 — 강서윤만 기준 미달 ✗ |
| S11 | 활동 기록지 → 출력 화면 (전월) | 출력 점검 통과 → A4 미리보기 → 직인 껐다 켜기 |

장면은 앞 장면 결과를 이어받는다(S6 일지 → S7). 단독으로 돌려도 동작한다 — 실행마다 시드를 새로 넣는다.

완성 영상은 모션 영상 모음 프로젝트 `D:\apps\모션이팩트모음` 에서 만든다 — 녹화 후 그 폴더에서 `npm run build:weekly-activity`
(녹화 가져오기 + 음악 + 렌더, 자세한 내용은 그 폴더의 `README.md`). 마커 이름을 바꾸면 그 프로젝트의
`src/videos/weekly-activity/scenes/ScreenScenes.tsx` 도 함께 고친다.

## 데이터 — `constants.ts` · `dataset.ts` · `seed.ts`

- 기관 '예시 주간활동센터', 반 2개(햇살·새싹), 이용자 20명(가명), 직원 4명 + 관리자. 직인은 '예시 견본 직인'.
- **전월**(다 끝난 달): 평일마다 시간대별 계획·완료 기록, 결제 1건씩. 결석 6일(강서윤 5, 오수아 1),
  소급결제 1건, 이서연 하루만 30분 더 결제.
- **당월**: 한 달 치 계획(오늘 이후 첫 평일의 햇살반 오후만 비움), 오늘 이전 평일 일지, 오늘 등원 18명·결석 1명·검토 대기 3건.
- 날짜는 녹화하는 날 기준으로 계산한다. 공휴일은 `constants.ts` 의 `HOLIDAYS` 에 있는 것만 반영된다 (현재 2026년).

시드만 따로 돌리거나 엑셀만 다시 만들 때:

```bash
npx firebase emulators:exec --only auth,firestore --project demo-intro-video "npx tsx e2e/video/seed-cli.ts seed"
npx tsx e2e/video/seed-cli.ts excel
```

로그인 계정(에뮬레이터 전용)은 `constants.ts` 의 `VIDEO_USERS` 에 있다.
