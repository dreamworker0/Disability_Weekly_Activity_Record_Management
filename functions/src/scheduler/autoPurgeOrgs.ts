/**
 * autoPurgeOrgs — soft-deleted/탈퇴 기관 30일 후 영구 삭제
 * (`weeklyMaintenance` 의 두 번째 작업 — 매주 일요일 03:00 KST)
 *
 * 대상: status === 'deleted'(슈퍼관리자 삭제) 또는 'withdrawn'(기관 자진 탈퇴).
 * 두 경우 모두 deletedAt 을 설정하므로 deletedAt <= 30일전 기준으로 함께 purge 한다.
 *
 * ⚠️ 이 작업은 **백업 성공이 확인된 경우에만** 돈다. `weeklyMaintenance` 의 목록에서
 *    `requires: ["backupFirestore"]` 로 묶여 있고, 백업 쪽 `confirmSuccess` 가 LRO 완료를
 *    확인한 `succeeded` 만 통과시킨다 — 되돌릴 근거 없이 개인정보를 영구 삭제하지 않기
 *    위해서다(ADR-0020). 보류된 주에는 ERROR 알림이 사유와 함께 나간다.
 */
import { getFirestore } from "firebase-admin/firestore";
import { revokeManyUserAccess } from "../utils/authRevocation";
import { detachOrgMembers } from "../utils/orgMembers";
import { log } from "../utils/helpers";

export async function runAutoPurgeOrgs(): Promise<void> {
        const db = getFirestore();
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        try {
            // status === 'deleted'(운영자 삭제) + 'withdrawn'(자진 탈퇴) 모두 대상
            //
            // orderBy가 없으므로 Firestore가 부등호 필드(deletedAt) **오름차순**을 암묵 적용한다.
            // 화면 목록용 내림차순 인덱스로는 커버되지 않아 firestore.indexes.json에
            // status+deletedAt ASC를 별도로 둔다. 지우면 FAILED_PRECONDITION.
            const [deletedSnap, withdrawnSnap] = await Promise.all([
                db
                    .collection("organizations")
                    .where("status", "==", "deleted")
                    .where("deletedAt", "<=", thirtyDaysAgo)
                    .get(),
                db
                    .collection("organizations")
                    .where("status", "==", "withdrawn")
                    .where("deletedAt", "<=", thirtyDaysAgo)
                    .get(),
            ]);

            const purgeTargets = [...deletedSnap.docs, ...withdrawnSnap.docs];

            if (purgeTargets.length === 0) {
                console.log("No organizations to purge.");
                return;
            }

            let totalPurged = 0;

            for (const orgDoc of purgeTargets) {
                const orgId = orgDoc.id;
                const orgName = (orgDoc.data().name as string) || orgId;

                try {
                    const usersSnap = await db
                        .collection("users")
                        .where("organizationId", "==", orgId)
                        .get();

                    // superAdmin 은 지우지·회수하지 않고 소속만 끊는다(utils/orgMembers.ts) —
                    // 기관 영구삭제가 플랫폼 운영자 계정까지 지우면 안 된다.
                    const batch = db.batch();
                    const { revokeUids } = detachOrgMembers(batch, usersSnap.docs);
                    batch.delete(orgDoc.ref);
                    await batch.commit();

                    // 영구삭제 확정 후 잔존 세션 토큰까지 폐기 (탈퇴 시 미회수됐을 경우 대비)
                    await revokeManyUserAccess(revokeUids);

                    totalPurged++;
                    console.log(`Purged org "${orgName}" (${orgId}) with ${revokeUids.length} users`);
                } catch (err: unknown) {
                    // 개별 기관 실패는 나머지 purge 를 계속하되, 방치되면 개인정보 파기 의무
                    // 위반으로 이어지므로 Sentry·Discord 로 반드시 드러낸다.
                    log("ERROR", "autoPurgeOrgs", `Failed to purge org (${orgId}): ${(err as Error).message}`, {
                        orgId,
                        stack: (err as Error).stack,
                    });
                }
            }

            console.log(`Auto-purge complete: ${totalPurged} organizations permanently deleted.`);
        } catch (err: unknown) {
            log("ERROR", "autoPurgeOrgs", `Auto-purge failed: ${(err as Error).message}`, {
                stack: (err as Error).stack,
            });
            throw err;
        }
}
