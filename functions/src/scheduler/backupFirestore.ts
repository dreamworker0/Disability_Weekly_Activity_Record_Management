/**
 * backupFirestore — 매주 일요일 03:00(KST) Firestore 전체 자동 백업
 *
 * ## "요청 접수" 는 백업이 아니다
 *
 * `exportDocuments` 는 **장기 실행 작업(LRO)** 을 시작하고 즉시 돌아온다. 예전 이 파일은
 * 그 응답의 `operation.name` 을 로그에 찍고 끝냈다 — 즉 로그의 "backup started" 는
 * *접수 확인*일 뿐이었고, 실제 export 가 몇 분 뒤 권한·버킷 문제로 실패해도 이 함수는
 * **성공한 것처럼** 끝났다. 그런데 같은 주간 배치의 다음 작업이 기관·개인정보를 **영구
 * 삭제**하는 `autoPurgeOrgs` 다. 되돌릴 근거(백업)가 실제로 생겼는지 확인하지 않은 채
 * 삭제가 진행되는 구조였다.
 *
 * 이제 완료까지 확인하고, **`succeeded` 를 확인한 경우에만** 뒤의 영구 삭제를 허용한다
 * (default-deny). 나머지는 전부 보류다 — 파기가 하루이틀 늦는 것은 되돌릴 수 있지만
 * 백업 없는 삭제는 되돌릴 수 없다. 설계 배경은 `docs/decisions/0020-backup-verified-before-purge.md`.
 *
 * ## 작업 이름을 영속화하는 이유
 *
 * 전체 export 는 12분(`weeklyMaintenance` 의 `timeoutSeconds: 720`)을 넘길 수 있다. 그때
 * 확인을 포기하고 다음 실행에 넘기는데, 작업 이름을 남기지 않으면 재시도·다음 주 실행이
 * **같은 날짜 prefix 로 export 를 또 요청**한다(중복 비용 + 경로 충돌). 그래서 진행 중인
 * 작업 하나를 `system/firestoreBackup` 에 남기고, 다음 실행은 그것부터 이어서 확인한다.
 */
import { getFirestore, type DocumentReference } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { log } from "../utils/helpers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const firestoreAdmin = require("@google-cloud/firestore");

/** 진행 중인 export 작업 하나를 남겨 두는 문서. Admin SDK 전용(클라이언트 경로 없음). */
export const BACKUP_STATE_PATH = "system/firestoreBackup";

/**
 * 백업 완료 확인에 쓸 시간 예산(ms).
 *
 * `weeklyMaintenance` 의 `timeoutSeconds: 720` 중 백업 몫이다. 남은 240초는 뒤의
 * `autoPurgeOrgs`·`auditOrphanReferences` 가 쓴다 — 백업을 기다리다 함수가 통째로 타임아웃
 * 되면 파기가 "보류" 가 아니라 **실행 자체가 안 된 것**이 되고, 그건 로그로도 구분이 안 된다.
 * 이 값을 늘리려면 `weeklyMaintenance` 의 `timeoutSeconds` 와 함께 늘리고
 * `.agent/rules/cloud-functions.md` §3.2 표도 같이 고칠 것.
 *
 * 2026-12-20 300초 → 480초: 평소 1분 40초 걸리던 export 가 5분 4초 걸려 4초 차로 확인을
 * 놓쳤고, 실제로는 성공한 백업 때문에 파기가 한 주 밀리고 ERROR 알림이 났다.
 */
export const BACKUP_WAIT_BUDGET_MS = 480_000;

/** 진행 확인 간격(ms). export 는 분 단위라 초 단위로 쪼아 봐야 API 호출만 는다. */
export const BACKUP_POLL_INTERVAL_MS = 15_000;

