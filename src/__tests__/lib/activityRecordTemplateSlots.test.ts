import { describe, it, expect } from 'vitest';
import { buildSlotResolver, type MonthSlotData } from '../../lib/excel/activityRecordTemplateSlots';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { ActivityPlan } from '../../types/activityPlan';
import type { ClassMatching } from '../../types/classMatching';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';

const BEN_A = 'ben-a';
const BEN_B = 'ben-b';

const slot = (id: string, name: string) => ({ id, name, startTime: '09:00', endTime: '10:00' });

const TEMPLATE_SHORT: DailyPlanTemplate = {
  id: 'tpl-short',
  orgId: 'org-1',
  label: '단시간형',
  // 오후송영 없는 하루틀
  slots: [slot('s1', '오전송영'), slot('s2', '오전'), slot('s3', '점심'), slot('s4', '오후1')],
  createdAt: '',
  updatedAt: '',
};

const plan = (over: Partial<ActivityPlan>): ActivityPlan => ({
  id: 'p', orgId: 'org-1', date: '2026-06-01',
  group: null, dailyPlanTemplateLabel: null, program: null, programId: null, timeSlot: null,
  staffUid: null, beneficiaryId: null, startTime: null, endTime: null, activityType: null,
  clientId: null, clientName: null, status: 'planned', programCategory: null,
  substituteStaffUid: null, substituteStaffName: null, recordDetail: null, note: null, planTitle: null,
  createdBy: '', createdAt: '', updatedAt: '',
  ...over,
});

const matching = (beneficiaryId: string, group: string): ClassMatching =>
  ({ id: 'm', yearMonth: '2026-06', group, beneficiaryId } as ClassMatching);

const monthlyActivity = (beneficiaryId: string, dailyPlanTemplateId?: string): BeneficiaryMonthlyActivity =>
  ({ id: 'a', orgId: 'org-1', beneficiaryId, yearMonth: '2026-06', dailyPlanTemplateId, cityHoursEnabled: false, updatedAt: '' } as BeneficiaryMonthlyActivity);

const makeResolver = (data: Partial<MonthSlotData>, opts?: {
  templates?: DailyPlanTemplate[];
  orgDefaultSlots?: { id: string; name: string; startTime: string; endTime: string }[];
  beneficiaryIds?: string[];
  groupFilter?: { groups: string[]; includeUnassigned: boolean } | null;
}) => buildSlotResolver({
  beneficiaryIds: opts?.beneficiaryIds ?? [BEN_A, BEN_B],
  monthData: new Map([['2026-06', { plans: [], classMatchings: [], monthlyActivities: [], ...data }]]),
  templates: opts?.templates ?? [TEMPLATE_SHORT],
  orgDefaultSlots: opts?.orgDefaultSlots,
  groupFilter: opts?.groupFilter,
});

