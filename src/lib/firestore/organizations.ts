/**
 * Firestore — 기관 (Organizations) 관련 함수
 */
import {
    doc, getDoc, updateDoc,
    collection, query, where, getDocs, addDoc, getCountFromServer,
    orderBy, limit, serverTimestamp, writeBatch,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { db } from '../firebase';
import type { Organization } from '../../types/organization';
import { createZodConverter, organizationSchema } from '../../schemas';
import { captureError } from '../sentry';

const orgConverter = createZodConverter(organizationSchema);

// ========================
// 초대 코드
// ========================

// 초대 코드는 **클라이언트에서 만들지 않는다.** 예전에는 여기 generateInviteCode() 가
// Math.random().toString(36) 으로 6자를 뽑았다 — CSPRNG 가 아니라 예측 가능하고, 중복 검사도
// 없었다. 초대코드는 그 기관의 이용자 민감정보 전체를 여는 단일 자격증명이므로 두 결함이 곧
// 유출 경로다(do-not-reintroduce R15). 발급은 모두 서버가 한다:
//   승인 시 → approveOrganization(수동) · autoApproveOrgApplication(자동)
//   재발급   → regenerateInviteCode
// 서버 구현은 functions/src/utils/inviteCode.ts 한 곳이다.

// 초대 코드로 기관 찾기
export const findOrganizationByInviteCode = async (code: string) => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('inviteCode', '==', code),
            where('status', '==', 'approved'),
            limit(1)
        );
        const snap = await getDocs(q);
        return snap.empty ? null : snap.docs[0].data();
    } catch (error) {
        captureError(error, { context: 'findOrganizationByInviteCode' });
        throw error;
    }
};

// 초대 코드 재발급 — **값을 클라이언트가 정하지 않는다.**
// 초대코드는 "아는 사람은 누구나 이 기관 멤버가 된다"는 단일 자격증명이고, 가입 조회가
// `where inviteCode == code limit(1)` 이라 같은 코드를 가진 기관이 둘이면 어느 쪽이 잡힐지
// 보장이 없다 — admin 이 값을 정할 수 있으면 남의 기관 코드를 복제해 그 기관 직원을
// 자기 기관으로 끌어올 수 있다. 그래서 firestore.rules 가 admin 의 inviteCode 쓰기를 막고,
// 서버(regenerateInviteCode)가 CSPRNG 로 만들고 중복까지 확인해 내려준다.
export const regenerateInviteCode = async (orgId: string) => {
    const functions = getFunctions(app, 'asia-northeast3');
    const callable = httpsCallable<
        { orgId: string },
        { inviteCode: string; inviteCodeIssuedAtMs: number }
    >(functions, 'regenerateInviteCode');
    try {
        const result = await callable({ orgId });
        // 발급 시각도 함께 받아 화면을 다시 읽지 않고 갱신한다 — 코드만 바꾸고 시각을 옛 값으로
        // 두면 화면이 "오래된 코드"라고 잘못 알려 준다.
        return {
            inviteCode: result.data.inviteCode,
            issuedAt: new Date(result.data.inviteCodeIssuedAtMs),
        };
    } catch (error) {
        captureError(error, { context: 'regenerateInviteCode', orgId });
        throw error;
    }
};

// ========================
// 기관 CRUD
// ========================

// 기관 생성
export const createOrganization = async (data: Partial<Organization>) => {
    try {
        const docRef = await addDoc(collection(db, 'organizations'), {
            ...data,
            status: 'pending',
            createdAt: serverTimestamp(),
        });
        return docRef.id;
    } catch (error) {
        captureError(error, { context: 'createOrganization', data });
        throw error;
    }
};

// 기관 조회
export const getOrganization = async (orgId: string) => {
    try {
        const snap = await getDoc(doc(db, 'organizations', orgId).withConverter(orgConverter));
        return snap.exists() ? snap.data() : null;
    } catch (error) {
        captureError(error, { context: 'getOrganization', orgId });
        throw error;
    }
};

// 기관 정보 수정
export const updateOrganization = async (orgId: string, data: Partial<Organization>) => {
    try {
        await updateDoc(doc(db, 'organizations', orgId), data);
    } catch (error) {
        captureError(error, { context: 'updateOrganization', orgId, data });
        throw error;
    }
};

// 기관 Soft delete (30일 내 복구 가능)
// 소속 직원 문서도 함께 삭제 → 재로그인 시 초대 코드 화면으로 이동
export const deleteOrganization = async (orgId: string) => {
    try {
        const usersQuery = query(
            collection(db, 'users'),
            where('organizationId', '==', orgId)
        );
        const usersSnap = await getDocs(usersQuery);
        const batch = writeBatch(db);
        usersSnap.docs.forEach(userDoc => {
            batch.delete(userDoc.ref);
        });
        batch.update(doc(db, 'organizations', orgId), {
            status: 'deleted',
            deletedAt: serverTimestamp(),
        });
        await batch.commit();
    } catch (error) {
        captureError(error, { context: 'deleteOrganization', orgId });
        throw error;
    }
};

