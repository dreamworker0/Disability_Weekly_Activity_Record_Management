import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// ─────────────────────────────────────────────
// 외부 의존성 Mock (import보다 반드시 위에)
// ─────────────────────────────────────────────

// onSnapshot 콜백을 테스트에서 직접 호출하기 위해 외부 변수로 캡처
type SnapCallback = (snap: object) => void;
type ErrCallback = (err: object) => void;

let captureUserCallback: SnapCallback = () => {};
let captureUserErrCallback: ErrCallback = () => {};
let captureOrgCallback: SnapCallback = () => {};
let onSnapshotCallCount = 0;

const mockUnsubscribeUser = vi.fn();
const mockUnsubscribeOrg = vi.fn();

vi.mock('firebase/firestore', () => ({
    // userSchema → common.ts(timestampSchema) 가 z.instanceof(Timestamp) 를 참조하므로 mock 에 포함
    Timestamp: class Timestamp { toDate() { return new Date(); } },
    // ⚠️ clearIndexedDbPersistence 를 여기에 다시 넣지 말 것.
    // 훅은 이제 lib/firebase 의 resetFirestoreCache(terminate → clear)를 쓴다.
    // 예전에는 이 목이 clear 를 무조건 resolve 시켜, 살아 있는 인스턴스에서는 항상
    // 실패한다는 사실을 테스트가 통째로 가리고 있었다.
    doc: vi.fn((_db, collection, _id) => ({ _collection: collection })),
    onSnapshot: vi.fn((docRef, callback, errCallback) => {
        onSnapshotCallCount++;
        const col = (docRef as { _collection: string })._collection;
        if (col === 'users') {
            captureUserCallback = callback as SnapCallback;
            captureUserErrCallback = (errCallback as ErrCallback) ?? (() => {});
            return mockUnsubscribeUser;
        }
        // organizations 감시
        captureOrgCallback = callback as SnapCallback;
        return mockUnsubscribeOrg;
    }),
}));

const mockResetFirestoreCache = vi.fn().mockResolvedValue(undefined);
vi.mock('../../lib/firebase', () => ({
    db: {},
    resetFirestoreCache: () => mockResetFirestoreCache(),
}));

const mockRefreshTokenSilently = vi.fn().mockResolvedValue(undefined);
const mockRefreshToken = vi.fn().mockResolvedValue(undefined);

vi.mock('../../lib/tokenRefresh', () => ({
    refreshTokenSilently: (...args: unknown[]) => mockRefreshTokenSilently(...args),
    refreshToken: (...args: unknown[]) => mockRefreshToken(...args),
}));

const mockLogout = vi.fn().mockResolvedValue(undefined);

vi.mock('../../lib/auth', () => ({
    logout: () => mockLogout(),
}));

vi.mock('../../lib/sentry', () => ({
    setSentryUser: vi.fn(),
}));

// ─────────────────────────────────────────────
// 테스트 대상 import (mock 선언 이후)
// ─────────────────────────────────────────────
import { useUserSync } from '../../hooks/auth/useUserSync';
import { reportAppCheckFailure, __resetAppCheckStatusForTest } from '../../lib/appCheckStatus';

// ─────────────────────────────────────────────
// 헬퍼: 가짜 Firebase 유저 생성
// ─────────────────────────────────────────────
function makeFirebaseUser(uid = 'test-uid', isAnonymous = false) {
    return {
        uid,
        email: `${uid}@test.com`,
        isAnonymous,
        getIdToken: vi.fn().mockResolvedValue('mock-token'),
    };
}

/** 가짜 Firestore 스냅샷 생성 */
function makeSnap(exists: boolean, data?: object, id = 'test-uid') {
    return {
        exists: () => exists,
        id,
        data: () => data ?? {},
    };
}

// ─────────────────────────────────────────────
// describe 그룹
// ─────────────────────────────────────────────