/**
 * 백업 진행 상태.
 *
 * - `requested` — export 요청은 접수됐고 아직 확인 전 (영속화된 상태에만 쓰인다)
 * - `running`   — 진행 중인 export 가 있어 이번 실행에서는 새로 걸지 않았다
 * - `succeeded` — 완료 확인됨. **영구 삭제를 허용하는 유일한 상태**
 * - `failed`    — 요청 실패 또는 LRO 가 오류로 종료 (던진다)
 * - `unknown`   — 마감 안에 완료를 확인하지 못함. 작업 이름을 남겨 다음 실행이 이어 확인한다
 */
export type BackupStatus = "requested" | "running" | "succeeded" | "failed" | "unknown";

/** `runBackupFirestore` 가 돌려주는 결과. `failed` 는 돌려주지 않고 던진다. */
export interface BackupOutcome {
    status: Extract<BackupStatus, "running" | "succeeded" | "unknown">;
    /** 로그·알림에 그대로 싣는 한국어 사유. 보류 종류를 구분하는 것이 목적이다. */
    detail: string;
    outputUri: string;
    operationName?: string;
}

/** 영속화해 두는 진행 중 작업. */
export interface PendingBackupOperation {
    operationName: string;
    outputUri: string;
    /** 요청 당시의 KST 날짜(YYYY-MM-DD) — 재시도인지 다음 주인지 구분한다. */
    dateStr: string;
    requestedAt: string;
}

