---
name: add-retention-job
description: 개인정보 보존기간이 지난 데이터를 파기하는 경로(Firestore TTL 정책 · 정리 스케줄러 · Storage 수명주기)를 설계·추가할 때의 가이드. 무엇을 언제 지울지, TTL 과 스케줄러 중 무엇을 쓸지, 그리고 파기 누락이 왜 조용히 일어나는지를 다룬다.
---

# 개인정보 파기 경로 추가

이 앱은 장애 당사자의 **민감정보**(장애유형·활동 내용·특이사항)를 다룬다. 개인정보보호법
제21조는 보존기간이 지난 개인정보를 **지체 없이 파기**할 것을 요구한다. 즉 파기 누락은
버그가 아니라 **위법**이다.

그런데 파기 경로의 고장 방식은 대부분 **조용하다** — 안 지워져도 화면은 정상이고,
누구도 "왜 아직 있지?" 를 묻지 않는다. 그래서 이 스킬은 "어떻게 지우나" 보다
**"안 지워지고 있다는 걸 어떻게 아나"** 에 무게를 둔다.

---

## 1. 세 가지 파기 수단 — 무엇을 쓸지 먼저 고른다

| 수단 | 언제 | 이 저장소의 예 |
|---|---|---|
| **Firestore TTL 정책** | 문서마다 파기 시각이 정해지고, 그 시각이 지나면 **무조건** 지워도 될 때 | `accessLogs.expireAt`(2년/3년), `_rateLimits.expiresAt`(⚠️ 이것만 `s` 가 붙는다 — rateLimit.ts) |
| **정리 스케줄러** | 지우기 **전에 판단·부수 작업**이 필요할 때 (관련 문서 정리, 알림, 조건부 제외) | `autoPurgeOrgs`(soft delete 30일), `cleanupCertificateImages`(승인 후 30일) |
| **Storage 수명주기 규칙** | 파일이 대상이고 경로 단위로 일괄 적용할 때 | `storage-lifecycle.json` (OPERATIONS.md §5 참고) |

### TTL 을 우선 고려한다

**파기 누락은 그 자체가 위법인데, 스케줄러는 조용히 죽을 수 있다.** 실행 실패·배포 누락·
스케줄 변경 어느 것도 화면에 드러나지 않는다. TTL 정책은 데이터베이스가 보장하므로
그런 실패 모드가 없다.

ADR-0006 이 접속기록에 TTL 을 택한 이유가 이것이다. 문서마다 `expireAt` 을 다르게 잡으면
(2년 트랙 / 권한변경 3년 트랙) **정책 하나로 두 트랙을** 처리할 수 있다.

> ⚠️ **TTL 정책은 코드가 아니라 콘솔 설정이다.** 저장소에 없으므로 재현되지 않고,
> 실수로 꺼도 아무 테스트가 실패하지 않는다. **실제로 한 달간 꺼져 있던 적이 있다**(2026-09-02 발견).
> 아래 §4 의 관측 항목을 반드시 함께 만든다.

---

## 2. TTL 로 갈 때 — `expireAt` 설계

```ts
// functions/src/utils/auditLog.ts 패턴
export function expireAtFrom(now: Date, retentionDays: number): Timestamp {
    return Timestamp.fromMillis(now.getTime() + retentionDays * 86_400_000);
}
```

- **필드명을 고정한다**(`expireAt`). 컬렉션마다 다르면 정책을 컬렉션 수만큼 만들어야 한다.
- **쓰기 시점에 계산해 박는다.** 읽을 때 계산하면 정책이 볼 값이 없다.
- 보존기간이 트랙별로 다르면 **값으로 표현**한다(정책이 아니라). `retentionDaysFor(changedFields)`
  가 그 예다 — 권한 변경은 3년(고시 제5조), 나머지는 2년.
- 클라이언트가 쓰는 문서라면 **rules 로 범위를 못 박는다.** 열어 두면 사용자가 짧게 잡아
  자기 흔적을 조기 파기시킬 수 있다:

```
&& d.expireAt > request.time + duration.value(723, 'd')
&& d.expireAt < request.time + duration.value(737, 'd')
```

정책 설정은 GCP 콘솔 → Firestore → **TTL** 에서 컬렉션과 필드를 지정한다.
설정했으면 **OPERATIONS.md 에 어느 컬렉션에 무슨 필드로 걸었는지 적는다** — 그게 유일한 기록이다.

---

## 3. 스케줄러로 갈 때

`.agent/skills/add-cloud-function/SKILL.md` 의 스케줄러 절차를 따르되, 파기 작업 고유의 것 넷:

### 3-1. 유지보수 러너에 합류시킨다

새 `onSchedule` 함수를 늘리지 않는다. `nightlyMaintenance`(매일)·`weeklyMaintenance`(주간)가
여러 작업을 한 인스턴스에서 순서대로 돈다 — Cloud Run 인스턴스 수와 콜드스타트를 줄인다.
`functions/src/scheduler/maintenanceRunner.ts` 참고.