describe('useUserSync', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        onSnapshotCallCount = 0;
        captureUserCallback = () => {};
        captureUserErrCallback = () => {};
        captureOrgCallback = () => {};
        __resetAppCheckStatusForTest();
    });

    // ─────────────────────────────────
    // 1) 초기 상태
    // ─────────────────────────────────
    describe('초기 상태', () => {
        it('firebaseUser가 null이면 loading: false, userData: null을 반환한다', async () => {
            const { result } = renderHook(() => useUserSync(null));

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            expect(result.current.userData).toBeNull();
            expect(result.current.orgDeleted).toBe(false);
        });

        it('익명 사용자(isAnonymous: true)이면 loading: false, userData: null을 반환한다', async () => {
            const anonUser = makeFirebaseUser('anon-uid', true);
            const { result } = renderHook(() => useUserSync(anonUser as never));

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            expect(result.current.userData).toBeNull();
        });

        it('firebaseUser가 있으면 스냅샷 이벤트 도착 전까지 loading: true를 유지한다', async () => {
            const user = makeFirebaseUser();
            const { result } = renderHook(() => useUserSync(user as never));

            // 아직 captureUserCallback을 호출하지 않은 상태
            expect(result.current.loading).toBe(true);
        });
    });

    // ─────────────────────────────────
    // 2) 정상 유저 데이터 수신
    // ─────────────────────────────────
    describe('정상 유저 데이터 수신', () => {
        it('유저 문서가 존재하면 userData를 설정하고 loading: false가 된다', async () => {
            const user = makeFirebaseUser('uid-001');
            const { result } = renderHook(() => useUserSync(user as never));

            // Firestore 유저 스냅샷 이벤트 발생 (organizationId 없음 → 기관 감시 없음)
            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '홍길동', role: 'staff', organizationId: null }, 'uid-001')
                );
                // refreshTokenSilently가 resolve되도록 flush
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            expect(result.current.userData?.name).toBe('홍길동');
            expect(result.current.userData?.id).toBe('uid-001');
        });

        // 가입·복원 함수는 users 문서에 uid 필드를 저장하지 않는다. 비어 있으면 행위자를 토큰과
        // 대조하는 규칙(재직 상태 기록·활동기록 작성자)이 쓰기를 거부한다.
        it.each([
            ['uid 필드가 없어도', {}],
            ['uid 필드에 다른 값이 있어도', { uid: 'someone-else' }],
        ])('%s userData.uid 는 문서 ID 다', async (_label, extra) => {
            const user = makeFirebaseUser('uid-doc');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '김관리', role: 'admin', organizationId: null, ...extra }, 'uid-doc')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.userData?.uid).toBe('uid-doc');
        });

        it('organizationId가 있는 유저는 기관 감시 onSnapshot도 추가로 구독한다', async () => {
            const user = makeFirebaseUser('uid-002');
            const { result: _result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '김관리', role: 'admin', organizationId: 'org-xyz' }, 'uid-002')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            // users + organizations 두 번 구독
            await waitFor(() => {
                expect(onSnapshotCallCount).toBe(2);
            });
        });

        it('superAdmin은 organizationId가 있어도 기관 상태를 감시하지 않는다', async () => {
            const user = makeFirebaseUser('uid-super');
            renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '슈퍼어드민', role: 'superAdmin', organizationId: 'org-abc' }, 'uid-super')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            // users 1번만 구독 (organizations 미구독)
            await waitFor(() => {
                expect(onSnapshotCallCount).toBe(1);
            });
        });
    });

    // ─────────────────────────────────
    // 3) 유저 문서 없음
    // ─────────────────────────────────
    describe('유저 문서가 없는 경우', () => {
        it('exists()가 false이면 userData: null, loading: false를 반환한다', async () => {
            const user = makeFirebaseUser('ghost-uid');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(makeSnap(false));
            });

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            expect(result.current.userData).toBeNull();
        });
    });

    // ─────────────────────────────────
    // 4) 기관 삭제 감지
    // ─────────────────────────────────
    describe('기관 삭제(orgDeleted) 감지', () => {
        it('기관 문서가 존재하지 않으면 orgDeleted: true가 된다', async () => {
            const user = makeFirebaseUser('uid-003');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '이용자', role: 'staff', organizationId: 'org-deleted' }, 'uid-003')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await act(async () => {
                // 기관 문서 없음
                captureOrgCallback(makeSnap(false));
            });

            expect(result.current.orgDeleted).toBe(true);
        });

        it('기관 status가 "deleted"이면 orgDeleted: true가 된다', async () => {
            const user = makeFirebaseUser('uid-004');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '이용자2', role: 'staff', organizationId: 'org-soft-deleted' }, 'uid-004')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await act(async () => {
                captureOrgCallback(makeSnap(true, { status: 'deleted' }));
            });

            expect(result.current.orgDeleted).toBe(true);
        });

        it('기관 status가 "active"이면 orgDeleted: false를 유지한다', async () => {
            const user = makeFirebaseUser('uid-005');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '정상이용자', role: 'staff', organizationId: 'org-active' }, 'uid-005')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await act(async () => {
                captureOrgCallback(makeSnap(true, { status: 'active' }));
            });

            expect(result.current.orgDeleted).toBe(false);
        });
    });

    // ─────────────────────────────────
    // 5) uid 불일치 보호 (isUserMismatched)
    // ─────────────────────────────────
    describe('uid 변경 시 effectiveLoading 보호', () => {
        it('firebaseUser uid가 변경되면 새 데이터가 도착할 때까지 loading: true가 된다', async () => {
            const userA = makeFirebaseUser('uid-A');
            const userB = makeFirebaseUser('uid-B');

            const { result, rerender } = renderHook(
                ({ user }) => useUserSync(user as never),
                { initialProps: { user: userA } }
            );

            // A 유저 데이터 정착
            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: 'A유저', role: 'staff', organizationId: null }, 'uid-A')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            // B 유저로 교체 → isUserMismatched = true → effectiveLoading = true
            rerender({ user: userB });
            expect(result.current.loading).toBe(true);
        });
    });

    // ─────────────────────────────────
    // 6) 언마운트 시 구독 해제
    // ─────────────────────────────────
    describe('언마운트 시 정리(cleanup)', () => {
        it('언마운트 시 유저 onSnapshot 구독이 해제된다', async () => {
            const user = makeFirebaseUser('uid-cleanup');
            const { unmount } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserCallback(
                    makeSnap(true, { name: '정리테스트', role: 'staff', organizationId: null }, 'uid-cleanup')
                );
                await mockRefreshTokenSilently.mock.results[0]?.value;
            });

            unmount();

            expect(mockUnsubscribeUser).toHaveBeenCalled();
        });

        it('언마운트 시 firebaseUser가 null이면 구독 해제를 호출하지 않는다', () => {
            const { unmount } = renderHook(() => useUserSync(null));
            unmount();

            expect(mockUnsubscribeUser).not.toHaveBeenCalled();
        });
    });

    // ─────────────────────────────────
    // 7) permission-denied 에러 처리
    // ─────────────────────────────────
    describe('permission-denied 에러 처리', () => {
        it('permission-denied 에러 발생 시 refreshToken 호출 후 재시도한다', async () => {
            const user = makeFirebaseUser('uid-retry');
            renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserErrCallback({ code: 'permission-denied' });
                await mockRefreshToken.mock.results[0]?.value;
            });

            expect(mockRefreshToken).toHaveBeenCalled();
        });

        it('permission-denied가 아닌 에러는 재시도 없이 userData: null로 처리된다', async () => {
            const user = makeFirebaseUser('uid-err');
            const { result } = renderHook(() => useUserSync(user as never));

            await act(async () => {
                captureUserErrCallback({ code: 'unavailable' });
            });

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            expect(result.current.userData).toBeNull();
            expect(mockRefreshToken).not.toHaveBeenCalled();
        });

        /** 권한 오류 재시도(1s→2s 백오프)를 소진시켜 자동 복구 분기까지 몰고 간다. */
        const driveToForceRecovery = async () => {
            const user = makeFirebaseUser('uid-exhausted');
            renderHook(() => useUserSync(user as never));
            // 1회차(retryCount=0) → 토큰 갱신 후 1s 뒤 재구독
            await act(async () => {
                captureUserErrCallback({ code: 'permission-denied' });
                await vi.advanceTimersByTimeAsync(1000);
            });
            // 2회차(retryCount=1) → 2s 뒤 재구독
            await act(async () => {
                captureUserErrCallback({ code: 'permission-denied' });
                await vi.advanceTimersByTimeAsync(2000);
            });
            // 3회차(retryCount=2) → 재시도 소진 → 자동 복구
            await act(async () => {
                captureUserErrCallback({ code: 'permission-denied' });
                await vi.advanceTimersByTimeAsync(0);
            });
        };

        /** window.location.reload 를 스텁하고 가짜 타이머를 켠 뒤 fn 실행. 항상 원복한다. */
        const withReloadStub = async (fn: (reload: () => void) => Promise<void>) => {
            const reload = vi.fn();
            const originalLocation = window.location;
            Object.defineProperty(window, 'location', {
                configurable: true,
                value: { ...originalLocation, reload },
            });
            // 재시도는 1s → 2s 백오프로 스케줄된다. 실제 타이머로는 소진 분기에 닿지 못한다.
            vi.useFakeTimers();
            try {
                await fn(reload);
            } finally {
                vi.useRealTimers();
                Object.defineProperty(window, 'location', {
                    configurable: true,
                    value: originalLocation,
                });
            }
        };

        it('재시도가 소진되면 로그아웃 → 캐시 비우기 → 새로고침 순으로 복구한다', async () => {
            // 순서가 핵심이다. resetFirestoreCache 는 terminate() 로 Firestore 를 앱 전역에서
            // 내리므로, 로그아웃으로 앱 트리를 먼저 정리하지 않으면 다른 화면의 onSnapshot 들이
            // "Firestore shutting down" 으로 터진다(2026-08-09 /invite 사고).
            await withReloadStub(async (reload) => {
                await driveToForceRecovery();

                expect(mockLogout).toHaveBeenCalled();
                expect(mockResetFirestoreCache).toHaveBeenCalled();
                expect(reload).toHaveBeenCalled();

                // logout 이 resetFirestoreCache 보다 먼저 불려야 한다
                expect(mockLogout.mock.invocationCallOrder[0])
                    .toBeLessThan(mockResetFirestoreCache.mock.invocationCallOrder[0]);
            });
        });

        it('로그아웃이 실패해도 새로고침은 반드시 실행된다', async () => {
            // 회귀 방지: 예전에는 finally 안에서 await logout() 이 던지면 reload 가 통째로
            // 건너뛰어져, 사용자가 종료된 Firestore 인스턴스를 안은 페이지에 갇혔다.
            mockLogout.mockRejectedValueOnce(new Error('signOut 실패'));

            await withReloadStub(async (reload) => {
                await driveToForceRecovery();

                expect(mockLogout).toHaveBeenCalled();
                expect(reload).toHaveBeenCalled();
            });
        });
    });

    // ─────────────────────────────────
    // 8) App Check 차단 (2026-10-05, Sentry 91de4c6a)
    // ─────────────────────────────────
    // 브라우저가 App Check 토큰을 못 받으면 모든 Firestore 요청이 거부된다. ID 토큰 갱신으로는
    // 풀리지 않고, 자동 복구(로그아웃 + 캐시 삭제)는 계정에 문제없는 사용자를 내쫓기만 한다.
    describe('App Check 차단 상태의 거부', () => {
        // ⚠️ 콜백은 렌더 **직후 지역 변수로 고정**한다. 앞 테스트들이 실제 타이머로 예약한 재구독
        //    (1s 백오프)이 늦게 터지면 공유 변수 captureUser*Callback 을 옛 훅의 것으로 덮어써,
        //    스냅샷이 엉뚱한 훅으로 가 간헐적으로 실패했다(부하 시 10s 타임아웃).
        it('토큰 갱신·재시도·자동 복구 없이 멈춘다', async () => {
            reportAppCheckFailure('appCheck/fetch-status-error');
            const user = makeFirebaseUser('uid-appcheck');
            const { result } = renderHook(() => useUserSync(user as never));
            const onError = captureUserErrCallback;
            const subscribedCount = onSnapshotCallCount;

            await act(async () => {
                onError({ code: 'permission-denied' });
            });

            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.userData).toBeNull();
            expect(mockRefreshToken).not.toHaveBeenCalled();
            expect(mockLogout).not.toHaveBeenCalled();
            expect(mockResetFirestoreCache).not.toHaveBeenCalled();
            expect(onSnapshotCallCount).toBe(subscribedCount);   // 재구독하지 않는다
        });

        it('캐시로 이미 받은 사용자 정보는 지우지 않는다 — 화면은 배너와 함께 계속 보인다', async () => {
            const user = makeFirebaseUser('uid-appcheck-cached');
            const { result } = renderHook(() => useUserSync(user as never));
            const onSnap = captureUserCallback;
            const onError = captureUserErrCallback;

            await act(async () => {
                onSnap(makeSnap(true, { name: '직원', role: 'employee' }, 'uid-appcheck-cached'));
                await mockRefreshTokenSilently.mock.results.at(-1)?.value;
            });
            await waitFor(() => expect(result.current.userData).not.toBeNull());

            reportAppCheckFailure('appCheck/fetch-status-error');
            await act(async () => {
                onError({ code: 'permission-denied' });
            });

            expect(result.current.userData?.name).toBe('직원');
            expect(mockLogout).not.toHaveBeenCalled();
        });
    });
});
