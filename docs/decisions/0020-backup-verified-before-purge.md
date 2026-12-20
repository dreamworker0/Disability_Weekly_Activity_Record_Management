# ADR-0020: 백업 성공이 확인된 주에만 영구 삭제한다

- **상태**: Accepted
- **날짜**: 2026-09-12

## 맥락

`weeklyMaintenance`(매주 일요일 03:00 KST)는 세 작업을 순서대로 돌린다.

```
1. backupFirestore        — Firestore 전체 관리형 export
2. autoPurgeOrgs          — 탈퇴·삭제 30일 경과 기관과 소속 users 영구 삭제
3. auditOrphanReferences  — 고아 참조 점검(읽기 전용)
```

순서에는 의미가 있다. 2번이 지우는 것을 되돌릴 수 있는 **유일한 근거**가 1번이다.
그런데 그 안전장치는 두 겹으로 깨져 있었다.

### ① "요청 접수" 를 성공으로 읽고 있었다

```ts
const [response] = await client.exportDocuments({ ... });
log("INFO", "backupFirestore", `Firestore backup started: ${outputUri}`, {
    operation: response.name,
});
```

`exportDocuments` 는 **장기 실행 작업(LRO)** 을 시작하고 즉시 돌아온다. `response` 는
export 결과가 아니라 *작업 핸들*이다. 그래서 이 코드는 export 가 몇 분 뒤 권한·버킷
문제로 실패해도 **성공으로 끝났고**, 로그의 "backup started" 는 접수 확인일 뿐이었다.

실제로 2026-08 에 이 경로가 `PERMISSION_DENIED` 로 몇 주 연속 실패한 전례가 있다
(OPERATIONS.md §4.2). 그때는 요청 단계에서 죽어 예외가 났기에 알림이라도 왔지만,
**요청은 통과하고 쓰기 단계에서 실패**하는 조합(서비스 에이전트에 버킷 쓰기 권한만
없는 경우가 정확히 그렇다)에서는 아무 신호도 나지 않는다.

### ② 실패해도 파기가 그대로 진행됐다

`runMaintenanceTasks` 는 작업마다 try/catch 로 **실패를 격리**한다. 이건 합치기의 핵심
성질이라 옳다 — 다만 백업 → 파기 조합에서는 "앞이 실패해도 뒤가 돈다"가 바로 사고다.
`OPERATIONS.md` §4.2 는 이 동작을 현재 동작으로 **명문화**까지 해 두었다:

> 백업이 실패한 주에도 영구 삭제는 진행된다.

두 결함이 겹치면 결론은 하나다. **되돌릴 근거가 있는지 확인하지 않은 채 개인정보를
영구 삭제하는 경로가 매주 열려 있었다.**

## 결정

### 1. 완료까지 확인한다

`runBackupFirestore` 는 LRO 를 `checkExportDocumentsProgress` 로 확인하고 상태를
다섯 가지로 구분한다.

| 상태 | 뜻 | 파기 |
|---|---|:--:|
| `requested` | export 요청 접수됨 (영속 상태에만 기록) | — |
| `running` | 진행 중인 export 가 있어 이번 실행은 새로 걸지 않았다 | ⛔ 보류 |
| `succeeded` | **완료 확인됨** | ✅ 진행 |
| `failed` | 요청 실패 또는 LRO 오류 종료 → 던진다 | ⛔ 보류 |
| `unknown` | 마감 안에 완료를 확인하지 못함 | ⛔ 보류 |

### 2. 선행 조건을 순서가 아니라 배선으로 건다

`MaintenanceTask` 에 `requires`(선행 작업 이름)와 `confirmSuccess`(반환값이 성공인지
판정)를 더했다. 주간 목록은 이렇게 묶인다.

```ts
{ name: "backupFirestore", run: runBackupFirestore, confirmSuccess: backupSucceeded },
{ name: "autoPurgeOrgs",   run: runAutoPurgeOrgs, requires: ["backupFirestore"] },
{ name: "auditOrphanReferences", run: runAuditOrphanReferences },   // 선행 없음 — 계속 돈다
```

**default-deny**: `backupSucceeded` 는 `succeeded` 만 통과시키고, 결과가 없거나 모르는
형태면 막는다. 판정 실패가 삭제 허용으로 기울면 가드를 둔 의미가 없다.

`auditOrphanReferences` 에는 선행을 걸지 않는다 — 읽기 전용이라 백업과 무관하다.
**작업별 실패 격리는 그대로 유지된다.** 바뀐 것은 "격리가 곤란한 한 조합"뿐이다.

