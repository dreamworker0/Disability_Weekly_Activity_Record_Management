# ADR-0003: voucherPayments 평행 조회 경로·타입 미통합

- **상태**: Accepted (조회 경로 2026-09-05 일원화 · **필드명 통합 2026-10-07** — 레거시 문서는 읽기에서 흡수)
- **날짜**: 기록 2026-06-18, 조회 경로 통합 2026-09-05, 필드명 통합 2026-10-07

## 맥락

`voucherPayments`(바우처 결제) 도메인에 **조회 경로 2종**과 **타입 3종**이 통합되지 않은 채 공존한다.

### 조회 경로 2종
1. **공식 경로** — [src/lib/firestore/voucherPayments.ts](../../src/lib/firestore/voucherPayments.ts) `getVoucherPaymentsByYearMonth`.
   Zod(`VoucherPaymentSchema`) 검증 + 에러 처리. `monthlyOrgData`·월간보고서 훅에서 사용.
2. ~~**직접 쿼리 경로** — [src/hooks/useVoucherUpload.ts](../../src/hooks/useVoucherUpload.ts) 내부에서
   `getDocs(query(collection(db,'voucherPayments'), …))` 후 `as` 캐스트(스키마 미적용). 업로드 화면 통계용.~~
   → **2026-09-05 제거.** 공식 경로(`getVoucherPaymentsByYearMonth`)로 교체했다. `as` 캐스트도 사라졌다(AI_RULES Rule 1).

### 타입 3종
| 타입 | 위치 | 검증 | 용도 |
|------|------|------|------|
| `VoucherPayment` | [src/types/voucherPayment.ts](../../src/types/voucherPayment.ts) | Zod | Firestore 저장 구조(정본) |
| `VoucherRow` | [src/utils/voucherParserUtils.ts](../../src/utils/voucherParserUtils.ts) | 없음 | 엑셀 파서 중간 구조 |
| ~~`SavedVoucher`~~ | [src/hooks/useVoucherUpload.ts](../../src/hooks/useVoucherUpload.ts) | — | **2026-09-05 `VoucherPayment` 의 별칭으로 축소**(별도 형상 소멸) |

필드명도 어긋난다(예: `staffName` ↔ `providerName`, `retroReason` ↔ `retroactiveReason`).
(`serviceType`(서비스유형)과 `businessType`(사업유형)은 이름이 어긋난 게 아니라 **다른 엑셀 열**이다 — 2026-10-07 정본에 둘 다 둔다.)

## 결정

정본은 `VoucherPayment`(Zod)로 두고, 조회는 공식 경로(`voucherPayments.ts`)로 일원화한다.
`VoucherRow`는 파서→정본 변환의 중간 단계로만 두고 필드명을 정본에 맞춰 정규화한다.

## 현재 상태 (왜 안고 가는가)

- 두 경로·세 타입 모두 **동작은 한다.** 직접 쿼리 경로는 수년째 운영 중.
- 정본 외 경로는 **Zod 검증을 거치지 않아** `AI_RULES.md` Rule 1(안전 파싱) 정신에 어긋나고,
  필드명 불일치로 리팩터링 시 사일런트 버그 위험이 있다.
- 통합은 엑셀 파서→저장 파이프라인 전반을 건드려야 해 범위가 커서, 우선순위에서 밀려 부채로 남았다.

## 갱신 (2026-09-05) — 조회 경로 통합 + 새로 알게 된 사실

### 한 것

- `useVoucherUpload.fetchSaved` 의 직접 쿼리를 `getVoucherPaymentsByYearMonth` 로 교체.
  이제 업로드 화면도 Zod `safeParse`(`createDocParser`)를 거친 값을 받는다 — **`as` 캐스트 소멸**.
- `SavedVoucher` 를 `VoucherPayment` 의 **별칭**으로 축소. 타입 3종 → 2종.

### 새로 알게 된 사실 — 이게 이 부채의 핵심이다

**`uploadVoucherPayments` 는 호출부가 하나도 없었다.** 같은 날 제거했다.
즉 이 컬렉션에 쓰는 코드는 `saveVoucherRows` **하나**뿐이고, 그것은 엑셀 파서 산출물
(`VoucherRow`)을 그대로 펼쳐 저장한다. 따라서:

