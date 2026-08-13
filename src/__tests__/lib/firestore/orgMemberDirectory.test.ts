/**
 * getOrgMemberDirectory — 권한별 멤버 목록 조회 경로 테스트.
 *
 * ## 회귀 배경
 * `users` 읽기는 본인·기관 admin·superAdmin 으로 좁혀져 있는데(firestore.rules),
 * 관리자 메뉴를 **위임받은 직원**이 여는 활동계획·활동기록·반별 매칭 화면이
 * users 전체 조회를 그대로 호출하고 있었다. 직원 세션에서 permission-denied 가 나고,
 * 그 하나가 fetchMonthlyOrgData 의 Promise.all 을 무너뜨려 화면 전체가 빈 채로 떴다.
 *
 * 그래서 여기서 지켜야 하는 것은 두 가지다:
 *  1. 직원 토큰이면 users 를 **직접 읽지 않는다** (읽는 순간 다시 그 장애다)
 *  2. 판정 근거는 users 문서가 아니라 **토큰 claims** — 규칙이 보는 값과 같아야 한다
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getIdTokenResult = vi.fn();
const currentUser: { getIdTokenResult: typeof getIdTokenResult } | null = { getIdTokenResult };
const getDocs = vi.fn();
const callable = vi.fn();

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: { get currentUser() { return currentUser; } },
  firebaseFunctions: {},
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase/firestore');
  return {
    ...actual,
    collection: vi.fn(() => ({ withConverter: vi.fn(() => ({})) })),
    query: vi.fn(() => ({})),
    where: vi.fn(() => ({})),
    getDocs: (...args: unknown[]) => getDocs(...args),
  };
});

vi.mock('firebase/functions', () => ({
  httpsCallable: () => (data: unknown) => callable(data),
}));

vi.mock('@/lib/sentry', () => ({ captureError: vi.fn() }));

import { getOrgMemberDirectory } from '@/lib/firestore/users';
import { localCache } from '@/lib/localCache';

const ORG = 'org-1';

/** claims.role 을 가진 로그인 세션을 흉내낸다. */
function signedInAs(role: string | undefined) {
  getIdTokenResult.mockResolvedValue({ claims: role === undefined ? {} : { role } });
}

beforeEach(() => {
  vi.clearAllMocks();
  // 모듈 캐시가 케이스 간에 새지 않게 한다 (두 경로가 같은 접두사를 공유한다).
  localCache.invalidatePrefix('organizationMembers_');
});

describe('getOrgMemberDirectory', () => {
  it('admin claims 면 users 를 직접 읽는다 (전체 필드 유지)', async () => {
    signedInAs('admin');
    getDocs.mockResolvedValue({
      docs: [{ data: () => ({ id: 'u1', name: '김관리', email: 'a@b.com', role: 'admin' }) }],
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(getDocs).toHaveBeenCalledTimes(1);
    expect(callable).not.toHaveBeenCalled();
    expect(members[0].email).toBe('a@b.com');
  });

  it('직원 claims 면 users 를 읽지 않고 callable 로스터를 쓴다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({
      data: { members: [{ id: 'u2', uid: 'u2', name: '고관옥', role: 'employee', status: 'active', disabledAtMs: null }] },
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(getDocs).not.toHaveBeenCalled();
    expect(callable).toHaveBeenCalledWith({ orgId: ORG });
    expect(members).toEqual([
      expect.objectContaining({ id: 'u2', uid: 'u2', name: '고관옥', role: 'employee', email: '' }),
    ]);
  });

  it('claims 를 못 읽으면 가장 좁은 권한으로 가정한다 (users 직접 조회 금지)', async () => {
    signedInAs(undefined);
    callable.mockResolvedValue({ data: { members: [] } });

    await getOrgMemberDirectory(ORG);

    expect(getDocs).not.toHaveBeenCalled();
    expect(callable).toHaveBeenCalled();
  });

  it('비활성 시각을 Date 로 되돌린다 (재직자 필터가 쓰는 값)', async () => {
    signedInAs('employee');
    const ms = Date.UTC(2026, 4, 1);
    callable.mockResolvedValue({
      data: { members: [{ id: 'u3', name: '퇴사자', role: 'employee', status: 'resigned', disabledAtMs: ms }] },
    });

    const [member] = await getOrgMemberDirectory(ORG);

    expect(member.disabledAt).toEqual(new Date(ms));
  });

  it('응답이 깨져도 렌더를 막지 않는다 — 파싱 실패 항목만 버린다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({
      data: { members: [null, { id: 'u4', name: '정상', role: 'employee' }] },
    });

    const members = await getOrgMemberDirectory(ORG);

    expect(members).toHaveLength(1);
    expect(members[0].name).toBe('정상');
  });

  it('members 가 아예 없는 응답이면 빈 배열이다', async () => {
    signedInAs('employee');
    callable.mockResolvedValue({ data: {} });

    await expect(getOrgMemberDirectory(ORG)).resolves.toEqual([]);
  });
});
