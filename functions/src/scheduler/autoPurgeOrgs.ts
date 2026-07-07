/**
 * autoPurgeOrgs — 매주 일요일 새벽 4시(KST) soft-deleted/탈퇴 기관 30일 후 영구 삭제
 * 대상: status === 'deleted'(슈퍼관리자 삭제) 또는 'withdrawn'(기관 자진 탈퇴).
 * 두 경우 모두 deletedAt 을 설정하므로 deletedAt <= 30일전 기준으로 함께 purge 한다.
 */
import { getFirestore } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { revokeManyUserAccess } from "../utils/authRevocation";

export const autoPurgeOrgs = onSchedule(
    {
        schedule: "0 19 * * 0", // UTC 19:00 = KST 일요일 04:00
        timeZone: "Asia/Seoul",
        retryCount: 1,
    },
    async function () {
        const db = getFirestore();
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        try {
            // status === 'deleted'(운영자 삭제) + 'withdrawn'(자진 탈퇴) 모두 대상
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

                    const memberUids = usersSnap.docs.map((userDoc) => userDoc.id);

                    const batch = db.batch();
                    usersSnap.docs.forEach((userDoc) => {
                        batch.delete(userDoc.ref);
                    });
                    batch.delete(orgDoc.ref);
                    await batch.commit();

                    // 영구삭제 확정 후 잔존 세션 토큰까지 폐기 (탈퇴 시 미회수됐을 경우 대비)
                    await revokeManyUserAccess(memberUids);

                    totalPurged++;
                    console.log(`Purged org "${orgName}" (${orgId}) with ${usersSnap.size} users`);
                } catch (err: unknown) {
                    console.error(`Failed to purge org "${orgName}" (${orgId}):`, (err as Error).message);
                }
            }

            console.log(`Auto-purge complete: ${totalPurged} organizations permanently deleted.`);
        } catch (err: unknown) {
            console.error("Auto-purge failed:", (err as Error).message);
        }
    }
);
