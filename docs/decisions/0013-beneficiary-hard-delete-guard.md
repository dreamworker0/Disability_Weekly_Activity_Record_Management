# ADR-0013: 이용자 하드 삭제 차단 — 캐스케이드 대신 종결 처리로 유도

- **상태**: Accepted (기존 고아 데이터 정리는 남은 작업)
- **날짜**: 2026-08-15

## 맥락

이용자를 전부 삭제한 기관의 대시보드에 **삭제된 이용자 이름이 계속 떴다.** '이용자 관리'는
`전체: 0명` 인데 '검토 대기 기록'에는 같은 사람의 기록 6건이 남아 승인 대기 상태였다.

원인은 삭제 범위와 화면 조회 방식이 어긋나 있던 것이다.

**1. 삭제가 이용자 문서만 지운다.** `deleteBeneficiary` 는 `beneficiaries/{id}` 와 서브컬렉션
`hourHistories` 만 지운다. `beneficiaryId` 를 들고 있는 다른 컬렉션은 그대로 남는다.

| 컬렉션 | 기관 격리 필드 | 삭제 시 처리 |
|---|---|---|
| `activityRecords` | `orgId` | 남음 |
| `activityPlans` | `orgId` | 남음 |
| `beneficiaryMonthlyActivities` | `orgId` | 남음 |
| `classMatchings` | `organizationId` | 남음 |

`functions/src/` 에 `onDocumentDeleted` 트리거가 하나도 없어 서버가 뒤늦게 정리하는 경로도 없다.

**2. 화면이 이를 알아챌 수 없다.** `getPendingReviewRecords` 는 `activityRecords` 를
`orgId` + `status == 'pending_review'` 로만 조회하고 이용자 명단과 **조인하지 않는다.**
그리고 문서에 **비정규화되어 저장된** `beneficiaryName` 을 그대로 그린다. 비정규화는 이 레포의
의도된 규약이지만(조인 회피), 그 규약의 나머지 절반인 "갱신 시 동기화"에 **삭제 케이스가 빠져
있었다.** 그래서 이미 없는 사람 이름이 목록에 남고, 승인 대상이 없어 배지가 영원히 안 사라진다.

## 결정

### 1. 캐스케이드 삭제를 하지 않는다

활동기록은 서비스 제공 증빙이라 보존 의무 대상일 수 있다. 이용자 문서 하나를 지웠다고 트리거가
복지 기록을 조용히 연쇄 삭제하는 건 되돌릴 수 없는 사고가 된다. 참조 무결성을 삭제로 맞추는
방향은 이 도메인에서 위험 대비 이득이 없다.

### 2. 참조가 남아 있으면 하드 삭제를 막고, 종결 처리로 유도한다

이용자의 정상 생명주기는 ADR-0012에서 이미 **종결 처리**(예정 종결일 + `terminationGuard`)로
갖췄다. 하드 삭제는 "잘못 등록해서 기록이 0건인 경우"에만 열어 두면 충분하다.

검사는 화면이 아니라 **저장 계층**(`beneficiaryDeletionGuard`)에 둔다 — ADR-0012 §3과 같은
이유로, 화면마다 흩뿌리면 일괄 처리 같은 우회로가 반드시 남는다. `deleteBeneficiary` 가 스스로
가드를 호출하므로 호출 측이 빠뜨릴 수 없다.

건수는 `getCountFromServer` 로 센다. 문서를 받아오면 기록 수만큼 읽기 과금이 되지만 집계는
인덱스 1,000건당 1회로 끝난다 — ADR-0007(전체 기간 풀스캔 부채)과 같은 읽기 예산을 쓰므로
값싼 쪽을 고른다.

### 3. 확인하지 못하면 막는다 (fail-closed)

`terminationGuard` 는 **fail-open** 이다 — 오프라인에서 명단을 못 읽는다고 저장을 막으면
현장에서 기록을 못 남기게 되므로, 근거가 있을 때만 차단한다.

이 가드는 **반대로 fail-closed** 다. 비용이 비대칭이기 때문이다.

| | 잘못 허용 | 잘못 차단 |
|---|---|---|
| 삭제 | 영구적인 고아 데이터 (되돌릴 수 없음) | 잠시 후 재시도하면 됨 |
| 저장(terminationGuard) | 종결자 자료 1건 (수정 가능) | 현장에서 기록 유실 |

일부 컬렉션만 확인에 성공해도 "참조 없음"으로 판정하지 않는다 — 그러면 fail-closed 의 의미가
사라진다.

## 결과

- 기록이 있는 이용자는 삭제되지 않고, 무엇이 몇 건 걸렸는지와 종결 처리 대안이 토스트에 뜬다.
- 기록이 0건인 오등록 이용자는 종전대로 삭제된다.
- `deleteBeneficiary(orgId, id, name)` 로 시그니처가 바뀌었다 — 기관 격리 필드로 참조를 세야
  하고, 규약상 CRUD 헬퍼의 첫 인자는 `orgId` 다(coding-conventions.md §3.3).

### 4. 참조 목록은 한 곳에만 둔다

가드·진단·정리 세 곳이 같은 컬렉션 목록을 봐야 한다. 갈라지면 가드는 막았는데 정리 스크립트는
못 찾는(혹은 그 반대) 상황이 생긴다. `src/lib/firestore/beneficiaryReferences.ts` 에
`BENEFICIARY_REFERENCES` 하나로 두고, 프런트(웹 SDK)와 Node 스크립트(firebase-admin) 양쪽에서
읽을 수 있도록 **아무것도 import 하지 않는 순수 데이터 모듈**로 만든다.

