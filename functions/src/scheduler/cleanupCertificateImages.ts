/**
 * cleanupCertificateImages — 매일 KST 새벽 4시 실행
 * 승인 후 30일 경과한 기관의 고유번호증 사본을 Storage에서 삭제하고
 * Firestore uniqueNumberImageUrl 필드를 초기화한다.
 */
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { log } from "../utils/helpers";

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
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        try {
            // 승인된 기관 중 approvedAt이 30일 이전이고 uniqueNumberImageUrl이 존재하는 기관
            //
            // orderBy가 없으므로 Firestore가 부등호 필드(approvedAt) **오름차순**을 암묵 적용한다.
            // 화면 목록용 내림차순 인덱스로는 커버되지 않아 firestore.indexes.json에
            // status+approvedAt ASC를 별도로 둔다. 지우면 매일 04:00 FAILED_PRECONDITION.
            const orgsSnap = await db
                .collection("organizations")
                .where("status", "==", "approved")
                .where("approvedAt", "<=", thirtyDaysAgo)
                .get();

            if (orgsSnap.empty) {
                console.log("No certificate images to clean up.");
                return;
            }

            let totalCleaned = 0;

            for (const orgDoc of orgsSnap.docs) {
                const orgId = orgDoc.id;
                const data = orgDoc.data();
                const imageUrl = data.uniqueNumberImageUrl as string;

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

                    // Firestore URL 필드 초기화
                    await orgDoc.ref.update({ uniqueNumberImageUrl: "" });
                    totalCleaned++;
                    console.log(`Cleaned certificate for "${orgName}" (${orgId})`);
                } catch (err: unknown) {
                    // 고유번호증 사본은 승인 30일 후 파기가 원칙 — 실패가 방치되면 개인정보(증빙서류)가
                    // 무기한 잔존하므로 Sentry·Discord 로 드러낸다. (orgName 은 기관명이라 PII 아님)
                    log("ERROR", "cleanupCertificateImages", `Failed to clean certificate for "${orgName}" (${orgId}): ${(err as Error).message}`, {
                        orgId,
                        stack: (err as Error).stack,
                    });
                }
            }

            console.log(`Certificate cleanup complete: ${totalCleaned} images deleted.`);
        } catch (err: unknown) {
            log("ERROR", "cleanupCertificateImages", `Certificate cleanup failed: ${(err as Error).message}`, {
                stack: (err as Error).stack,
            });
            throw err;
        }
    }
);
