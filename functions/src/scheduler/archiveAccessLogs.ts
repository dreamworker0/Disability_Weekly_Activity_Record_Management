/**
 * archiveAccessLogs — 접속기록 월 1회 별도 아카이브 (고시 제8조 3항, ADR-0006 Phase 3).
 *
 * **왜 주간 전체 백업과 별개로 두는가**
 *  - 전체 백업(backupFirestore)은 주 1회 순환하며 오래된 회차가 사라진다. 접속기록은 2~3년
 *    보관해야 하므로 백업 주기와 보관 의무의 수명이 다르다.
 *  - 경로를 분리해 두면 버킷 단위로 **보존 정책(retention policy)** 을 걸 수 있다. 같은 버킷에
 *    운영 백업과 섞여 있으면 보존 정책이 백업 순환까지 묶어 버린다.
 *
 * ⚠️ **버킷 잠금(bucket lock)은 걸지 않았다.** 한 번 잠그면 25개월간 버킷 삭제도 보존기간
 *    축소도 불가능해 되돌릴 수 없다. 도입 여부는 운영 판단 사항으로 남긴다 —
 *    설정 절차는 docs/internal-management-plan.md 제7.5조에 적어 두었다.
 *
 * 현재 위·변조 방지는 ⓐ 보안 규칙상 어떤 클라이언트도 수정·삭제 불가 ⓑ 서버 코드에도 갱신·삭제
 * 경로 없음 ⓒ 주간 전체 백업 ⓓ 이 월간 전용 아카이브의 네 겹으로 이뤄진다.
 */
import { getStorage } from "firebase-admin/storage";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { log } from "../utils/helpers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const firestoreAdmin = require("@google-cloud/firestore");

/** 아카이브가 담기는 경로 — 운영 백업(backups/firestore)과 분리한다 */
export const ACCESS_LOG_ARCHIVE_PREFIX = "audit-archive/accessLogs";

/**
 * 아카이브 대상 GCS URI.
 *
 * 버킷 이름은 **반드시 실제 기본 버킷에서 받아온다**(`getStorage().bucket().name`).
 * 예전에는 `${projectId}.appspot.com`을 하드코딩했는데, 2024-10 이후 만들어진 Firebase
 * 프로젝트의 기본 버킷은 `${projectId}.firebasestorage.app`이고 `.appspot.com` 버킷은
 * **존재하지 않는다** — 2026-09-01 실제 장애가 이것이었다
 * (`5 NOT_FOUND: Google Cloud Storage bucket does not exist`).
 * backupFirestore 는 2026-08 에 같은 이유로 이미 고쳤는데, 이 함수만 남아 있었다.
 */
export function buildArchiveUri(bucketName: string, yearMonth: string): string {
    return `gs://${bucketName}/${ACCESS_LOG_ARCHIVE_PREFIX}/${yearMonth}`;
}

/** 직전 달 'YYYY-MM' (KST 기준). 매월 1일 새벽에 돌므로 항상 전월을 가리킨다. */
export function previousYearMonthKst(now: Date): string {
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const year = kst.getUTCFullYear();
    const month = kst.getUTCMonth(); // 0-based — 그대로 쓰면 이미 '전월'이다
    const target = month === 0
        ? { y: year - 1, m: 12 }
        : { y: year, m: month };
    return `${target.y}-${String(target.m).padStart(2, "0")}`;
}

export const archiveAccessLogs = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적으면 안 된다.
        // 과거 "10 18 1 * *"(UTC 변환 의도)로 적어 실제로는 매월 1일 18:10 KST 에 돌았다.
        // 매월 2일 03:10 KST — 2일이 일요일이면 03:00 주간 전체 백업과 겹치므로 10분 뒤로 뺀다.
        schedule: "10 3 2 * *",
        timeZone: "Asia/Seoul",
        retryCount: 1,
    },
    async function () {
        // gen-2(Cloud Run) 런타임이 넣어 주는 변수는 GCLOUD_PROJECT 하나다.
        // GCP_PROJECT 는 gen-1 시절 변수라 여기서는 절대 설정되지 않는다 — 폴백이 아니라
        // "값이 있을 수도 있다"는 착각만 남기는 죽은 코드여서 걷어냈다.
        const projectId = process.env.GCLOUD_PROJECT;
        const yearMonth = previousYearMonthKst(new Date());
        const outputUri = buildArchiveUri(getStorage().bucket().name, yearMonth);

        try {
            const client = new firestoreAdmin.v1.FirestoreAdminClient();
            const [response] = await client.exportDocuments({
                name: client.databasePath(projectId, "(default)"),
                outputUriPrefix: outputUri,
                // 컬렉션 그룹 단위 — 모든 기관의 accessLogs 서브컬렉션이 한 번에 담긴다.
                collectionIds: ["accessLogs", "auditReviews"],
            });

            console.log(`[archiveAccessLogs] ${yearMonth} 아카이브 시작: ${outputUri}`);
            console.log(`[archiveAccessLogs] Operation: ${response.name}`);
        } catch (err: unknown) {
            // 실패해도 원본 로그는 Firestore 에 그대로 있다. 다음 달 재시도 전에 알아채도록
            // Cloud Logging 뿐 아니라 Sentry·Discord 로도 알린다.
            log("ERROR", "archiveAccessLogs", `${yearMonth} 아카이브 실패: ${(err as Error).message}`, {
                yearMonth,
                outputUri,
                stack: (err as Error).stack,
            });
            throw err;
        }
    }
);