describe('buildSlotResolver', () => {
  it('개인 하루틀이 있으면 그 슬롯만 생성한다 (오후송영 미사용 이용자에게 오후송영 행이 안 나옴)', () => {
    const resolve = makeResolver({ monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')] });
    expect(resolve(0, '2026-06-01')).toEqual([
      { slot: '오전송영', program: undefined },
      { slot: '오전', program: undefined },
      { slot: '점심', program: undefined },
      { slot: '오후1', program: undefined },
    ]);
  });

  it('반(그룹) 공통 계획의 프로그램명을 해당 슬롯에 미리 채운다', () => {
    const resolve = makeResolver({
      classMatchings: [matching(BEN_A, '1반')],
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')],
      plans: [plan({ date: '2026-06-01', group: '1반', timeSlot: '오전', program: '미술교실' })],
    });
    const rows = resolve(0, '2026-06-01');
    expect(rows?.find(r => r.slot === '오전')?.program).toBe('미술교실');
  });

  it('다른 반의 계획은 채우지 않는다', () => {
    const resolve = makeResolver({
      classMatchings: [matching(BEN_A, '1반')],
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')],
      plans: [plan({ date: '2026-06-01', group: '2반', timeSlot: '오전', program: '음악교실' })],
    });
    expect(resolve(0, '2026-06-01')?.find(r => r.slot === '오전')?.program).toBeUndefined();
  });

  it('개인(clientId) 계획도 프로그램명을 채운다', () => {
    const resolve = makeResolver({
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')],
      plans: [plan({ date: '2026-06-01', clientId: BEN_A, timeSlot: '오후1', planTitle: '개별활동' })],
    });
    expect(resolve(0, '2026-06-01')?.find(r => r.slot === '오후1')?.program).toBe('개별활동');
  });

  it('하루틀에 없는 계획 슬롯(삽입 일정)은 행으로 추가한다', () => {
    const resolve = makeResolver({
      classMatchings: [matching(BEN_A, '1반')],
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')],
      plans: [plan({ date: '2026-06-01', group: '1반', timeSlot: '오후2', program: '특별활동' })],
    });
    const rows = resolve(0, '2026-06-01');
    expect(rows?.map(r => r.slot)).toEqual(['오전송영', '오전', '점심', '오후1', '오후2']);
    expect(rows?.find(r => r.slot === '오후2')?.program).toBe('특별활동');
  });

  it('개인 하루틀이 없으면 기관 기본틀 슬롯을 사용한다', () => {
    const resolve = makeResolver({}, { orgDefaultSlots: [slot('o1', '오전'), slot('o2', '오후1')] });
    expect(resolve(0, '2026-06-01')?.map(r => r.slot)).toEqual(['오전', '오후1']);
  });

  it('계획·하루틀·기본틀이 모두 없으면 null (호출 측 기본 시간대 폴백)', () => {
    const resolve = makeResolver({});
    expect(resolve(0, '2026-06-01')).toBeNull();
  });

  it('하루틀은 없지만 계획이 있으면 계획 슬롯만 생성한다', () => {
    const resolve = makeResolver({
      classMatchings: [matching(BEN_A, '1반')],
      plans: [
        plan({ date: '2026-06-01', group: '1반', timeSlot: '오후1', program: 'B활동' }),
        plan({ date: '2026-06-01', group: '1반', timeSlot: '오전', program: 'A활동' }),
      ],
    });
    // 표준 슬롯 순서(오전 → 오후1)로 정렬된다
    expect(resolve(0, '2026-06-01')).toEqual([
      { slot: '오전', program: 'A활동' },
      { slot: '오후1', program: 'B활동' },
    ]);
  });

  it('범위 밖의 달이나 알 수 없는 이용자 인덱스는 null 이다', () => {
    const resolve = makeResolver({ monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')] });
    expect(resolve(0, '2026-07-01')).toBeNull();
    expect(resolve(99, '2026-06-01')).toBeNull();
  });

  describe('반(그룹) 필터', () => {
    const monthData = {
      classMatchings: [matching(BEN_A, '1반')],
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short'), monthlyActivity(BEN_B, 'tpl-short')],
    };

    it('선택한 반의 이용자만 행을 생성한다', () => {
      const resolve = makeResolver(monthData, { groupFilter: { groups: ['1반'], includeUnassigned: false } });
      expect(resolve(0, '2026-06-01')?.map(r => r.slot)).toEqual(['오전송영', '오전', '점심', '오후1']);
    });

    it('선택하지 않은 반의 이용자는 빈 배열 (행 없음)', () => {
      const resolve = makeResolver(monthData, { groupFilter: { groups: ['2반'], includeUnassigned: true } });
      expect(resolve(0, '2026-06-01')).toEqual([]);
    });

    it('반 미배정 이용자는 includeUnassigned 에 따라 포함/제외된다', () => {
      // BEN_B 는 반편성이 없다
      const included = makeResolver(monthData, { groupFilter: { groups: ['1반'], includeUnassigned: true } });
      expect(included(1, '2026-06-01')?.length).toBe(4);

      const excluded = makeResolver(monthData, { groupFilter: { groups: ['1반'], includeUnassigned: false } });
      expect(excluded(1, '2026-06-01')).toEqual([]);
    });

    it('필터가 있으면 데이터 없는 달은 기본 시간대로 폴백하지 않는다 (빈 배열)', () => {
      const resolve = makeResolver(monthData, { groupFilter: { groups: ['1반'], includeUnassigned: true } });
      expect(resolve(0, '2026-07-01')).toEqual([]);
      // 필터가 없으면 기존처럼 null (호출 측 기본 시간대 폴백)
      expect(makeResolver(monthData)(0, '2026-07-01')).toBeNull();
    });

    it('필터를 넘기지 않으면 반과 무관하게 전체 생성 (기존 동작)', () => {
      const resolve = makeResolver(monthData);
      expect(resolve(0, '2026-06-01')?.length).toBe(4);
      expect(resolve(1, '2026-06-01')?.length).toBe(4);
    });
  });

  // 반 일정도 구성원별 문서(group + beneficiaryId)로 저장되므로(ADR-0002), group 만으로 매칭하면
  // 같은 반 다른 이용자의 슬롯·프로그램이 이 이용자 양식에 섞여 들어온다.
  describe('이용자 단위 계획 문서 (같은 반 다른 이용자와 섞이지 않는다)', () => {
    // BEN_B 만 쓰는 하루틀 — '등원 및 점심' 슬롯이 BEN_A 틀에는 없다
    const TEMPLATE_LUNCH: DailyPlanTemplate = {
      ...TEMPLATE_SHORT,
      id: 'tpl-lunch',
      label: '통합형',
      slots: [slot('l1', '등원 및 점심'), slot('l2', '오전')],
    };

    const sameClassResolver = () => makeResolver({
      classMatchings: [matching(BEN_A, '1반'), matching(BEN_B, '1반')],
      monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short'), monthlyActivity(BEN_B, 'tpl-lunch')],
      plans: [
        plan({ date: '2026-06-01', group: '1반', beneficiaryId: BEN_A, timeSlot: '오전', program: 'A의오전' }),
        plan({ date: '2026-06-01', group: '1반', beneficiaryId: BEN_B, timeSlot: '오전', program: 'B의오전' }),
        plan({ date: '2026-06-01', group: '1반', beneficiaryId: BEN_B, timeSlot: '등원 및 점심', program: '점심식사' }),
      ],
    }, { templates: [TEMPLATE_SHORT, TEMPLATE_LUNCH] });

    it('같은 반 다른 이용자의 하루틀 슬롯이 유령 행으로 붙지 않는다', () => {
      expect(sameClassResolver()(0, '2026-06-01')?.map(r => r.slot))
        .toEqual(['오전송영', '오전', '점심', '오후1']);
    });

    it('슬롯명이 겹쳐도 본인 계획의 프로그램명으로 채운다', () => {
      const resolve = sameClassResolver();
      expect(resolve(0, '2026-06-01')?.find(r => r.slot === '오전')?.program).toBe('A의오전');
      expect(resolve(1, '2026-06-01')?.find(r => r.slot === '오전')?.program).toBe('B의오전');
    });

    it('본인 계획 슬롯이 하루틀에 없으면 그 이용자에게만 행으로 추가된다', () => {
      const rows = sameClassResolver()(1, '2026-06-01');
      expect(rows?.map(r => r.slot)).toEqual(['등원 및 점심', '오전']);
      expect(rows?.find(r => r.slot === '등원 및 점심')?.program).toBe('점심식사');
    });

    it('반편성이 없어도 본인 계획은 그대로 채운다', () => {
      const resolve = makeResolver({
        monthlyActivities: [monthlyActivity(BEN_A, 'tpl-short')],
        plans: [plan({ date: '2026-06-01', group: '1반', beneficiaryId: BEN_A, timeSlot: '오전', program: '미술교실' })],
      });
      expect(resolve(0, '2026-06-01')?.find(r => r.slot === '오전')?.program).toBe('미술교실');
    });
  });

  it('요일별 override 가 있으면 해당 요일 슬롯을 사용한다', () => {
    const tpl: DailyPlanTemplate = {
      ...TEMPLATE_SHORT,
      id: 'tpl-wd',
      // 2026-06-05 는 금요일(5) → 오전만
      slotsByWeekday: { 5: [slot('w1', '오전')] },
    };
    const resolve = makeResolver(
      { monthlyActivities: [monthlyActivity(BEN_A, 'tpl-wd')] },
      { templates: [tpl] },
    );
    expect(resolve(0, '2026-06-05')?.map(r => r.slot)).toEqual(['오전']);
    expect(resolve(0, '2026-06-01')?.map(r => r.slot)).toEqual(['오전송영', '오전', '점심', '오후1']);
  });
});
