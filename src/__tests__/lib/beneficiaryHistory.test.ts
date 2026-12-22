/**
 * 당사자 변경 이력을 쓰는 규칙 — 이력 없이 등록된 당사자의 배정시간을 바꿔도 지난달 계산이
 * 바뀌지 않아야 한다. 조회(`getBeneficiaryHoursForMonth`)와 묶어서 결과로 확인한다.
 */
import { describe, expect, it } from 'vitest';
import {
  appendBeneficiaryHistory,
  BASELINE_HISTORY_REASON,
  createInitialHistory,
} from '../../lib/beneficiaryHistory';
import { getBeneficiaryHoursForMonth } from '../../lib/beneficiaryUtils';
import type { Beneficiary, BeneficiaryHistory } from '../../types/beneficiary';

const ben = (partial: Partial<Beneficiary> = {}): Beneficiary => ({
  id: 'b1', orgId: 'org', name: '홍길동', birthDate: '1990-01-01', gender: '남',
  allottedHours: 132, cityHours: null, disabilityType: '지적', isActive: true,
  registrationDate: '2026-03-02', createdAt: '2026-05-10T00:00:00Z', updatedAt: '', history: [],
  ...partial,
});

const item = (appliedYearMonth: string, partial: Partial<BeneficiaryHistory> = {}): BeneficiaryHistory => ({
  appliedYearMonth, allottedHours: 176, cityHours: null, cityGroupType: null,
  isActive: true, updatedAt: '2026-12-22T00:00:00Z', reason: '변경', ...partial,
});

/** 저장 후의 문서 — 최상위 필드도 새 값으로 바뀐다 */
const saved = (original: Beneficiary, i: BeneficiaryHistory, nextRegistrationDate?: string): Beneficiary => ({
  ...original,
  allottedHours: i.allottedHours,
  cityHours: i.cityHours,
  cityGroupType: i.cityGroupType,
  isActive: i.isActive,
  registrationDate: nextRegistrationDate ?? original.registrationDate,
  history: appendBeneficiaryHistory(original, i, nextRegistrationDate),
});

const hours = (b: Beneficiary, ym: string) => getBeneficiaryHoursForMonth(b, ym).allottedHours;

describe('appendBeneficiaryHistory', () => {
  it.each([['빈 배열', []], ['필드 없음', undefined]])(
    '이력이 없던 당사자(%s)의 지난달 배정시간을 보존한다',
    (_label, history) => {
      const after = saved(ben({ history }), item('2026-12'));
      expect(hours(after, '2026-03')).toBe(132);
      expect(hours(after, '2026-11')).toBe(132);
      expect(hours(after, '2026-12')).toBe(176);
      expect(after.history).toHaveLength(2);
      expect(after.history?.[0]).toMatchObject({ appliedYearMonth: '2026-03', reason: BASELINE_HISTORY_REASON });
    },
  );

  it('적용 연월이 미래면 이번 달까지는 변경 전 값이다', () => {
    const after = saved(ben(), item('2027-01'));
    expect(hours(after, '2026-12')).toBe(132);
    expect(hours(after, '2027-01')).toBe(176);
  });

  it('지난달의 시비 시간과 그룹형태도 보존한다', () => {
    const original = ben({ cityHours: 44, cityGroupType: '2인 그룹' });
    const after = saved(original, item('2026-12'));
    expect(getBeneficiaryHoursForMonth(after, '2026-11')).toMatchObject({ cityHours: 44, cityGroupType: '2인 그룹' });
    expect(getBeneficiaryHoursForMonth(after, '2026-12')).toMatchObject({ cityHours: null, cityGroupType: null });
  });

  it('시비를 처음 신청해도 지난달에는 그룹형태가 생기지 않는다', () => {
    const after = saved(ben(), item('2026-12', { cityHours: 44, cityGroupType: '2인 그룹' }));
    expect(getBeneficiaryHoursForMonth(after, '2026-11')).toMatchObject({ cityHours: null, cityGroupType: null });
    expect(getBeneficiaryHoursForMonth(after, '2026-12')).toMatchObject({ cityHours: 44, cityGroupType: '2인 그룹' });
  });

  it('시비는 있는데 그룹형태만 빠진 당사자는 나중에 지정한 값을 이어받는다', () => {
    const history = appendBeneficiaryHistory(ben({ cityHours: 44, cityGroupType: null }), item('2026-12'));
    expect(history[0]).not.toHaveProperty('cityGroupType');
  });

  it('종결된 당사자를 이용 재개해도 종결 전 기간은 이용 중으로 남는다', () => {
    const closed = ben({ isActive: false, terminationDate: '2026-06-30' });
    expect(appendBeneficiaryHistory(closed, item('2026-12'))[0].isActive).toBe(true);
    // 종결일자가 없는 옛 비활성 문서는 근거가 없으므로 값을 그대로 둔다
    expect(appendBeneficiaryHistory(ben({ isActive: false }), item('2026-12'))[0].isActive).toBe(false);
  });

  it('등록월을 덮는 이력이 이미 있으면 추가하지 않고, 같은 월은 교체한다', () => {
    const history = appendBeneficiaryHistory(
      ben({ history: [item('2026-03', { allottedHours: 132 }), item('2026-12', { allottedHours: 132 })] }),
      item('2026-12'),
    );
    expect(history.map(h => [h.appliedYearMonth, h.allottedHours])).toEqual([['2026-03', 132], ['2026-12', 176]]);
  });

  it('첫 이력이 등록월보다 늦으면 그 사이 달도 보존한다', () => {
    const original = ben({ history: [item('2026-06', { allottedHours: 132 })] });
    expect(hours(saved(original, item('2026-12')), '2026-04')).toBe(132);
  });

  it('등록월부터 적용하는 변경이면 보존할 지난달이 없으므로 그대로 둔다', () => {
    expect(appendBeneficiaryHistory(ben(), item('2026-03'))).toHaveLength(1);
  });

  it('등록일자를 앞당기면 새 등록월부터 보존한다', () => {
    const original = ben({ registrationDate: '2026-12-01' });
    expect(hours(saved(original, item('2026-12'), '2026-08-01'), '2026-08')).toBe(132);
  });

  it('등록일자가 없으면 문서 생성월부터, 생성월이 늦으면 적용 월 직전 달부터 보존한다', () => {
    expect(appendBeneficiaryHistory(ben({ registrationDate: '' }), item('2026-12'))[0].appliedYearMonth).toBe('2026-05');
    expect(
      appendBeneficiaryHistory(ben({ registrationDate: '', createdAt: '2027-01-05T00:00:00Z' }), item('2027-01'))[0].appliedYearMonth,
    ).toBe('2026-12');
  });

  it('적용 연월이 깨진 이력은 등록월을 덮은 것으로 치지 않는다', () => {
    const after = saved(ben({ history: [item('', { allottedHours: 132 })] }), item('2026-12'));
    expect(hours(after, '2026-05')).toBe(132);
  });
});

describe('createInitialHistory', () => {
  it.each([
    ['2026-03-02', '2026-03'],
    ['2026-3-5', '2026-03'],
    ['', '2026-12'],
    ['3월 2일', '2026-12'],
    ['2026-13-01', '2026-12'],
  ])('등록일자 "%s" → 적용 연월 %s', (registrationDate, expected) => {
    expect(createInitialHistory(ben({ registrationDate }), '2026-12')[0].appliedYearMonth).toBe(expected);
  });
});
