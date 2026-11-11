import { describe, expect, it } from 'vitest';
import { selectActiveOrgs } from '../../hooks/useOrgManagement';

/**
 * 슈퍼관리자 기관 관리 — 활성 기관 최신순 정렬.
 *
 * organizationSchema 를 거친 createdAt 은 Date 인데, 예전 정렬은 Timestamp 로 단언해 .toDate() 를
 * 불렀다. Date 에는 그 메서드가 없어 모든 기관이 0 으로 계산됐고, 정렬이 조용히 작동하지 않았다.
 */
describe('selectActiveOrgs', () => {
  const orgs = [
    { id: 'old', createdAt: new Date('2026-01-10') },
    { id: 'new', createdAt: new Date('2026-09-01') },
    { id: 'mid', createdAt: new Date('2026-05-05') },
    { id: 'empty', createdAt: new Date('2026-10-01') },
  ];
  const members = { old: 3, new: 1, mid: 2, empty: 0 };

  it('직원이 있는 기관만, 생성일(Date) 최신순으로 고른다', () => {
    expect(selectActiveOrgs(orgs, members).map(o => o.id)).toEqual(['new', 'mid', 'old']);
  });

  it('Firestore Timestamp 모양도 받는다', () => {
    const ts = (iso: string) => ({ toDate: () => new Date(iso) });
    const mixed = [
      { id: 'a', createdAt: ts('2026-02-01') },
      { id: 'b', createdAt: new Date('2026-03-01') },
    ];
    expect(selectActiveOrgs(mixed, { a: 1, b: 1 }).map(o => o.id)).toEqual(['b', 'a']);
  });

  it('생성일이 없는 기관은 맨 뒤로 간다', () => {
    const withMissing = [
      { id: 'none', createdAt: undefined },
      { id: 'dated', createdAt: new Date('2026-01-01') },
    ];
    expect(selectActiveOrgs(withMissing, { none: 1, dated: 1 }).map(o => o.id)).toEqual(['dated', 'none']);
  });
});
