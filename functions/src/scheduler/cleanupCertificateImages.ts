/**
 * cleanupCertificateImages — 매일 KST 새벽 4시 실행
 *
 * 기관 증빙서류(고유번호증 등) 사본을 보존기간이 지나면 Storage 에서 삭제하고
 * Firestore `uniqueNumberImageUrl` 을 비운다.
 *
 * **처리 대상은 신청의 세 가지 상태 전부다.** 예전에는 승인 건만 지웠는데, 그러면
 * 부적합해서 거절한 서류일수록 영구히 남는 거꾸로 된 구조가 된다. 실제로 증빙서류
 * 자리에 상담일지(내담자 실명·상담 내용)가 올라온 사례가 있었고, 그 건은 거절돼서
 * 정리 대상이 아니었다. 보유 목적이 끝난 서류는 결과와 무관하게 지운다.
 *
 * | 상태 | 기준 시각 | 보존기간 | 근거 |
 * |---|---|---|---|
 * | approved | approvedAt | 30일 | 승인 후에는 사본을 들고 있을 목적이 없다 |
 * | rejected | rejectedAt | 30일 | 목적 종료. '대기중으로' 되돌리는 기능이 있어 유예를 둔다 |
 * | pending  | createdAt  | 90일 | 검토 중이라 더 길게 둔다. 이 기간을 넘긴 신청은 사실상 방치된 건이다 |
 *
 * pending 을 지워도 검토 근거는 남는다 — `aiVerifyDetail`(문서유형·기관명·고유번호·
 * 주소)은 그대로다. 민감한 것은 이미지 원본이고, 운영자 판단에 필요한 요약은 보존된다.
 * 삭제한 사실은 `certificateImageDeletedAt` 에 남겨, 화면에서 "원래 없었다"와
 * "보존기간이 지나 지웠다"가 구분되게 한다.
 */
import { getFirestore, FieldValue, Timestamp, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { log } from "../utils/helpers";

/** 상태별 (기준 필드, 보존일수). 새 상태를 추가하면 여기만 늘리면 된다. */
const RETENTION_RULES = [
    { status: "approved", dateField: "approvedAt", days: 30 },
    { status: "rejected", dateField: "rejectedAt", days: 30 },
    { status: "pending", dateField: "createdAt", days: 90 },
] as const;

/**
 * 기준 시각(now)에서 days 일 전.
 *
 * now 를 **인자로 받는다** — 함수 안에서 new Date() 를 부르면 규칙마다 기준 시각이 달라져,
 * 보존기간이 같은 상태(approved·rejected, 둘 다 30일)의 컷오프가 실행 중 흐른 시간만큼
 * 어긋난다. 실무 영향은 밀리초 단위라 미미하지만, 한 번의 실행은 하나의 기준 시각을 쓰는
 * 것이 맞고 "같은 보존기간이면 같은 컷오프"라는 불변식도 그래야 성립한다.
 * (이 불변식을 검증하는 테스트가 느린 CI 러너에서 2ms 차이로 깨졌다 — 2026-08-14)
 */
function daysAgo(days: number, now: Date): Date {
    const date = new Date(now);
    date.setDate(date.getDate() - days);
    return date;
}

export const cleanupCertificateImages = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적으면 안 된다.
        // 과거 "0 19 * * *"(UTC 변환 의도)로 적어 실제로는 매일 19:00 KST(업무시간)에 Storage 삭제가 돌았다.
        schedule: "0 4 * * *", // 매일 04:00 KST
        timeZone: "Asia/Seoul",
        retryCount: 1,
    },
    async function () {
        const db = getFirestore();
        const bucket = getStorage().bucket();

        try {
            // 상태별로 따로 조회한다 — 기준 필드와 보존기간이 달라 한 쿼리로 묶을 수 없다.
            //
            // orderBy가 없으므로 Firestore가 부등호 필드(approvedAt 등) **오름차순**을 암묵 적용한다.
            // 화면 목록용 내림차순 인덱스로는 커버되지 않아 firestore.indexes.json에
            // status+<기준필드> ASC를 별도로 둔다. 지우면 매일 04:00 FAILED_PRECONDITION.
            // 이번 실행의 기준 시각 — 세 쿼리가 같은 '지금'을 쓴다.
            const now = new Date();
            const snapshots = await Promise.all(
                RETENTION_RULES.map(rule =>
                    db
                        .collection("organizations")
                        .where("status", "==", rule.status)
                        .where(rule.dateField, "<=", Timestamp.fromDate(daysAgo(rule.days, now)))
                        .get(),
                ),
            );

            const targets: { doc: QueryDocumentSnapshot; status: string }[] = [];
            snapshots.forEach((snap, index) => {
                snap.docs.forEach(doc => targets.push({ doc, status: RETENTION_RULES[index].status }));
            });

            if (targets.length === 0) {
                console.log("No certificate images to clean up.");
                return;
            }

            let totalCleaned = 0;
            const cleanedByStatus: Record<string, number> = {};

            for (const { doc: orgDoc, status } of targets) {
                const orgId = orgDoc.id;
                const data = orgDoc.data();
                const imageUrl = data.uniqueNumberImageUrl as string | undefined;

                // 이미 삭제되었거나 비어있으면 스킵
                if (!imageUrl) continue;

                const orgName = (data.name as string) || orgId;

                try {
                    // Storage에서 파일 삭제 (jpg, pdf 모두 시도)
                    const extensions = ["jpg", "pdf"];
                    for (const ext of extensions) {
                        const filePath = `organizations/${orgId}/uniqueNumberImage.${ext}`;
                        const file = bucket.file(filePath);
                        const [exists] = await file.exists();
                        if (exists) {
                            await file.delete();
                            console.log(`Deleted: ${filePath}`);
                        }
                    }

                    // Firestore URL 필드 초기화 + 삭제 사실 기록
                    await orgDoc.ref.update({
                        uniqueNumberImageUrl: "",
                        certificateImageDeletedAt: FieldValue.serverTimestamp(),
                    });
                    totalCleaned++;
                    cleanedByStatus[status] = (cleanedByStatus[status] ?? 0) + 1;
                    console.log(`Cleaned certificate for "${orgName}" (${orgId}, ${status})`);
                } catch (err: unknown) {
                    // 증빙서류 사본은 보존기간 경과 후 파기가 원칙 — 실패가 방치되면 개인정보가
                    // 무기한 잔존하므로 Sentry·Discord 로 드러낸다. (orgName 은 기관명이라 PII 아님)
                    log("ERROR", "cleanupCertificateImages", `Failed to clean certificate for "${orgName}" (${orgId}): ${(err as Error).message}`, {
                        orgId,
                        status,
                        stack: (err as Error).stack,
                    });
                }
            }

            console.log(
                `Certificate cleanup complete: ${totalCleaned} images deleted. ` +
                `(${RETENTION_RULES.map(r => `${r.status}=${cleanedByStatus[r.status] ?? 0}`).join(", ")})`,
            );
        } catch (err: unknown) {
            log("ERROR", "cleanupCertificateImages", `Certificate cleanup failed: ${(err as Error).message}`, {
                stack: (err as Error).stack,
            });
            throw err;
        }
    }
);
