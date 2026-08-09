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
                stack: (err as Error).stack,
            });
            throw err;
        }
    }
);
