/**
 * orgMembers — 기관을 없앨 때(탈퇴·영구삭제) 소속 users 문서를 정리하는 공용 헬퍼
 *
 * 기관이 사라지면 소속 직원·관리자 문서는 지우고 접근을 회수한다. 단 **superAdmin 은 예외**다.
 * addSuperAdmin(src/lib/firestore/superAdmin.ts)이 기존 기관 멤버를 제자리에서 승격하므로
 * superAdmin 도 어느 기관의 organizationId 를 그대로 달고 있을 수 있다. 그 문서를 함께 지우고
 * claims·refresh token 을 회수하면, 기관 admin 한 명이 withdrawOrganization 한 번으로
 * 플랫폼 운영자 권한을 박탈할 수 있었다(disableUser·reactivateUser·firestore.rules 가 이미
 * 막고 있는 "admin 은 superAdmin 을 건드릴 수 없다"를 이 경로만 우회했다).
 *
 * superAdmin 은 문서를 남기고 organizationId 만 비운다 — setCustomClaims 트리거가
 * claims 를 { role: 'superAdmin', orgId: null } 로 맞추므로 플랫폼 권한은 유지되고,
 * 사라진 기관에 대한 소속만 끊긴다.
 */
import type { QueryDocumentSnapshot, WriteBatch } from "firebase-admin/firestore";

/**
 * 소속 users 문서를 batch 에 반영하고, 접근을 회수해야 할 uid 목록을 돌려준다.
 * 회수는 batch commit **이후**에 호출자가 한다(commit 실패 시 활성 사용자를 잘못 잠그지 않도록).
 */
export function detachOrgMembers(
    batch: WriteBatch,
    userDocs: QueryDocumentSnapshot[],
): { revokeUids: string[]; keptSuperAdminUids: string[] } {
    const revokeUids: string[] = [];
    const keptSuperAdminUids: string[] = [];

    for (const userDoc of userDocs) {
        if (userDoc.data().role === "superAdmin") {
            batch.update(userDoc.ref, { organizationId: null });
            keptSuperAdminUids.push(userDoc.id);
        } else {
            batch.delete(userDoc.ref);
            revokeUids.push(userDoc.id);
        }
    }

    return { revokeUids, keptSuperAdminUids };
}
