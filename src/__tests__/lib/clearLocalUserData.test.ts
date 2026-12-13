/**
 * 로그아웃 시 브라우저 저장 자료 정리 (보안 점검 6번).
 * 세 저장소를 모두 비우고, 한 곳이 실패해도 나머지는 계속 비운다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockReset = vi.fn();
const mockClearMonths = vi.fn();
vi.mock('../../lib/firebase', () => ({ resetFirestoreCache: () => mockReset() }));
vi.mock('../../lib/monthCache', () => ({ clearAllMonths: () => mockClearMonths() }));

import { clearLocalUserData, STORAGE_CACHE_NAME } from '../../lib/clearLocalUserData';

const cachesDelete = vi.fn();

beforeEach(() => {
  mockReset.mockReset().mockResolvedValue(undefined);
  mockClearMonths.mockReset().mockResolvedValue(undefined);
  cachesDelete.mockReset().mockResolvedValue(true);
  vi.stubGlobal('caches', { delete: cachesDelete });
});

describe('clearLocalUserData', () => {
  it('월별 캐시·사진 캐시·Firestore 캐시를 모두 비운다', async () => {
    await clearLocalUserData();

    expect(mockClearMonths).toHaveBeenCalledTimes(1);
    expect(cachesDelete).toHaveBeenCalledWith(STORAGE_CACHE_NAME);
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it('사진 캐시 삭제가 실패해도 Firestore 캐시는 비운다', async () => {
    cachesDelete.mockRejectedValue(new Error('denied'));

    await expect(clearLocalUserData()).resolves.toBeUndefined();
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it('다른 탭 때문에 Firestore 캐시를 못 비워도 던지지 않는다', async () => {
    mockReset.mockRejectedValue(Object.assign(new Error('busy'), { code: 'failed-precondition' }));

    await expect(clearLocalUserData()).resolves.toBeUndefined();
  });

  it('사진 캐시 이름이 서비스워커(sw.ts)의 이름과 같다', async () => {
    const { readFileSync } = await import('node:fs');
    const sw = readFileSync('src/sw.ts', 'utf-8');
    expect(sw).toContain(`cacheName: '${STORAGE_CACHE_NAME}'`);
  });
});
