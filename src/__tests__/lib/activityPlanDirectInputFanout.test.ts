import { describe, it, expect } from 'vitest';
import { buildFanoutPlans, type FanoutInputRow } from '../../lib/activityPlanDirectInputFanout';
import type { ClassMatching } from '../../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';

// 픽스처 헬퍼 — 테스트에 필요한 필드만 채우고 나머지는 캐스팅으로 보강
const row = (o: Partial<FanoutInputRow>): FanoutInputRow => ({
  date: '2026-06-01',
  group: 'A',
  timeSlot: '오전' as FanoutInputRow['timeSlot'],
  program: '미술',
  ...o,
});

const matching = (o: Partial<ClassMatching>): ClassMatching =>
  ({ id: 'm', group: 'A', beneficiaryId: 'b', ...o } as unknown as ClassMatching);

const activity = (o: Partial<BeneficiaryMonthlyActivity>): BeneficiaryMonthlyActivity =>
  ({ beneficiaryId: 'b', dailyPlanTemplateId: undefined, ...o } as unknown as BeneficiaryMonthlyActivity);

describe('buildFanoutPlans', () => {
  it('계획틀 미지정 행은 반 공통으로 1건 저장한다(beneficiaryId 없음)', () => {
    const result = buildFanoutPlans([row({ templateId: undefined })], [], []);
    expect(result).toEqual([
      { date: '2026-06-01', group: 'A', timeSlot: '오전', program: '미술' },
    ]);
    expect(result[0]).not.toHaveProperty('beneficiaryId');
  });

  it('계획틀 지정 + 멤버 존재 시 같은 반·같은 계획틀 이용자 각각에게 fan-out 한다', () => {
    const matchings = [
      matching({ group: 'A', beneficiaryId: 'b1' }),
      matching({ group: 'A', beneficiaryId: 'b2' }),
    ];
    const activities = [
      activity({ beneficiaryId: 'b1', dailyPlanTemplateId: 't1' }),
      activity({ beneficiaryId: 'b2', dailyPlanTemplateId: 't1' }),
    ];
    const result = buildFanoutPlans([row({ templateId: 't1' })], matchings, activities);
    expect(result).toHaveLength(2);
    expect(result.map(p => p.beneficiaryId)).toEqual(['b1', 'b2']);
    expect(result[0]).toMatchObject({ date: '2026-06-01', group: 'A', timeSlot: '오전', program: '미술' });
  });

  it('계획틀 지정이라도 같은 반·같은 계획틀 멤버가 없으면 반 공통으로 1건 저장한다', () => {
    const matchings = [matching({ group: 'A', beneficiaryId: 'b1' })];
    // 계획틀이 다른 이용자만 존재 → 멤버 0명
    const activities = [activity({ beneficiaryId: 'b1', dailyPlanTemplateId: 't-other' })];
    const result = buildFanoutPlans([row({ templateId: 't1' })], matchings, activities);
    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty('beneficiaryId');
  });

  it('다른 반 멤버는 제외하고, 일치하는 반·계획틀만 fan-out 한다', () => {
    const matchings = [
      matching({ group: 'A', beneficiaryId: 'b1' }),
      matching({ group: 'B', beneficiaryId: 'b2' }), // 다른 반
    ];
    const activities = [
      activity({ beneficiaryId: 'b1', dailyPlanTemplateId: 't1' }),
      activity({ beneficiaryId: 'b2', dailyPlanTemplateId: 't1' }),
    ];
    const result = buildFanoutPlans([row({ group: 'A', templateId: 't1' })], matchings, activities);
    expect(result).toHaveLength(1);
    expect(result[0].beneficiaryId).toBe('b1');
  });

  it('여러 행을 입력 순서대로 누적해 변환한다', () => {
    const matchings = [matching({ group: 'A', beneficiaryId: 'b1' })];
    const activities = [activity({ beneficiaryId: 'b1', dailyPlanTemplateId: 't1' })];
    const result = buildFanoutPlans(
      [
        row({ date: '2026-06-01', templateId: undefined }), // 공통 1건
        row({ date: '2026-06-02', templateId: 't1' }),       // fan-out 1건
      ],
      matchings,
      activities,
    );
    expect(result).toHaveLength(2);
    expect(result[0].date).toBe('2026-06-01');
    expect(result[0]).not.toHaveProperty('beneficiaryId');
    expect(result[1].date).toBe('2026-06-02');
    expect(result[1].beneficiaryId).toBe('b1');
  });

  it('빈 입력은 빈 배열을 반환한다', () => {
    expect(buildFanoutPlans([], [], [])).toEqual([]);
  });
});