export interface BackupRunOptions {
    /** 완료 확인 예산(ms). 기본 {@link BACKUP_WAIT_BUDGET_MS} */
    waitBudgetMs?: number;
    /** 진행 확인 간격(ms). 기본 {@link BACKUP_POLL_INTERVAL_MS} */
    pollIntervalMs?: number;
    /** 테스트 주입용 시계·대기 */
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

/**
 * 백업 대상 GCS URI.
 *
 * 버킷 이름은 **반드시 실제 기본 버킷에서 받아온다**. 예전에는 `${projectId}.appspot.com`을
 * 하드코딩했는데, 2024-10 이후 만들어진 Firebase 프로젝트의 기본 버킷은
 * `${projectId}.firebasestorage.app`이고 `.appspot.com` 버킷은 **존재하지 않는다**.
 * 없는 버킷으로 export를 걸면 Firestore Admin API가 존재 여부를 노출하지 않으려고
 * `7 PERMISSION_DENIED: The caller does not have permission`으로 응답한다 — 권한 문제로
 * 보이지만 실제로는 대상이 없는 것이다.
 */
export function buildBackupUri(bucketName: string, dateStr: string): string {
    return `gs://${bucketName}/backups/firestore/${dateStr}`;
}

/**
 * 백업 폴더명용 'YYYY-MM-DD' — **KST 기준**.
 *
 * 서버는 UTC 라 `toISOString()`을 그대로 쓰면 03:00 KST 실행분이 전날(토요일) 날짜로 찍혀,
 * OPERATIONS 의 "최신 일요일 폴더 확인" 절차와 어긋났다. auditLog 의 KST 월 계산과 같은
 * 방식(+9h 후 getUTC*)으로 맞춘다 — 런타임 타임존에 의존하지 않는다.
 */
export function getKSTDateString(date: Date): string {
    const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, "0")}-${String(kst.getUTCDate()).padStart(2, "0")}`;
}

/**
 * 이 함수가 어떤 서비스 계정으로 도는지 메타데이터 서버에서 읽는다 — **실패 알림 전용**.
 *
 * export 는 두 주체가 나눠 한다. 함수 SA 가 `exportDocuments` 를 호출하고, 파일은
 * Firestore 서비스 에이전트가 버킷에 쓴다. 그런데 실패 문구는 어느 쪽이 막혔든 늘
 * `The caller does not have permission` 이라, 알림만 보고는 어느 계정 권한을 봐야 할지
 * 알 수 없었다(2026-08 실제 장애에서 원인 지목에 시간이 걸렸다). 호출자 계정을 알림에
 * 실어 두면 IAM 확인을 그 자리에서 시작할 수 있다.
 *
 * 진단 정보일 뿐이므로 **절대 던지지 않는다** — 조회 실패·지연이 백업 알림 자체를 막으면 안 된다.
 */
export async function getRuntimeServiceAccount(): Promise<string | undefined> {
    try {
        const res = await fetch(
            "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email",
            { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(1000) },
        );
        if (!res.ok) return undefined;
        return (await res.text()).trim() || undefined;
    } catch {
        return undefined;   // 로컬·에뮬레이터에는 메타데이터 서버가 없다
    }
}

/**
 * 백업 결과가 "뒤의 영구 삭제를 돌려도 좋은 성공" 인지 판정한다 — `weeklyMaintenance` 의
 * `autoPurgeOrgs` 가 이 판정을 `requires` 로 건다.
 *
 * **default-deny**: 결과를 읽을 수 없거나 모르는 형태면 막는다. 판정 실패가 삭제 허용으로
 * 기울면 이 가드를 둔 이유가 없어진다.
 *
 * @returns 통과면 null, 막아야 하면 보류 사유
 */
export function backupSucceeded(result: unknown): string | null {
    const outcome = result as Partial<BackupOutcome> | null | undefined;
    if (outcome?.status === "succeeded") return null;
    if (outcome?.detail) return outcome.detail;
    return "백업 결과를 확인할 수 없습니다.";
}

/** 진행 상태 확인 결과 — `running` 은 "아직 안 끝났거나 확인 불가" 를 함께 뜻한다. */
type OperationProgress = { status: "succeeded" | "failed" | "running"; detail: string };

/** LRO 가 끝날 때까지(또는 마감까지) 진행 상태를 확인한다. */
async function awaitOperation(
    client: { checkExportDocumentsProgress(name: string): Promise<unknown> },
    operationName: string,
    ctx: { deadline: number; pollIntervalMs: number; waitBudgetMs: number; now: () => number; sleep: (ms: number) => Promise<void> },
): Promise<OperationProgress> {
    const startedAt = ctx.now();
    for (;;) {
        let op: { done?: boolean; error?: { message?: string; code?: number } | null; latestResponse?: { error?: { message?: string } | null } } | undefined;
        try {
            op = (await client.checkExportDocumentsProgress(operationName)) as typeof op;
        } catch (err: unknown) {
            // 진행 확인 자체가 실패한 것은 **백업 실패가 아니다.** 실패로 단정해 재시도를
            // 태우면 이미 잘 돌고 있는 export 옆에 또 하나를 거는 일이 생긴다. 확인 불가로 둔다.
            return {
                status: "running",
                detail: `백업 진행 상태를 확인하지 못했습니다: ${(err as Error).message}`,
            };
        }

        if (op?.done) {
            const error = op.error ?? op.latestResponse?.error ?? null;
            if (error) {
                return { status: "failed", detail: `백업 작업이 오류로 종료되었습니다: ${error.message ?? "사유 불명"}` };
            }
            return { status: "succeeded", detail: "백업이 완료되었습니다." };
        }

        if (ctx.now() + ctx.pollIntervalMs > ctx.deadline) {
            // 예산과 실제 경과를 **둘 다** 싣는다. 남은 시간(deadline - now)을 찍으면 마감
            // 시점에는 늘 폴링 간격 수준이라, 운영자가 "15초 만에 포기했다"고 오해한다.
            return {
                status: "running",
                detail: `제한 시간 ${Math.round(ctx.waitBudgetMs / 1000)}초(${Math.round((ctx.now() - startedAt) / 1000)}초 대기) 안에 백업이 끝나지 않았습니다.`,
            };
        }
        await ctx.sleep(ctx.pollIntervalMs);
    }
}

/** 진행 중 작업 읽기. 상태 문서를 못 읽으면 "없음" 으로 본다(새 export 를 건다). */
async function readPendingOperation(stateRef: DocumentReference): Promise<PendingBackupOperation | null> {
    try {
        const snap = await stateRef.get();
        const pending = snap.exists ? (snap.data()?.pending as PendingBackupOperation | undefined) : undefined;
        if (!pending?.operationName) return null;
        return pending;
    } catch (err: unknown) {
        log("WARNING", "backupFirestore", `백업 상태 문서를 읽지 못했습니다: ${(err as Error).message}`);
        return null;
    }
}

/**
 * 상태 문서 갱신. **절대 던지지 않는다** — 상태 기록 실패가 백업 판정을 뒤집으면 안 된다.
 * (기록이 안 되면 다음 실행이 새 export 를 거는 쪽으로 기운다: 중복 백업은 안전한 실패다.)
 */
async function writeState(
    stateRef: DocumentReference,
    state: { pending: PendingBackupOperation | null; status: BackupStatus; detail: string; outputUri: string; dateStr: string; operationName?: string },
): Promise<void> {
    try {
        await stateRef.set(
            {
                pending: state.pending,
                lastStatus: state.status,
                lastDetail: state.detail,
                lastOutputUri: state.outputUri,
                lastDateStr: state.dateStr,
                lastOperationName: state.operationName ?? null,
                updatedAt: new Date().toISOString(),
            },
            { merge: true },
        );
    } catch (err: unknown) {
        log("WARNING", "backupFirestore", `백업 상태 문서를 쓰지 못했습니다: ${(err as Error).message}`);
    }
}

/** 실패 알림 — 어느 서비스 계정을 봐야 하는지까지 실어 보낸다. 조치 절차는 OPERATIONS.md §4.2. */
async function logBackupFailure(message: string, outputUri: string, err?: Error): Promise<void> {
    const bucketName = getStorage().bucket().name;
    log("ERROR", "backupFirestore", message, {
        outputUri,
        callerServiceAccount: await getRuntimeServiceAccount(),
        writerServiceAgentHint: `service-<프로젝트번호>@gcp-sa-firestore.iam.gserviceaccount.com (버킷 ${bucketName} 쓰기 권한 필요)`,
        stack: err?.stack,
    });
}

/**
 * 전체 백업을 걸고 **완료까지 확인**한다.
 *
 * @returns `succeeded` 일 때만 뒤의 영구 삭제가 허용된다. `running`·`unknown` 은 보류.
 * @throws  export 요청 실패 또는 LRO 오류 종료 — 러너가 실패로 집계해 알림·재시도를 태운다.
 */
export async function runBackupFirestore(options: BackupRunOptions = {}): Promise<BackupOutcome> {
    const pollIntervalMs = options.pollIntervalMs ?? BACKUP_POLL_INTERVAL_MS;
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const waitBudgetMs = options.waitBudgetMs ?? BACKUP_WAIT_BUDGET_MS;
    const deadline = now() + waitBudgetMs;
    const ctx = { deadline, pollIntervalMs, waitBudgetMs, now, sleep };

    // gen-2(Cloud Run) 런타임이 넣어 주는 변수는 GCLOUD_PROJECT 하나다.
    // GCP_PROJECT 는 gen-1 시절 변수라 여기서는 절대 설정되지 않는다.
    const projectId = process.env.GCLOUD_PROJECT;
    const dateStr = getKSTDateString(new Date(now()));
    const outputUri = buildBackupUri(getStorage().bucket().name, dateStr);

    const client = new firestoreAdmin.v1.FirestoreAdminClient();
    const stateRef = getFirestore().doc(BACKUP_STATE_PATH);

    // ── 1. 이전 실행이 남긴 진행 중 작업부터 이어서 확인한다 (새 export 를 또 걸지 않는다)
    const pending = await readPendingOperation(stateRef);
    if (pending) {
        const progress = await awaitOperation(client, pending.operationName, ctx);

        if (progress.status === "running") {
            // 진행 중인 export 가 있으면 새 export 를 요청하지 않는다 — 같은 날짜 prefix 에
            // 두 번 거는 것도, 겹치는 export 로 비용을 배로 쓰는 것도 막는다.
            const detail = `이전 실행의 백업이 아직 진행 중입니다(${pending.outputUri}). ${progress.detail}`;
            log("WARNING", "backupFirestore", detail, { operation: pending.operationName });
            return { status: "running", detail, outputUri: pending.outputUri, operationName: pending.operationName };
        }

        await writeState(stateRef, {
            pending: null,
            status: progress.status === "succeeded" ? "succeeded" : "failed",
            detail: progress.detail,
            outputUri: pending.outputUri,
            dateStr: pending.dateStr,
            operationName: pending.operationName,
        });

        if (progress.status === "failed") {
            const err = new Error(progress.detail);
            await logBackupFailure(`Firestore backup failed: ${progress.detail}`, pending.outputUri, err);
            throw err;
        }

        // 성공했다. 그 백업이 오늘(KST) 것이면 이번 실행 몫은 이미 끝난 것이다 — 재시도가
        // 여기에 해당한다. 새 export 를 걸지 않는다.
        if (pending.dateStr === dateStr) {
            log("INFO", "backupFirestore", `Firestore backup verified: ${pending.outputUri}`, {
                operation: pending.operationName,
            });
            return { status: "succeeded", detail: progress.detail, outputUri: pending.outputUri, operationName: pending.operationName };
        }
        // 지난 실행 것이 이제야 끝난 경우 — 아래에서 이번 실행 몫을 새로 건다.
    }

    // ── 2. 새 export 요청
    let operationName: string;
    try {
        const databaseName = client.databasePath(projectId, "(default)");
        const [response] = await client.exportDocuments({
            name: databaseName,
            outputUriPrefix: outputUri,
            collectionIds: [],
        });
        operationName = String(response?.name ?? "");
        if (!operationName) throw new Error("export 작업 이름(operation name)이 비어 있습니다.");
    } catch (err: unknown) {
        // 백업 실패는 무관측이면 몇 주째 조용히 반복된다 — Sentry·Discord 로 알리고,
        // rethrow 해 retryCount 재시도를 태운다. 뒤의 영구 삭제는 `requires` 가 막는다.
        await writeState(stateRef, { pending: null, status: "failed", detail: (err as Error).message, outputUri, dateStr });
        await logBackupFailure(`Firestore backup failed: ${(err as Error).message}`, outputUri, err as Error);
        throw err;
    }

    // 작업 이름을 **완료를 기다리기 전에** 남긴다. 대기 중 인스턴스가 죽어도 재시도가 이
    // 작업을 재사용해 중복 export 를 피한다.
    const requestedAt = new Date(now()).toISOString();
    await writeState(stateRef, {
        pending: { operationName, outputUri, dateStr, requestedAt },
        status: "requested",
        detail: "export 요청이 접수되었습니다.",
        outputUri,
        dateStr,
        operationName,
    });
    log("INFO", "backupFirestore", `Firestore backup started: ${outputUri}`, { operation: operationName });

    // ── 3. 완료 확인
    const progress = await awaitOperation(client, operationName, ctx);

    if (progress.status === "failed") {
        await writeState(stateRef, { pending: null, status: "failed", detail: progress.detail, outputUri, dateStr, operationName });
        const err = new Error(progress.detail);
        await logBackupFailure(`Firestore backup failed: ${progress.detail}`, outputUri, err);
        throw err;
    }

    if (progress.status === "running") {
        // 확인 불가 — 진행 중 작업을 남겨 다음 실행(재시도 또는 다음 주)이 이어서 확인한다.
        const detail = `백업 완료를 확인하지 못했습니다. ${progress.detail}`;
        log("WARNING", "backupFirestore", detail, { operation: operationName, outputUri });
        return { status: "unknown", detail, outputUri, operationName };
    }

    await writeState(stateRef, { pending: null, status: "succeeded", detail: progress.detail, outputUri, dateStr, operationName });
    log("INFO", "backupFirestore", `Firestore backup completed: ${outputUri}`, { operation: operationName });
    return { status: "succeeded", detail: progress.detail, outputUri, operationName };
}
