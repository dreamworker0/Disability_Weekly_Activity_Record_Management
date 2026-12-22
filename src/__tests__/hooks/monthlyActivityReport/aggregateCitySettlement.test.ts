/**
 * aggregateCitySettlement — 당사자별 시비 누적 정산 단위 테스트.
 *
 * 산정 규칙(사용자 확정):
 *  - 시비 시간 = max(0, 실제 활동기록 총시간 − 국비 배정시간)
 *  - 시비 금액 = 시비 시간 × 그룹형태 시간당 단가
 *
 * 검증 포인트:
 *  - 국비 배정시간 초과분만 시비로 계산
 *  - 그룹형태 미지정 당사자는 제외
 *  - 초과분이 없으면(활동 ≤ 국비) 제외
 *  - 단가 미설정 그룹형태는 금액 0 (행은 표시)
 *  - 시비 금액 내림차순 정렬
 *  - 이력(history)의 그룹형태/배정시간이 우선 적용
 */
import { describe, it, expect } from 'vitest';
import { aggregateCitySettlement, summarizeCitySettlementGap } from '../../../hooks/monthlyActivityReport/monthlyReportCalculations';
import type { Beneficiary } from '../../../types/beneficiary';
import type { CityGroupTypeSetting } from '../../../types/cityGroupTypeSetting';

function ben(partial: Partial<Beneficiary> & { name: string }): Beneficiary {
  return {
    id: partial.id ?? partial.name,
    orgId: 'org1',
    name: partial.name,
    birthDate: '1990-01-01',
    gender: '남',
    allottedHours: partial.allottedHours ?? 132,
    cityHours: partial.cityHours ?? null,
    cityGroupType: partial.cityGroupType ?? null,
    disabilityType: '지적',
    isActive: partial.isActive ?? true,
    history: partial.history ?? [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

const groupTypeSettings: CityGroupTypeSetting[] = [
  {
    id: 'y26',
    effectiveFrom: '2026-01',
    groupTypes: [
      { label: '2인', unitPrice: 17270 },
      { label: '3인', unitPrice: 13820 },
      { label: '집중서비스-1인', unitPrice: 25910 },
    ],
  },
];

const YM = '2026-06';

describe('aggregateCitySettlement', () => {
  it('국비 초과분 × 단가로 시비 금액을 계산한다', () => {
    const beneficiaries = [ben({ name: '홍길동', allottedHours: 132, cityGroupType: '2인' })];
    const activity = new Map([['홍길동', 150]]); // 초과 18h
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      beneficiaryName: '홍길동',
      groupType: '2인',
      cityHours: 18,
      unitPrice: 17270,
      amount: 18 * 17270, // 310860
    });
  });

  it('활동이 국비 배정시간 이하이면 제외한다', () => {
    const beneficiaries = [ben({ name: '김철수', allottedHours: 132, cityGroupType: '3인' })];
    const activity = new Map([['김철수', 132]]);
    expect(aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM)).toHaveLength(0);
  });

  it('시비 그룹형태가 지정되지 않은 당사자는 제외한다', () => {
    const beneficiaries = [ben({ name: '이영희', allottedHours: 132, cityGroupType: null })];
    const activity = new Map([['이영희', 200]]);
    expect(aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM)).toHaveLength(0);
  });

  it('단가 미설정 그룹형태는 금액 0으로 표시한다(행 유지)', () => {
    const beneficiaries = [ben({ name: '박민수', allottedHours: 132, cityGroupType: '4인' })];
    const activity = new Map([['박민수', 150]]);
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(1);
    expect(result[0].unitPrice).toBe(0);
    expect(result[0].amount).toBe(0);
    expect(result[0].cityHours).toBe(18);
  });

  it('시비 금액 내림차순으로 정렬한다', () => {
    const beneficiaries = [
      ben({ name: '적음', allottedHours: 132, cityGroupType: '3인' }), // 10h × 13820
      ben({ name: '많음', allottedHours: 132, cityGroupType: '집중서비스-1인' }), // 20h × 25910
    ];
    const activity = new Map([
      ['적음', 142],
      ['많음', 152],
    ]);
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result.map(r => r.beneficiaryName)).toEqual(['많음', '적음']);
  });

  it('활동시간 맵과 고유 id 로 매칭한다', () => {
    const beneficiaries = [ben({ id: 'id-123', name: '홍길동', allottedHours: 132, cityGroupType: '2인' })];
    const activity = new Map([['id-123', 140]]); // id 키
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(1);
    expect(result[0].beneficiaryId).toBe('id-123');
    expect(result[0].cityHours).toBe(8);
  });

  it('동명이인은 고유 id 로 분리 집계한다(이름 매칭 시 발생하던 합산 오정산 방지)', () => {
    const beneficiaries = [
      ben({ id: 'id-a', name: '김동명', allottedHours: 132, cityGroupType: '2인' }),
      ben({ id: 'id-b', name: '김동명', allottedHours: 132, cityGroupType: '3인' }),
    ];
    // 같은 이름이지만 활동시간·그룹형태가 다른 두 사람
    const activity = new Map([
      ['id-a', 150], // 초과 18h × 17270
      ['id-b', 142], // 초과 10h × 13820
    ]);
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(2);
    const a = result.find(r => r.beneficiaryId === 'id-a')!;
    const b = result.find(r => r.beneficiaryId === 'id-b')!;
    expect(a.cityHours).toBe(18);
    expect(a.amount).toBe(18 * 17270);
    expect(b.cityHours).toBe(10);
    expect(b.amount).toBe(10 * 13820);
  });

  it('이력의 그룹형태/배정시간이 해당 월에 우선 적용된다', () => {
    const beneficiaries = [
      ben({
        name: '변경',
        allottedHours: 132,
        cityGroupType: '2인',
        history: [
          { appliedYearMonth: '2026-05', allottedHours: 176, cityGroupType: '3인', cityHours: 44, isActive: true, updatedAt: '2026-05-01', reason: '변경' },
        ],
      }),
    ];
    const activity = new Map([['변경', 200]]); // 초과 24h (176 기준)
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result[0].groupType).toBe('3인');
    expect(result[0].cityHours).toBe(24);
    expect(result[0].unitPrice).toBe(13820);
  });

  // 기본 이용자 폼이 이력에 그룹형태를 넣지 않던 시기의 문서(키 자체가 없음)는
  // "미지정"이 아니라 "기록 안 됨"이다. 이걸 제외해 버려 기록지에는 시비 14h 가 찍히는데
  // 통계 시비 표는 비는 불일치가 났다(2026-06 김보기).
  it('이력이 그룹형태를 기록하지 않았으면(키 없음) 문서 필드 값으로 포함한다', () => {
    const beneficiaries = [
      ben({
        name: '김보기',
        allottedHours: 176,
        cityHours: 44,
        cityGroupType: '2인', // 이용자 관리 상세에 배지로 보이는 값
        history: [
          // 배정시간만 고친 6월 이력 — cityGroupType 키가 없다
          { appliedYearMonth: '2026-06', allottedHours: 176, cityHours: 44, isActive: true, updatedAt: '2026-06-30', reason: '배정시간 변경' },
        ],
      }),
    ];
    const activity = new Map([['김보기', 190]]); // 176 초과 → 14h

    expect(summarizeCitySettlementGap(beneficiaries, activity, YM)).toEqual({ withGroupType: 1, withExcess: 1, excludedNoGroupType: [], excludedNoExcess: [] });
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ groupType: '2인', cityHours: 14, unitPrice: 17270, amount: 14 * 17270 });
  });
});

