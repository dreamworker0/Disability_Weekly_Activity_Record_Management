/**
 * backupFirestore — 매주 일요일 03:00(KST) Firestore 전체 자동 백업
 */
import { getFirestore } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { log } from "../utils/helpers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const firestoreAdmin = require("@google-cloud/firestore");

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
        const bucket = `gs://${projectId}.appspot.com/backups/firestore`;

        const now = new Date();
        const dateStr = now.toISOString().split("T")[0];
        const outputUri = `${bucket}/${dateStr}`;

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