> **저장된 문서의 필드명은 정본(`VoucherPayment`)이 아니라 `VoucherRow` 쪽이다.**
> (`providerName`·`usedHours`·`retroactiveReason`·`businessType`·`targetPersonnel`)

그런데 `VoucherPaymentSchema` 에는 그 이름들이 **없었다**. 모든 필드에 `.catch()` 폴백이
있어 파싱은 성공하지만 값이 조용히 빈 문자열·0 이 된다 — 읽는 쪽에서는 "데이터가 없는 것" 과
구분되지 않는다. `ActivityRecordModal` 의 시간 비교가
`v.totalMinutes || (v.usedHours ?? 0) * 60` 로 **폴백을 갖고 있어서** 드러나지 않았다.

그래서 스키마에 실제 저장 필드명을 **함께** 선언했다. 지금은 어느 형상으로 저장된 문서든
손실 없이 읽는다. [`src/__tests__/types/voucherPaymentSchema.test.ts`](../../src/__tests__/types/voucherPaymentSchema.test.ts)
가 양쪽 형상을 모두 고정한다.

## 갱신 (2026-10-07) — 필드명 통합 (마이그레이션 없이)

2026-09-05 시점에는 "이름을 통일하려면 수년치 문서 마이그레이션이 선행돼야 한다" 고 봤다.
실제로는 **쓰기와 읽기를 나눠** 마이그레이션 없이 통일했다.

- **쓰기** — 파서 산출물(`VoucherRow`)의 필드명을 정본으로 바꿨다
  (`providerName`→`staffName`, `targetPersonnel`→`headcount`, `retroactiveReason`→`retroReason`).
  `saveVoucherRows` 는 여전히 행을 펼쳐 저장하므로 새 업로드는 정본 이름으로 남는다.
  시간은 정본 `totalMinutes`(분, 정수 반올림)로 기록하고, `usedHours`(시간)도 **롤백 안전용으로 병행 저장**한다.
- **읽기** — `VoucherPaymentSchema` 가 `z.preprocess` 로 레거시 이름을 정본 이름으로 옮기고,
  `totalMinutes` 가 없는 문서는 `usedHours×60` 을 반올림해 채운다. 결과 객체에는 정본 이름만 남는다.
  정본·레거시 이름이 함께 있으면 정본이 이긴다.
- **소비처** — 시간 폴백(`totalMinutes || usedHours*60`)을 `ActivityRecordModal`·`voucherCalculations`
  에서 지우고 `totalMinutes` 만 읽게 했다. 폴백은 스키마 한 곳에서만 일어난다.
  업로드 화면도 `staffName`·`totalMinutes` 를 읽는다.
- **정리** — 스키마의 "실제 저장 필드명" 이중 선언 블록, 쓰이지 않던 `VoucherPaymentRowSchema`,
  늘 빈 값이던 `uploadedAt`(실제 저장 필드는 `createdAt`)을 걷어냈다.
- [`voucherPaymentSchema.test.ts`](../../src/__tests__/types/voucherPaymentSchema.test.ts) 가 레거시·정본
  두 형상의 읽기를 고정한다.

### 롤백 시 알아둘 것

이 변경 이후 업로드된 문서는 `providerName` 이 없다. 이전 버전으로 롤백하면 업로드 화면의
제공인력 표시가 그 문서들에 대해 "제공인력 없음" 으로 나온다(이전 버전 `VoucherListTable` 이
`providerName` 을 읽는다). 시간·금액 집계는 `usedHours`·`totalMinutes` 를 둘 다 저장하므로 영향 없다.

## 남은 작업

- 없음. 레거시 별칭(`LEGACY_FIELD_ALIASES`)과 `usedHours` 환산은 **레거시 문서가 남아 있는 한** 지우지 않는다.
  지우려면 그 전에 저장된 문서를 정본 이름으로 옮기는 마이그레이션
  ([data-migration-script](../../.agent/skills/data-migration-script/SKILL.md))이 필요하다 — 급하지 않다.