### 3-2. 개별 실패가 나머지를 막지 않게 한다

```ts
for (const doc of targets) {
    try { await purgeOne(doc); }
    catch (err) {
        // 하나가 실패해도 나머지는 계속한다 — 방치되면 파기 의무 위반이 누적된다.
        log("ERROR", "myPurgeJob", `Failed to purge (${doc.id}): ${(err as Error).message}`);
    }
}
```

`autoPurgeOrgs` 가 이 형태다. **다만 삼키기만 하면 안 된다** — 실패 건수를 로그로 남기고
§4 의 관측으로 잇는다.

### 3-3. 무엇을 지울지 애매하면 지우지 않는다

`auditOrphanReferences` 는 고아 문서를 **보고만 하고 삭제하지 않는다**. 활동기록은 서비스
제공 증빙이라 보존 의무 대상일 수 있기 때문이다. **파기 의무와 보존 의무가 충돌할 수 있다** —
자동 삭제를 넣기 전에 그 데이터에 보존 의무가 없는지 확인한다.

### 3-4. 삭제 대상 쿼리에 색인을 붙인다

`where('deletedAt', '<=', cutoff)` + `orderBy` 같은 쿼리는 복합 색인이 필요하다.
색인이 없으면 **스케줄러만 조용히 실패한다**(화면에는 아무 영향이 없다).
이 저장소에서 실제로 겪은 실패 유형이라 `functions/src/__tests__/schedulerIndexCoverage.test.ts`
가 스케줄러 쿼리와 `firestore.indexes.json` 을 대조한다 — **새 파기 잡도 여기에 추가한다.**

---

## 4. 관측 — "안 지워지고 있다" 를 어떻게 아는가

이 절을 건너뛰면 위 전부가 무의미하다.

- **잔존 건수를 세는 경로를 둔다.** "보존기간이 지났는데 아직 있는 문서 수" 가 0이 아니면
  파기 경로가 죽은 것이다. 슈퍼관리자 점검 화면이나 주간 유지보수 로그에 낸다.
- **TTL 정책은 콘솔에서 주기적으로 눈으로 확인한다.** 코드가 아니라 설정이라 게이트가 없다.
  ⚠️ **색인 목록만 보고 "TTL 이 걸려 있다" 고 판단하지 말 것** — TTL 정책과 색인은 별개다.
  실제로 그렇게 오판해 한 달간 꺼진 것을 놓쳤다.
- **스케줄러는 "성공 0건" 과 "실행 안 됨" 을 구분해 로그에 남긴다.** 둘 다 조용하지만 의미가
  전혀 다르다. Cloud Scheduler 콘솔의 마지막 실행 시각도 함께 본다.

---

## 5. 체크리스트

- [ ] TTL 로 되는가? (판단·부수 작업이 없으면 TTL — 스케줄러는 조용히 죽는다)
- [ ] `expireAt` 을 **쓰기 시점**에 박았는가? 클라이언트 쓰기라면 rules 로 범위를 못 박았는가?
- [ ] 스케줄러라면 `nightly/weeklyMaintenance` 에 합류했는가? (새 함수를 늘리지 않는다)
- [ ] 삭제 대상 쿼리의 복합 색인을 `firestore.indexes.json` 에 넣고 `schedulerIndexCoverage.test.ts` 에 추가했는가?
- [ ] 개별 실패가 나머지를 막지 않고, 그 실패가 로그에 남는가?
- [ ] **보존 의무와 충돌하지 않는가?** 애매하면 삭제 대신 보고한다
- [ ] **잔존 건수 관측 경로**를 만들었는가? (§4 — 이게 없으면 파기 누락이 영원히 안 보인다)
- [ ] TTL 정책을 걸었다면 OPERATIONS.md 에 컬렉션·필드를 기록했는가?

## 검증

```bash
cd functions && npm run build && npx jest --testPathIgnorePatterns=emulator scheduler
npm run test:rules:ci   # expireAt 범위 가드를 rules 에 넣었다면
```

배포 후 **실제로 지워지는지**를 한 번은 눈으로 확인한다. 보존기간이 길어 즉시 확인이
어려우면 임시 문서에 짧은 `expireAt` 을 넣어 정책이 도는지부터 본다 —
"설정했으니 되겠지" 로 넘어간 것이 한 달 공백의 원인이었다.

## 관련

- [ADR-0006](../../../docs/decisions/0006-personal-data-audit-logging.md) — 접속기록 보존·파기
- [ADR-0014](../../../docs/decisions/0014-backup-retention-90-days.md) — 백업 보존기간
- [add-cloud-function](../add-cloud-function/SKILL.md) · [modify-firestore-schema](../modify-firestore-schema/SKILL.md) §3-1(색인)
- `OPERATIONS.md` §5 — Storage 수명주기 정책