// 영구 삭제 (소속 사용자 + 기관 문서 완전 제거)
export const permanentDeleteOrganization = async (orgId: string) => {
    try {
        const usersQuery = query(
            collection(db, 'users'),
            where('organizationId', '==', orgId)
        );
        const usersSnap = await getDocs(usersQuery);
        const batch = writeBatch(db);
        usersSnap.docs.forEach(userDoc => {
            batch.delete(userDoc.ref);
        });
        batch.delete(doc(db, 'organizations', orgId));
        await batch.commit();
    } catch (error) {
        captureError(error, { context: 'permanentDeleteOrganization', orgId });
        throw error;
    }
};

// 삭제된 기관 복구 (deleted / withdrawn 공통)
export const restoreOrganization = async (orgId: string) => {
    try {
        await updateDoc(doc(db, 'organizations', orgId), {
            status: 'approved',
            deletedAt: null,
            withdrawnAt: null,
        });
    } catch (error) {
        captureError(error, { context: 'restoreOrganization', orgId });
        throw error;
    }
};

// 기관 자진 탈퇴 — admin 이 자신의 기관을 서비스에서 탈퇴.
// status·생명주기 필드는 admin 이 직접 쓸 수 없으므로(firestore.rules) Cloud Function 경유.
// orgId 는 서버가 호출자(admin) 본인 문서에서 도출하므로 클라이언트는 사유만 전달한다.
export const withdrawOrganization = async (reason: string, reasonDetail?: string) => {
    const functions = getFunctions(app, 'asia-northeast3');
    const callable = httpsCallable<
        { reason: string; reasonDetail?: string },
        { success: boolean; orgId: string }
    >(functions, 'withdrawOrganization');
    const result = await callable({ reason, reasonDetail });
    return result.data;
};

// ========================
// 기관 상태별 조회 / 구독
// ========================

// 대기 중 기관 모집 카운트
export const getPendingOrganizationsCount = async () => {
    try {
        const q = query(
            collection(db, 'organizations'),
            where('status', '==', 'pending')
        );
        const snap = await getCountFromServer(q);
        return snap.data().count;
    } catch (error) {
        captureError(error, { context: 'getPendingOrganizationsCount' });
        throw error;
    }
};

// 승인된 기관 모집 카운트
export const getApprovedOrganizationsCount = async () => {
    try {
        const q = query(
            collection(db, 'organizations'),
            where('status', '==', 'approved')
        );
        const snap = await getCountFromServer(q);
        return snap.data().count;
    } catch (error) {
        captureError(error, { context: 'getApprovedOrganizationsCount' });
        throw error;
    }
};

// 대기 중 기관 목록 조회
export const getPendingOrganizations = async () => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('status', '==', 'pending'),
            orderBy('createdAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => d.data());
    } catch (error) {
        captureError(error, { context: 'getPendingOrganizations' });
        throw error;
    }
};

// 거절된 기관 목록 조회
export const getRejectedOrganizations = async () => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('status', '==', 'rejected'),
            orderBy('createdAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => d.data());
    } catch (error) {
        captureError(error, { context: 'getRejectedOrganizations' });
        throw error;
    }
};

// 삭제된 기관 목록 조회
export const getDeletedOrganizations = async () => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('status', '==', 'deleted'),
            orderBy('deletedAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => d.data());
    } catch (error) {
        captureError(error, { context: 'getDeletedOrganizations' });
        throw error;
    }
};

// 자진 탈퇴한 기관 목록 조회
export const getWithdrawnOrganizations = async () => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('status', '==', 'withdrawn'),
            orderBy('withdrawnAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => d.data());
    } catch (error) {
        captureError(error, { context: 'getWithdrawnOrganizations' });
        throw error;
    }
};

// 승인된 기관 목록 조회
export const getApprovedOrganizations = async () => {
    try {
        const q = query(
            collection(db, 'organizations').withConverter(orgConverter),
            where('status', '==', 'approved'),
            orderBy('createdAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => d.data());
    } catch (error) {
        captureError(error, { context: 'getApprovedOrganizations' });
        throw error;
    }
};

// ========================
// 기관 승인 / 거절
// ========================

// 기관 승인 (superAdmin) — 승인과 초대코드 발급을 서버가 한 트랜잭션으로 처리하고
// 발급된 코드를 돌려준다. 코드를 클라이언트가 만들지 않는 이유는 위 '초대 코드' 절 참고.
// 알림·이메일·알림톡 등 부수효과는 서버가 하지 않으므로 호출부가 이어서 처리한다.
export const approveOrganization = async (orgId: string) => {
    const functions = getFunctions(app, 'asia-northeast3');
    const callable = httpsCallable<
        { orgId: string },
        { inviteCode: string; inviteCodeIssuedAtMs: number }
    >(functions, 'approveOrganization');
    try {
        const result = await callable({ orgId });
        return result.data.inviteCode;
    } catch (error) {
        captureError(error, { context: 'approveOrganization', orgId });
        throw error;
    }
};

// 기관 거절
/**
 * 기관 신청 거절. 사유는 반려 안내 알림톡(#{반려사유})과 디스코드 알림이 함께 읽으므로
 * 문서에 저장해 단일 진실 공급원으로 둔다. 알림톡 변수 길이 제약이 있어 200자로 자른다.
 */
export const rejectOrganization = async (orgId: string, reason: string) => {
    try {
        await updateDoc(doc(db, 'organizations', orgId), {
            status: 'rejected',
            rejectedAt: new Date(),
            rejectionReason: reason.trim().slice(0, 200),
        });
    } catch (error) {
        captureError(error, { context: 'rejectOrganization', orgId });
        throw error;
    }
};
