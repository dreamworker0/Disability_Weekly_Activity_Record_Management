/**
 * Firestore — 사용자 (Users) 관련 함수
 */
import {
    doc, getDoc, setDoc, updateDoc, deleteDoc,
    collection, query, where, getDocs,
    serverTimestamp,
    type DocumentData,
    getCountFromServer,
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import type { User } from '../../types/user';
import { createZodConverter, userSchema, orgMemberSummarySchema } from '../../schemas';
import { captureError } from '../sentry';
import { localCache } from '../localCache';
import { logger } from '../logger';
import { callWithTokenRefresh } from '../callable';
import { isAppCheckBlocked } from '../appCheckStatus';

const userConverter = createZodConverter(userSchema);

/**
 * 토큰 claims 의 role. 규칙(`firestore.rules`)이 판정에 쓰는 바로 그 값이라,
 * "무엇을 읽을 수 있는가"를 정하는 데는 users 문서의 role 보다 이쪽이 정확하다.
 * 토큰을 못 읽으면 가장 좁은 권한(직원)으로 가정한다 — fail-closed.
 */
async function getClaimRole(): Promise<string | undefined> {
    try {
        const result = await auth.currentUser?.getIdTokenResult();
        const role = result?.claims?.role;
        return typeof role === 'string' ? role : undefined;
    } catch (err) {
        // fail-closed(직원 권한 가정)는 의도지만, 토큰을 못 읽는 상태가 계속되면
        // 관리자에게 목록이 비어 보인다. 원인을 남겨야 그 신고를 진단할 수 있다.
        logger.warn('[users] 토큰 claims 를 읽지 못해 최소 권한으로 가정합니다', err);
        return undefined;
    }
}

// 사용자 조회
export const getUser = async (uid: string) => {
    try {
        const snap = await getDoc(doc(db, 'users', uid).withConverter(userConverter));
        return snap.exists() ? snap.data() : null;
    } catch (error) {
        captureError(error, { context: 'getUser', uid });
        throw error;
    }
};

// 사용자 생성
export const createUser = async (uid: string, data: Partial<User>) => {
    try {
        await setDoc(doc(db, 'users', uid), {
            ...data,
            createdAt: serverTimestamp(),
        });
    } catch (error) {
        captureError(error, { context: 'createUser', uid, data });
        throw error;
    }
};

// 기관 나가기 (사용자 문서 삭제 → onSnapshot이 감지 → 초대 코드 화면)
export const leaveOrganization = async (uid: string) => {
    try {
        await deleteDoc(doc(db, 'users', uid));
    localCache.invalidatePrefix('organizationMembers_');
    } catch (error) {
        captureError(error, { context: 'leaveOrganization', uid });
        throw error;
    }
};

// 사용자 정보 수정
export const updateUser = async (uid: string, data: Partial<User>) => {
    // updateUser의 경우 data의 일부 필드만 수정될 수 있으므로 Converter를 씌우지 않거나, 
    // updateDoc 파라미터로 그대로 사용하되 타입 제한을 Partial<User>로 제한합니다.
    try {
        await updateDoc(doc(db, 'users', uid), data);
    localCache.invalidatePrefix('organizationMembers_');
    } catch (error) {
        captureError(error, { context: 'updateUser', uid, data });
        throw error;
    }
};

// 기관 소속 직원 목록 조회
export const getOrganizationMembers = async (orgId: string) => {
    try {
        const cacheKey = `organizationMembers_${orgId}`;
        return await localCache.getOrFetch(cacheKey, async () => {
            const q = query(
                collection(db, 'users').withConverter(userConverter),
                where('organizationId', '==', orgId)
            );
            const snap = await getDocs(q);
            return snap.docs.map(d => d.data());
        }, 60000);
    } catch (error) {
        captureError(error, { context: 'getOrganizationMembers', orgId });
        throw error;
    }
};

/**
 * 현재 사용자가 **읽을 수 있는 방식으로** 기관 멤버 목록을 가져온다.
 *
 * - admin / superAdmin → `getOrganizationMembers`(users 직접 조회, 전체 필드)
 * - 그 외(관리자 메뉴를 위임받은 직원 등) → `listOrgMembers` callable 로 연락처를 뺀 로스터
 *
 * users 읽기는 규칙상 본인·기관 admin·superAdmin 뿐이라(2026-06-26 보안 조치),
 * 위임받은 직원이 관리자 화면을 열면 목록 조회 하나가 permission-denied 로 터지고
 * 그것이 화면 전체 페칭(Promise.all)을 무너뜨렸다. 담당자 이름·선택 목록이 없으면
 * 그 화면들은 애초에 쓸 수 없으므로, 규칙을 넓히는 대신 필드를 줄인 경로를 쓴다.
 *
 * 판정 근거는 users 문서가 아니라 **토큰 claims** 다 — 규칙이 보는 값과 같아야
 * "화면은 admin 인데 조회는 거부" 같은 어긋남이 생기지 않는다.
 */
export const getOrgMemberDirectory = async (orgId: string): Promise<User[]> => {
    const claimRole = await getClaimRole();
    if (claimRole === 'admin' || claimRole === 'superAdmin') {
        return await getOrganizationMembers(orgId);
    }

    try {
        // 접두사를 getOrganizationMembers 와 맞춰 둔다 — updateUser/leaveOrganization 의
        // invalidatePrefix('organizationMembers_') 한 줄이 두 경로를 모두 비우게 하기 위해서다.
        const cacheKey = `organizationMembers_directory_${orgId}`;
        return await localCache.getOrFetch(cacheKey, async () => {
            // 만료 토큰으로 거부되면(auth/id-token-expired — 시계가 밀린 기기, 2026-09-02 실사례)
            // 토큰을 갱신해 한 번 다시 부른다. 로그아웃과 겹친 거부는 아래 catch 가 취소로 처리한다.
            const res = await callWithTokenRefresh<{ orgId: string }, unknown>('listOrgMembers', { orgId });

            const payload: unknown = res.data;
            const raw = payload && typeof payload === 'object' && 'members' in payload
                ? payload.members
                : undefined;
            const list = Array.isArray(raw) ? raw : [];
            // 서버 응답도 외부 데이터 — safeParse 로 받고 깨진 항목은 버린다(렌더는 계속된다).
            return list.flatMap((item): User[] => {
                const parsed = orgMemberSummarySchema.safeParse(item);
                if (!parsed.success) return [];
                const m = parsed.data;
                return [{
                    id: m.id,
                    uid: m.uid,
                    name: m.name,
                    // 이 경로는 연락처를 싣지 않는다 — 표시하는 쪽이 빈 값을 다루도록 되어 있다.
                    email: '',
                    role: m.role,
                    organizationId: orgId,
                    status: m.status,
                    disabledAt: m.disabledAtMs ? new Date(m.disabledAtMs) : null,
                }];
            });
        }, 60000);
    } catch (error) {
        // 로그아웃과 겹쳐 끊긴 조회는 **오류가 아니라 예상된 취소**다.
        //
        // 화면을 보다가 로그아웃하면 이미 날아간 요청이 뒤늦게 거절된다(listOrgMembers 는
        // unauthenticated, Firestore 는 permission-denied). 이것을 logger.error 로 남기면
        // Sentry 에 'FirebaseError: 로그인이 필요합니다.' 가 계속 쌓여 진짜 실패가 묻힌다
        // (실제로 /login 이슈로 올라왔다). 콘솔에만 남기고 넘어간다 — logger.warn 도
        // Sentry(captureMessage)로 가므로 info 를 쓴다.
        const code = typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : '';
        const cancelledBySignOut = !auth.currentUser
            && (code.includes('unauthenticated') || code.includes('permission-denied'));
        if (cancelledBySignOut) {
            logger.info('[getOrgMemberDirectory] 로그아웃과 겹쳐 로스터 조회가 취소되었습니다.');
            return [];
        }

        // App Check 차단으로 거부된 것은 이 조회의 실패가 아니다 — 원인은 firebase.ts 가 차단으로
        // 바뀌는 순간 한 번 Sentry 에 올리고(`[AppCheck] 토큰 발급 실패`), 화면은 배너·안내 화면이
        // 알린다. 여기서 또 error 로 올리면 같은 사건이 'Unauthenticated' 이슈로 따로 쌓인다.
        if (isAppCheckBlocked()) {
            logger.info('[getOrgMemberDirectory] App Check 차단 상태라 로스터 조회가 거부되었습니다.');
            return [];
        }

        // **던지지 않는다.** 멤버 이름은 부가 정보이고, 이 조회가 실패했다고 화면 전체를
        // 죽이면 애초에 고치려던 장애(빈 화면 + 토스트 더미)를 그대로 재현하게 된다.
        // 소비처는 빈 목록을 이미 안전하게 다룬다 — 오늘 대시보드는 '나'/'타 직원' 으로
        // 폴백하고, 담당자 선택은 목록만 비는 대신 나머지 화면은 그대로 뜬다.
        //
        // 사용자 토스트(captureError) 대신 logger.error 로 Sentry 에만 남긴다 —
        // 함수 콜드스타트·네트워크 순단마다 '오류가 발생했습니다.' 를 띄우면 소음이 된다.
        // 실패는 캐시되지 않으므로(getOrFetch 는 거부된 fetch 를 저장하지 않는다)
        // 다음 진입에서 자연히 재시도된다.
        logger.error('[getOrgMemberDirectory] 기관 멤버 로스터 조회 실패 — 이름 없이 계속합니다.', error);
        return [];
    }
};

// 전체 기관별 유효 멤버 수 조회 (미활성 기관 판별용)
export const getOrgMemberCounts = async (organizationId: string): Promise<Record<string, number>> => {
    try {
        const q = query(
            collection(db, 'users'),
            where('organizationId', '==', organizationId)
        );
        const snap = await getCountFromServer(q);
        return {
            [organizationId]: snap.data().count
        };
    } catch (error) {
        captureError(error, { context: 'getOrgMemberCounts', organizationId });
        throw error;
    }
};

// 기관의 특정 역할을 가진 멤버 조회
export const getOrganizationMembersByRole = async (orgId: string, role: string) => {
    try {
        const q = query(
            collection(db, 'users').withConverter(userConverter),
            where('organizationId', '==', orgId),
            where('role', '==', role)
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ ...d.data(), id: d.id }));
    } catch (error) {
        captureError(error, { context: 'getOrganizationMembersByRole', orgId, role });
        throw error;
    }
};

