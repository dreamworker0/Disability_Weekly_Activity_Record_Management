/**
 * backupFirestore — 매주 일요일 03:00(KST) Firestore 전체 자동 백업
 */
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { log } from "../utils/helpers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const firestoreAdmin = require("@google-cloud/firestore");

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

export const backupFirestore = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적으면 안 된다.
        // 과거 "0 18 * * 0"(UTC 변환 의도)로 적어 실제로는 일요일 18:00 KST 에 돌았다.
        schedule: "0 3 * * 0", // 매주 일요일 03:00 KST
        timeZone: "Asia/Seoul",
        retryCount: 1,
    },
    async function () {
        const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;

        const dateStr = getKSTDateString(new Date());
        const outputUri = buildBackupUri(getStorage().bucket().name, dateStr);

        try {
            const client = new firestoreAdmin.v1.FirestoreAdminClient();
            const databaseName = client.databasePath(projectId, "(default)");

            const [response] = await client.exportDocuments({
                name: databaseName,
                outputUriPrefix: outputUri,
                collectionIds: [],
            });

            log("INFO", "backupFirestore", `Firestore backup started: ${outputUri}`, {
                operation: response.name,
            });
        } catch (err: unknown) {
            // 백업 실패는 무관측이면 몇 주째 조용히 반복된다 — Sentry·Discord 로 알리고,
            // rethrow 해 retryCount 재시도를 태운다.
            log("ERROR", "backupFirestore", `Firestore backup failed: ${(err as Error).message}`, {
                outputUri,
                // 권한 오류일 때 어느 계정을 봐야 하는지 — 알림만 보고 IAM 확인을 시작할 수 있게 한다.
                // 다른 한쪽(파일을 쓰는 주체)은 service-<프로젝트번호>@gcp-sa-firestore… 로 고정이라
                // 계산해서 함께 싣는다. 조치 절차는 OPERATIONS.md §4.2.
                callerServiceAccount: await getRuntimeServiceAccount(),
                writerServiceAgentHint: `service-<프로젝트번호>@gcp-sa-firestore.iam.gserviceaccount.com (버킷 ${getStorage().bucket().name} 쓰기 권한 필요)`,
                stack: (err as Error).stack,
            });
            throw err;
        }
    }
);
