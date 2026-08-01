# ADR-0007: 슈퍼관리자 대시보드 통계의 전체 기간 풀스캔 (의도적 부채)

- **상태**: 부채 (현 구현 유지, 임계치 도달 시 이행)
- **날짜**: 2026-08-01

## 맥락

`computeDashboardStats` 스케줄러는 슈퍼관리자 대시보드용 통계를 배치 계산해
`system/dashboardStats`·`dashboardTimeSeries`·`dashboardOrgRankings` 에 캐싱한다.

읽기 비용 이력:

1. **2026-06** — 매시간 실행 + 전 컬렉션 풀스캔이 Firestore 읽기 폭증의 주된 원인으로 확인되어
   **6시간 주기로 완화**했다(주기를 다시 줄이지 말 것).
2. **2026-07-30** (`bb3bed4 fix(dashboard): aggregate complete activity history`) — 활동기록 조회의
   30일 창을 걷어내고 **전체 기간**을 읽도록 바꿨다. 전체 기간 활동시간 합계와 기관 랭킹·기관별
   평균 활동시간이 30일 창에서는 틀린 값이 나왔기 때문이다.

그 결과 실행당 read 수가 **활동기록 총량에 비례**한다:

```
실행당 read ≈ organizations + users + beneficiaries + activityRecords(전체)
하루 4회 실행
```

## 왜 집계 쿼리로 줄일 수 없는가

활동시간은 문서에 숫자로 저장돼 있지 않고 `startTime`/`endTime` **문자열에서 계산**한다
([functions/src/caching/dashboard/utils.ts](../../functions/src/caching/dashboard/utils.ts) `computeDuration`).
Firestore `sum()` 집계는 저장된 숫자 필드에만 쓸 수 있으므로, 전체 기간 활동시간을 정확히 내려면
지금 구조에서는 모든 문서를 읽어야 한다. `count()` 로 줄일 수 있는 것은 문서 수뿐이다.

기관 랭킹(`topOrgs`)·기관별 평균 활동시간(`orgAvgDuration`)·`lastRecordDate` 도 전체 기간 기준이므로
30일 창으로 되돌리는 것은 기능 후퇴다.

## 결정

**현 구현을 유지한다.** 근거:

- 요금 자체는 이 규모에서 작다(월 몇 달러 수준). 주기는 6시간을 유지한다.
- 되돌리면 대시보드 수치가 틀리고, 근본 수정은 스키마 변경 + 백필이라 이번 배포와 분리해야 한다.

대신 **실질 위험은 요금이 아니라 실행 한계**임을 명시한다. 활동기록이 쌓이면
`memory: 512MiB` / `timeoutSeconds: 300` 에 먼저 부딪히고, 스케줄러가 조용히 실패해
**대시보드 캐시만 낡아간다**(화면은 옛 값을 그대로 보여주므로 눈에 잘 안 띈다).

## 이행 조건 (아래 중 하나라도 걸리면 착수)

- 스케줄러 실행 시간이 **150초**를 넘거나, 메모리 사용이 512MiB의 80%에 접근
- 활동기록 총량이 **1.2만 건**을 넘어 이 스케줄러만으로 무료 읽기 한도(5만/일)에 닿음
- Cloud Run 로그에 이 함수의 OOM·타임아웃이 관측됨

## 이행 경로 (비용 순)

| 안 | 내용 | 대가 |
|---|---|---|
| **A. 전체 기간 집계 분리** | 전체 기간 집계는 하루 1회만 계산하고, 나머지 실행은 캐시된 전체 기간 값을 재사용. 30일 시계열·시간대 분포는 6시간 유지 | 읽기 1/4. 전체 지표가 최대 24시간 단위로 갱신됨 |
| **B. `durationMinutes` 비정규화** | 활동기록 저장 시 계산된 분(minutes)을 필드로 저장 + 기존 문서 백필 → 전체 기간 합계를 `sum()` 집계로 대체(풀스캔 제거) | 스키마 변경·백필 마이그레이션·쓰기 경로 동기화 |
| **C. 카운터 문서** | 쓰기 트리거로 전체/기관별 러닝 카운터 유지 | 트리거 비용·정합성 보정(수정·삭제 반영) 필요 |

B가 근본이며 A와 병행 가능하다. C는 [ADR-0005 델타 캐시](0005-monthly-delta-cache-phased.md)와 성격이 같아
그 설계를 따를 수 있다.

## 관찰 방법

- `system/dashboardStats.computeDurationMs` — 매 실행의 소요 시간이 이 문서에 기록된다. 이 값이
  이행 조건의 1차 지표다.
- Cloud Run 지표에서 `computedashboardstats` 의 메모리·실행 시간 추이.
- 스케줄러 파일([functions/src/scheduler/computeDashboardStatsScheduler.ts](../../functions/src/scheduler/computeDashboardStatsScheduler.ts))
  주석에 같은 내용을 요약해 두었다.
