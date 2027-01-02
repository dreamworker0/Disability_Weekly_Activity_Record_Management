import { useState, useEffect, useRef } from 'react';
import { doc, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { db, resetFirestoreCache } from '../../lib/firebase';
import { refreshTokenSilently, refreshToken } from '../../lib/tokenRefresh';
import { logout } from '../../lib/auth';
import { setSentryUser } from '../../lib/sentry';
import { userSchema } from '../../schemas/user';
import type { User as UserDoc } from '../../types/user';
import { User as FirebaseUser } from 'firebase/auth';
import { logger } from '../../lib/logger';
import { isAppCheckBlocked } from '../../lib/appCheckStatus';

export function useUserSync(firebaseUser: FirebaseUser | null) {
    const [userData, setUserData] = useState<UserDoc | null>(null);
    const [orgDeleted, setOrgDeleted] = useState(false);
    const [loading, setLoading] = useState(true);

    // Custom Claims 토큰 갱신을 위한 이전 role/orgId 추적
    const prevClaimsRef = useRef<{ role?: string; orgId?: string }>({});

    // firebaseUser가 변경되었지만 아직 useEffect가 실행되지 않은 찰나의 순간을 감지
    const prevUserUid = useRef<string | null>(null);
    // 현재 렌더링 중인 사용자 UID와 useEffect가 마지막으로 처리한 UID가 다르면 일시적 로딩 중으로 간주
    const isUserMismatched = prevUserUid.current !== (firebaseUser?.uid || null);

    useEffect(() => {
        prevUserUid.current = firebaseUser?.uid || null;
        
        if (!firebaseUser || firebaseUser.isAnonymous) {
             
            setUserData(null);
             
            setOrgDeleted(false);
             
            setLoading(false);
            setSentryUser(null); // 로그아웃 시 Sentry 컨텍스트 해제
            return;
        }

         
        setLoading(true);

        let unsubscribeUser: Unsubscribe | null = null;
        let unsubscribeOrg: Unsubscribe | null = null;
        let cancelled = false;
        // 재시도 타이머를 추적해 cleanup(로그아웃/언마운트) 시 모두 취소한다.
        // 그렇지 않으면 좀비 타이머가 만료되며 옛 사용자로 재구독해 권한 에러가 무한 반복된다.
        const retryTimers = new Set<ReturnType<typeof setTimeout>>();
        const scheduleRetry = (fn: () => void, ms: number) => {
            const timer = setTimeout(() => {
                retryTimers.delete(timer);
                if (!cancelled) fn();
            }, ms);
            retryTimers.add(timer);
        };

        /**
         * 권한 오류가 반복될 때의 자동 복구. 순서가 중요하다.
         *
         * resetFirestoreCache() 는 terminate() 로 Firestore 를 **앱 전역에서** 내린다.
         * 이 훅의 구독만 해제하고 호출하면, 다른 화면에 살아 있는 onSnapshot 들이
         * "Firestore shutting down" 으로 터진다(실제 사고: /invite 의 구독).
         * 그래서 로그아웃으로 앱 트리를 먼저 정리한 뒤 마지막에 캐시를 비운다.
         */
        const handleForceRecovery = async () => {
            if (unsubscribeUser) { unsubscribeUser(); unsubscribeUser = null; }
            if (unsubscribeOrg) { unsubscribeOrg(); unsubscribeOrg = null; }

            // 1) 먼저 로그아웃 — Firestore 가 살아 있어야 감사 기록·signOut 이 정상 동작하고,
            //    AuthProvider 가 내려가며 나머지 구독도 함께 해제된다.
            try {
                await logout();
            } catch (logoutErr) {
                // 로그아웃 실패가 아래 새로고침을 막으면 안 된다 — 죽은 인스턴스를 안은 채
                // 페이지에 남는 것이 최악이다.
                console.warn('[Auth] 자동 복구 중 로그아웃 실패:', logoutErr);
            }

            // 2) 그다음에야 캐시 초기화(terminate → clear). 실패해도 계속 진행한다.
            try {
                await resetFirestoreCache();
                console.info('[Auth] Firestore 로컬 캐시(IndexedDB) 비우기 완료');
            } catch (clearErr) {
                console.warn('[Auth] Firestore 캐시 비우기 실패:', clearErr);
            }

            // 3) 어떤 경우에도 도달해야 한다 — terminate 된 인스턴스는 새로고침으로만 되살아난다.
            if (typeof window !== 'undefined') window.location.reload();
        };

        const startUserWatch = (retryCount = 0) => {
            if (cancelled) return;
            unsubscribeUser = onSnapshot(
                doc(db, 'users', firebaseUser.uid),
                (docSnap) => {
                    if (docSnap.exists()) {
                        // 인증 핵심 문서 — safeParse 로 안전 바인딩(role/status 등 폴백).
                        // 단, createdAt 의 Timestamp 는 아래 신규가입 판정에 쓰이므로 원본을 따로 보존한다.
                        const raw = docSnap.data();
                        const parsed = userSchema.safeParse({ id: docSnap.id, ...raw });
                        // uid 는 **문서 ID 로 채운다.** users 문서를 만드는 경로(joinOrganization·restoreUser)는
                        // uid 필드를 저장하지 않으므로, 문서 값을 그대로 쓰면 로그인 사용자의 uid 가 비어
                        // 행위자를 토큰과 대조하는 규칙(employeeStatusLogs.changedByUid·activityRecords.createdBy
                        // 등)이 쓰기를 거부한다. 맨 뒤에 두어 문서에 다른 값이 있어도 문서 ID 가 이긴다.
                        const data: UserDoc = {
                            ...(parsed.success
                                ? { ...parsed.data, createdAt: raw.createdAt }
                                : { id: docSnap.id, ...raw }),
                            uid: docSnap.id,
                        } as UserDoc;
                        setUserData(data);
                        
                        // Sentry 사용자 컨텍스트 설정 (에러 추적 시 역할/기관 파악)
                        // 이메일은 의도적으로 보내지 않는다 — setSentryUser 주석 참고
                        setSentryUser({
                            uid: firebaseUser.uid,
                            role: data.role,
                            organizationId: data.organizationId || ''
                        });

                        // Custom Claims 토큰 갱신: 초기 로드 또는 role/orgId 변경 시 강제 갱신
                        const prev = prevClaimsRef.current;
                        const isInitialLoad = prev.role === undefined;
                        const isClaimsChanged = !isInitialLoad && (prev.role !== data.role || prev.orgId !== data.organizationId);
                        prevClaimsRef.current = { role: data.role, orgId: data.organizationId || undefined };

                        const finishLoading = () => {
                            // 기관 상태 실시간 감시 (soft delete 감지)
                            if (data.organizationId && data.role !== 'superAdmin') {
                                if (unsubscribeOrg) unsubscribeOrg();

                                const startOrgWatch = (orgRetryCount = 0) => {
                                    if (cancelled) return;
                                    unsubscribeOrg = onSnapshot(
                                        doc(db, 'organizations', data.organizationId!),
                                        (orgSnap) => {
                                            if (orgSnap.exists()) {
                                                setOrgDeleted(orgSnap.data().status === 'deleted');
                                            } else {
                                                setOrgDeleted(true);
                                            }
                                        },
                                        (err) => {
                                            const errCode = (err as { code?: string })?.code;
                                            // App Check 차단이면 재시도·자동 복구가 무의미하다(위 사용자 감시와 같은 이유).
                                            if (isAppCheckBlocked()) {
                                                console.warn('[Auth] 기관 상태 감시 거부 — App Check 차단 상태라 복구를 시도하지 않습니다.', errCode);
                                                return;
                                            }
                                            if (errCode === 'permission-denied' && orgRetryCount < 2) {
                                                // 낡은 토큰일 수 있음 → 조용히 토큰 갱신 후 재시도
                                                if (unsubscribeOrg) { unsubscribeOrg(); unsubscribeOrg = null; }
                                                const waitMs = 1000 * 2 ** orgRetryCount;
                                                refreshToken(firebaseUser)
                                                    .catch(() => {}) // 토큰 갱신 실패해도 재시도
                                                    .then(() => scheduleRetry(() => startOrgWatch(orgRetryCount + 1), waitMs));
                                            } else if (errCode === 'permission-denied') {
                                                console.warn('[Auth] 기관 상태 감시 — 재시도 소진, 자동 복구(캐시 비우기) 진행');
                                                handleForceRecovery();
                                            } else {
                                                logger.error('기관 상태 감시 실패:', err);
                                            }
                                        }
                                    );
                                };

                                const createdAt = data.createdAt;
                                const createdMillis = (createdAt && typeof createdAt === 'object' && 'toMillis' in createdAt)
                                    ? (createdAt as { toMillis: () => number }).toMillis()
                                    : (createdAt instanceof Date ? createdAt.getTime() : 0);

                                const isNewlyCreated = createdMillis > 0 && (Date.now() - createdMillis) < 5000;

                                if (isNewlyCreated) {
                                    scheduleRetry(() => startOrgWatch(), 500);
                                } else {
                                    startOrgWatch();
                                }
                            }
                            setLoading(false);
                        };

                        if (isInitialLoad || isClaimsChanged) {
                            if (isInitialLoad) {
                                // 초기 로드: 토큰 갱신 완료 후 loading 해제 (재시도 포함)
                                refreshTokenSilently(firebaseUser)
                                    .finally(() => { finishLoading(); });
                            } else {
                                // 이후 변경: fire-and-forget + 즉시 loading 해제
                                refreshTokenSilently(firebaseUser);
                                finishLoading();
                            }
                        } else {
                            finishLoading();
                        }
                    } else {
                        // 사용자 문서가 없거나 삭제됨
                        if (unsubscribeOrg) { unsubscribeOrg(); unsubscribeOrg = null; }
                        setUserData(null);
                        setOrgDeleted(false);
                        setLoading(false);
                    }
                },
                (err: { code?: string }) => {
                    if (isAppCheckBlocked()) {
                        // App Check 차단으로 거부된 것이다 — 토큰 갱신·재시도로는 풀리지 않고, 아래의
                        // 자동 복구(로그아웃 + 오프라인 캐시 삭제)는 계정에 문제가 없는 사용자를 내쫓기만
                        // 한다. 멈추고 안내 UI 에 맡긴다(lib/appCheckStatus.ts).
                        // 캐시로 이미 받은 userData 는 **지우지 않는다** — 캐시 화면은 계속 보이고
                        // AppCheckBlockedBanner 가 원인을 알린다. 받은 적이 없으면 null 그대로라
                        // AuthGuard 가 AppCheckBlockedScreen 을 띄운다.
                        console.warn('[Auth] 사용자 데이터 접근 거부 — App Check 차단 상태라 복구를 시도하지 않습니다.', err?.code);
                        setLoading(false);
                        return;
                    }
                    if (err?.code === 'permission-denied' && retryCount < 2) {
                        // 캐시된 세션의 낡은 토큰일 수 있음 → 토큰 갱신 후 재시도
                        console.debug(`[Auth] 사용자 데이터 접근 권한 없음 — 토큰 갱신 후 재시도 (${retryCount + 1}/2)`);
                        if (unsubscribeUser) { unsubscribeUser(); unsubscribeUser = null; }
                        const waitMs = 1000 * 2 ** retryCount;
                        refreshToken(firebaseUser)
                            .then(() => { scheduleRetry(() => startUserWatch(retryCount + 1), waitMs); })
                            .catch(() => {
                                // 토큰 갱신 실패해도 재시도
                                scheduleRetry(() => startUserWatch(retryCount + 1), waitMs);
                            });
                    } else if (err?.code === 'permission-denied') {
                        // 재시도 소진 → 자동 복구 진행
                        console.warn('[Auth] 사용자 데이터 접근 — 재시도 소진, 자동 복구(캐시 비우기) 진행');
                        setUserData(null);
                        setLoading(false);
                        handleForceRecovery();
                    } else {
                        logger.error('사용자 데이터 실시간 감시 실패:', err);
                        setUserData(null);
                        setLoading(false);
                    }
                }
            );
        };

        startUserWatch();

        return () => {
            cancelled = true;
            retryTimers.forEach(clearTimeout);
            retryTimers.clear();
            if (unsubscribeUser) unsubscribeUser();
            if (unsubscribeOrg) unsubscribeOrg();
        };
    }, [firebaseUser]);

    const effectiveLoading = loading || isUserMismatched;

    return { userData, orgDeleted, loading: effectiveLoading };
}