### 3. 진행 중인 작업 이름을 영속화한다

전체 export 는 `weeklyMaintenance` 의 `timeoutSeconds: 720` 을 넘길 수 있다. 백업 몫으로
**480초**를 쓰고(2026-12-20 이전 300초·540초)(나머지 240초는 뒤 두 작업 몫), 그 안에 확인하지 못하면 `unknown` 으로
보류하되 작업 이름을 `system/firestoreBackup` 의 `pending` 에 남긴다.

다음 실행(재시도 또는 다음 주)은 **그 작업부터 이어서 확인**하고, 진행 중이면
**새 export 를 걸지 않는다.** 이게 없으면 재시도가 같은 날짜 prefix 로 export 를 또
요청해 중복 비용과 경로 충돌을 만든다(`retryCount: 1` 이라 실제로 일어난다).

- 같은 날짜의 pending 이 성공으로 끝남 → 이번 실행 몫 완료로 보고 새로 걸지 않는다(재시도 경로).
- 지난 실행의 pending 이 이제야 성공 → 비우고 이번 실행 몫을 새로 건다.
- pending 이 오류로 끝남 → 비우고 던진다(알림 + 재시도).

### 4. 보류는 반드시 드러난다

파기가 매주 조용히 미뤄지는 것도 사고다(개인정보 파기는 의무다). 그래서:

- 백업 쪽은 보류 사유를 `WARNING` 으로 남긴다(진행 중 / 확인 불가를 문구로 구분).
- 러너가 `autoPurgeOrgs` 건너뜀을 **`ERROR`** 로 올린다 — `helpers.log` 의 ERROR 경로가
  Sentry·Discord 로 나간다. 사유 문자열이 그대로 실려서, 알림만 보고 "백업 실패라서인지
  / 아직 진행 중이라서인지 / 확인이 안 돼서인지" 를 가를 수 있다.

한 번의 보류에 알림이 **한 건**만 가도록 배치했다(백업 쪽은 WARNING, 실제 알림은 러너의
ERROR 하나).

## 기각한 대안

- **백업 실패 시 파기를 아예 없애기** — 파기는 법적 의무다. 미루는 것과 안 하는 것은 다르다.
- **`.promise()` 로 LRO 를 끝까지 기다리기** — 대기 시간에 상한을 둘 수 없어 함수 타임아웃을
  그대로 맞는다. 그러면 파기가 "보류" 가 아니라 **실행 자체가 안 된 것**이 되고, 로그로도
  구분되지 않는다. 명시적 마감 + `unknown` 보류가 상태를 관측 가능하게 만든다.
- **`timeoutSeconds` 를 올려 대기 예산을 늘리기** — (2026-12-20 갱신: 결국 올렸다. export 가 5분 4초 걸려
  성공한 백업을 4초 차로 놓친 주가 나와 예산 480초·`timeoutSeconds: 720` 으로.) 처음 판단: 지금은 필요 없다(300초 안에 안 끝나면
  다음 실행이 이어 확인한다). 올리게 되면 `.agent/rules/cloud-functions.md` §3.2 표도 함께 고칠 것.
- **별도 스케줄 함수로 되돌리기** — Cloud Scheduler 작업 수가 곧 고정비다(maintenanceRunner 주석).
  게다가 분리해도 "백업이 실제로 됐나" 를 확인하는 문제는 그대로 남는다.

## 대가

- 백업이 확인되지 않은 주에는 파기가 **한 주(또는 재시도 한 번) 미뤄진다.** 되돌릴 수 있는
  지연이며, 반대 방향(백업 없는 영구 삭제)은 되돌릴 수 없다.
- 백업 확인에 최대 480초를 쓰므로 `weeklyMaintenance` 의 평균 실행 시간이 늘어난다.
  주 1회 실행이라 비용 영향은 무시할 수준이다.
- 상태 문서 `system/firestoreBackup` 이 새로 생긴다(주 1~3회 쓰기).

## 운영자가 할 일

보류 알림(`autoPurgeOrgs 건너뜀`)을 받으면 OPERATIONS.md §4.2 의 절차를 따른다.
별도의 데이터 마이그레이션이나 초기화는 **필요 없다** — 상태 문서가 없으면 "진행 중 작업
없음" 으로 보고 정상적으로 새 export 를 건다.

## 관련

- [ADR-0014](0014-backup-retention-90-days.md) — 백업 보존 90일. 백업이 파기 복구의 근거라는 전제가 여기서 나온다.
- `OPERATIONS.md` §4.1·§4.2