/**
 * summarizeCitySettlementGap — 시비 표가 비었을 때 어느 관문에서 걸렸는지 진단한다.
 *
 * 실제 사례(2026-06 김보기): 기록지에는 시비 14.0h 가 찍히는데 통계의 시비 표는 비어 있었다.
 * 그룹형태를 지정했더라도 그 이력의 **적용 연월이 조회 월보다 뒤면** 그 달에는 반영되지
 * 않기 때문인데, 기존 안내 문구는 두 관문을 뭉뚱그려 원인을 알 수 없었다.
 */
describe('summarizeCitySettlementGap', () => {
  it('그룹형태만 없고 초과분은 있는 경우를 구분해 센다', () => {
    const beneficiaries = [
      // 6월 기준 이력에는 그룹형태가 없다 (8월 이력에만 지정 — 조회 월보다 뒤라 미반영)
      ben({
        name: '김보기',
        allottedHours: 176,
        history: [
          { appliedYearMonth: '2026-01', allottedHours: 176, cityGroupType: null, cityHours: 44, isActive: true, updatedAt: '2026-01-01', reason: '등록' },
          { appliedYearMonth: '2026-08', allottedHours: 176, cityGroupType: '2인', cityHours: 44, isActive: true, updatedAt: '2026-08-01', reason: '그룹형태 지정' },
        ],
      }),
    ];
    const activity = new Map([['김보기', 190]]); // 176 초과 → 14h

    expect(aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM)).toHaveLength(0);
    expect(summarizeCitySettlementGap(beneficiaries, activity, YM)).toEqual({ withGroupType: 0, withExcess: 1, excludedNoGroupType: ['김보기'], excludedNoExcess: [] });
  });

  it('적용 연월을 조회 월로 맞추면 그룹형태가 잡힌다', () => {
    const beneficiaries = [
      ben({
        name: '김보기',
        allottedHours: 176,
        history: [
          { appliedYearMonth: '2026-06', allottedHours: 176, cityGroupType: '2인', cityHours: 44, isActive: true, updatedAt: '2026-08-01', reason: '그룹형태 지정' },
        ],
      }),
    ];
    const activity = new Map([['김보기', 190]]);

    expect(summarizeCitySettlementGap(beneficiaries, activity, YM)).toEqual({ withGroupType: 1, withExcess: 1, excludedNoGroupType: [], excludedNoExcess: [] });
    const result = aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM);
    expect(result).toHaveLength(1);
    expect(result[0].cityHours).toBe(14);
  });

  // 한 명이라도 표를 통과하면 빈 표 안내가 사라져 나머지 누락이 화면에서 감춰졌다
  // (2026-08 배포 후: 이보기는 표에 떴고, 그룹형태가 없는 김보기는 조용히 빠졌다).
  it('표에 통과자가 있어도 그룹형태 때문에 빠진 당사자 이름을 남긴다', () => {
    const beneficiaries = [
      ben({ id: 'id-이보기', name: '이보기', allottedHours: 132, cityGroupType: '3인' }),
      ben({ id: 'id-김보기', name: '김보기', allottedHours: 176 }), // 그룹형태 없음
    ];
    const activity = new Map([
      ['id-이보기', 153.8], // 초과 21.8h → 표에 포함
      ['id-김보기', 190], // 초과 14h 지만 그룹형태가 없어 제외
    ]);

    expect(aggregateCitySettlement(beneficiaries, activity, groupTypeSettings, YM)).toHaveLength(1);
    expect(summarizeCitySettlementGap(beneficiaries, activity, YM)).toEqual({
      withGroupType: 1,
      withExcess: 2,
      excludedNoGroupType: ['김보기'],
      excludedNoExcess: [],
    });
  });

  it('초과분이 아예 없으면 withExcess 가 0 이고, 수치와 함께 제외 사유를 남긴다', () => {
    const beneficiaries = [ben({ name: '이보기', allottedHours: 132, cityGroupType: '2인' })];
    const activity = new Map([['이보기', 132]]);
    expect(summarizeCitySettlementGap(beneficiaries, activity, YM)).toEqual({
      withGroupType: 1,
      withExcess: 0,
      excludedNoGroupType: [],
      excludedNoExcess: [{ name: '이보기', activityHours: 132, allottedHours: 132 }],
    });
  });

  // 그룹형태를 채워도 표에 안 나오면 남는 원인은 '초과분 없음'뿐인데, 화면이 당사자별
  // 활동시간을 보여주지 않아 확인할 방법이 없었다(2026-06 김보기: 기록지 190.0h,
  // 통계 집계는 176h 미만 → 초과 0).
  it('그룹형태는 있는데 초과분이 없는 당사자를 활동시간·배정시간과 함께 보고한다', () => {
    const beneficiaries = [
      ben({ id: 'id-이보기', name: '이보기', allottedHours: 132, cityGroupType: '3인' }),
      ben({ id: 'id-김보기', name: '김보기', allottedHours: 176, cityGroupType: '3인' }),
      ben({ id: 'id-기록없음', name: '기록없음', allottedHours: 132, cityGroupType: '3인' }),
    ];
    const activity = new Map([
      ['id-이보기', 153.8], // 초과 21.8h → 표에 포함
      ['id-김보기', 170.55], // 176 미달 → 제외(소수 1자리로 반올림해 보고)
      // '기록없음' 은 그 달 활동기록이 없다 → 목록에 넣지 않는다
    ]);

    const gap = summarizeCitySettlementGap(beneficiaries, activity, YM);
    expect(gap.withExcess).toBe(1);
    expect(gap.excludedNoGroupType).toEqual([]);
    expect(gap.excludedNoExcess).toEqual([
      { name: '김보기', activityHours: 170.6, allottedHours: 176 },
    ]);
  });
});