`beneficiaryId` 를 저장하는 컬렉션을 새로 만들면 여기에 한 줄 추가해야 한다. 빠뜨리면 그
컬렉션은 삭제를 막지 못하고 조용히 고아가 된다.

### 5. 막는 것과 발견하는 것을 분리한다

가드는 **클라이언트 쪽**이다. `firestore.rules` 는 다른 컬렉션을 질의할 수 없어서 "참조가
없어야 삭제 가능" 을 규칙으로 강제하지 못한다. 그래서 다음 경로는 가드를 그냥 통과한다.

- Firebase 콘솔에서 문서 직접 삭제
- admin SDK 운영 스크립트
- 가드가 생기기 전에 이미 삭제된 이용자(과거 잔재)
- `BENEFICIARY_REFERENCES` 에 등록을 빠뜨린 새 컬렉션

막을 수 없는 경로가 남는다면 **발견이라도 해야 한다.** `auditOrphanReferences` 스케줄러가
매주 일요일 05:00 KST 에 고아를 세어 Discord 로 알린다. **지우지 않는다** — 무엇을 지울지는
사람이 정하고, 정리는 아래 스크립트로 한다.

알림에는 **건수와 기관명만** 싣는다. Discord 웹훅은 국외 제3자 경로라 이용자 이름도 문서 ID 도
내보내지 않는다. 누구인지는 진단 스크립트로 국내에서 확인한다.

주기를 주 1회로 잡은 이유는 읽기 비용이다. 어떤 id 가 죽었는지 알아야 하므로 집계로 대체할 수
없고 참조 컬렉션을 통째로 훑어야 한다(`select()` 로 두 필드만 받아 메모리·대역폭만 줄였다).
ADR-0007 의 6시간 주기 풀스캔과 같은 예산을 쓰므로 더 짧게 만들지 말 것.

## 기존 고아 데이터 정리

이미 생긴 고아는 이 가드로 사라지지 않는다. 운영 스크립트 두 개를 순서대로 쓴다.

**1단계 — 진단 (READ-ONLY):** 무엇이 얼마나 남았는지만 센다.

```
GOOGLE_APPLICATION_CREDENTIALS=<sa.json> FIREBASE_PROJECT_ID=disability-record-app \
  npx tsx scripts/diagnose-orphan-beneficiary-refs.ts [--org=<orgId>]
```

**2단계 — 정리 (백업 후 삭제):** `--execute` 없이는 미리보기만 한다.

```
npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId>            # 미리보기
npx tsx scripts/cleanup-orphan-beneficiary-refs.ts --org=<orgId> --execute  # 백업 후 삭제
```

**3단계 — 복원 (잘못 지웠을 때):** 2단계가 남긴 백업 JSON 을 되돌린다.

```
npx tsx scripts/restore-orphan-backup.ts --file=<백업.json>            # 미리보기
npx tsx scripts/restore-orphan-backup.ts --file=<백업.json> --execute  # 실제 복원
```

백업 JSON 을 손으로 `set()` 하면 안 된다. Firestore Timestamp 는 JSON 에서
`{_seconds,_nanoseconds}` 라는 **평범한 객체**로 직렬화되므로, 그대로 쓰면 `createdAt`·
`updatedAt` 이 Timestamp 가 아닌 맵으로 복원되어 `orderBy` 와 `toDate()` 가 깨진다. 복원
스크립트가 배열·중첩 객체 안쪽까지 재귀적으로 되살린다. 기본은 dry-run 이고, 이미 존재하는
문서는 건너뛴다(`--overwrite` 로만 덮어씀). 백업의 `meta.projectId` 가 현재 프로젝트와 다르면
멈춘다 — 운영 백업을 다른 프로젝트에 쏟아붓는 사고를 막는다.

**복원해도 이용자 문서는 돌아오지 않는다.** 백업에는 고아가 된 참조 문서만 들어 있다.
되살리려면 같은 문서 ID 로 이용자를 **먼저 재등록**한 뒤 복원해야 정상 상태가 된다.

정리 스크립트의 안전장치는 네 겹이다.

| 겹 | 내용 | 막는 사고 |
|---|---|---|
| `--org` 필수 | 전체 기관 일괄 삭제 경로 없음 | 실수의 폭발 반경이 전 기관으로 번지는 것 |
| dry-run 기본 | `--execute` 없으면 출력만 | 확인 없이 지우는 것 |
| 백업 먼저 | JSON 쓰기 성공 후에만 삭제 | 되돌릴 수 없게 되는 것 |
| 빈 `beneficiaryId` 제외 | 활동계획 '반 공통' 문서 보호 | 정상 문서를 고아로 오인해 지우는 것 |

**삭제 여부의 판단은 스크립트가 하지 않는다.** 코드가 알 수 없는 것이 남아 있기 때문이다.

1. 실제 서비스 제공 기록인가, 테스트 데이터인가
2. 실제 기록이라면 보존 의무 대상인가
3. 이용자를 재등록해 되살릴 것인가, 기록을 정리할 것인가

`voucherPayments` 는 대상이 아니다 — 엑셀 업로드 원본이라 `beneficiaryId` 가 없고 대상자명
문자열만 있어, 이름으로 판정하면 동명이인·오탈자를 삭제된 이용자로 오인한다
(ADR-0003의 평행 경로 부채와 같은 뿌리).
