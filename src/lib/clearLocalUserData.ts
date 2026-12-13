/**
 * 로그아웃 시 브라우저에 남은 업무 자료를 지운다 (보안 점검 6번).
 *
 * 기관 공용 PC 에서 로그아웃한 뒤 다음 사람이 개발자 도구를 열면, 로그인 없이 이용자 이름·
 * 활동기록·특이사항·첨부 사진을 볼 수 있었다. 자료가 남는 곳은 세 군데다.
 *  1. Firestore 오프라인 캐시(IndexedDB) — firebase.ts 의 persistentLocalCache
 *  2. 월별 기록 캐시(IndexedDB 'month-delta-cache') — monthCache.ts
 *  3. 서비스워커의 사진 캐시(Cache Storage 'firebase-storage') — sw.ts
 *
 * ⚠️ resetFirestoreCache 는 Firestore 를 앱 전역에서 내린다. 호출한 뒤에는 반드시 페이지를
 *    새로 불러와야 한다(logout 이 곧바로 로그인 화면으로 이동한다).
 * 각 단계는 실패해도 다음 단계를 막지 않는다 — 로그아웃 자체가 멈추면 안 된다.
 */
import { resetFirestoreCache } from './firebase';
import { clearAllMonths } from './monthCache';
import { logger } from './logger';

/** sw.ts 의 Firebase Storage 캐시 이름과 같아야 한다 */
export const STORAGE_CACHE_NAME = 'firebase-storage';

export async function clearLocalUserData(): Promise<void> {
    await clearAllMonths();
    try {
        if (typeof caches !== 'undefined') await caches.delete(STORAGE_CACHE_NAME);
    } catch (err) {
        logger.info('[Logout] 사진 캐시 삭제 실패:', err);
    }
    try {
        await resetFirestoreCache();
    } catch (err) {
        // 다른 탭이 같은 캐시를 쓰고 있으면 비우지 못한다(failed-precondition). 그 탭이 닫힐 때까지
        // 남지만 로그아웃은 계속한다.
        logger.info('[Logout] Firestore 캐시 비우기 실패:', err);
    }
}
