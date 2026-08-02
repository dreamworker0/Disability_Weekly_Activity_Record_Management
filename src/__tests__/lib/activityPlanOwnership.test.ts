/**
 * activityPlanOwnership 단위 테스트 — 계획 문서의 "주인" 판정.
 *
 * activityPlans 는 이용자 단위 문서(beneficiaryId/clientId)와 레거시 반 공통 문서(group만)가
 * 섞여 있다(ADR-0002). 주인이 있는 문서에 group 폴백이 걸리면 같은 반 다른 이용자의 계획이
 * 섞이므로, 그 경계를 고정한다.
 */
import { describe, it, expect } from 'vitest';
import {
  planOwnerId,
  isLegacyGroupPlan,
  isLegacyGroupPlanOf,
  isPlanOwnedBy,
  isPlanForBeneficiary,
} from '../../lib/activityPlanOwnership';

const BEN = 'ben-1';
const OTHER = 'ben-2';

/** 반 일정 저장(handleGroupSubmit/buildFanoutPlans)이 실제로 만드는 형태 */
const fanoutPlan = (beneficiaryId: string) => ({ beneficiaryId, clientId: null, group: 'A반' });
/** 구버전 활동기록 입력 경로가 만들던 형태 */
const legacyClientPlan = (clientId: string) => ({ beneficiaryId: null, clientId, group: 'A반' });
/** 레거시 반 공통 문서 — 주인 없음 */
const legacyGroupPlan = { beneficiaryId: null, clientId: null, group: 'A반' };

describe('planOwnerId', () => {
  it('beneficiaryId 를 주인으로 본다', () => {
    expect(planOwnerId(fanoutPlan(BEN))).toBe(BEN);
  });

  it('구버전 clientId 도 주인으로 인정한다', () => {
    expect(planOwnerId(legacyClientPlan(BEN))).toBe(BEN);
  });

  it('주인 필드가 없으면 null (레거시 반 공통 문서)', () => {
    expect(planOwnerId(legacyGroupPlan)).toBeNull();
  });
});

describe('isLegacyGroupPlan / isLegacyGroupPlanOf', () => {
  it('주인 필드가 있으면 반 공통 문서가 아니다', () => {
    expect(isLegacyGroupPlan(fanoutPlan(BEN))).toBe(false);
    expect(isLegacyGroupPlan(legacyClientPlan(BEN))).toBe(false);
    expect(isLegacyGroupPlan(legacyGroupPlan)).toBe(true);
  });

  it('반 이름이 같은 레거시 문서만 그 반의 공통 계획이다', () => {
    expect(isLegacyGroupPlanOf(legacyGroupPlan, 'A반')).toBe(true);
    expect(isLegacyGroupPlanOf(legacyGroupPlan, 'B반')).toBe(false);
    // 이용자 단위 문서는 같은 반이어도 '반 공통'이 아니다 — 이게 섞임을 막는 핵심
    expect(isLegacyGroupPlanOf(fanoutPlan(OTHER), 'A반')).toBe(false);
  });

  it('반 미배정(group 없음)이면 폴백하지 않는다', () => {
    expect(isLegacyGroupPlanOf(legacyGroupPlan, undefined)).toBe(false);
    expect(isLegacyGroupPlanOf(legacyGroupPlan, null)).toBe(false);
    expect(isLegacyGroupPlanOf(legacyGroupPlan, '')).toBe(false);
  });
});

describe('isPlanOwnedBy', () => {
  it('주인 ID가 일치할 때만 참', () => {
    expect(isPlanOwnedBy(fanoutPlan(BEN), BEN)).toBe(true);
    expect(isPlanOwnedBy(fanoutPlan(OTHER), BEN)).toBe(false);
    expect(isPlanOwnedBy(legacyClientPlan(BEN), BEN)).toBe(true);
  });

  it('주인 없는 문서는 group 이 같아도 소유로 보지 않는다', () => {
    expect(isPlanOwnedBy(legacyGroupPlan, BEN)).toBe(false);
  });

  it('빈 이용자 ID 는 어떤 문서와도 매칭되지 않는다', () => {
    expect(isPlanOwnedBy(legacyGroupPlan, '')).toBe(false);
    expect(isPlanOwnedBy({ beneficiaryId: null, clientId: null, group: null }, '')).toBe(false);
  });
});

describe('isPlanForBeneficiary', () => {
  it('같은 반 다른 이용자의 계획은 내 계획이 아니다 (섞임 방지)', () => {
    expect(isPlanForBeneficiary(fanoutPlan(OTHER), BEN, 'A반')).toBe(false);
  });

  it('내 이용자 단위 계획은 반편성과 무관하게 내 계획이다', () => {
    expect(isPlanForBeneficiary(fanoutPlan(BEN), BEN, undefined)).toBe(true);
    expect(isPlanForBeneficiary(fanoutPlan(BEN), BEN, '전혀다른반')).toBe(true);
  });

  it('레거시 반 공통 문서는 같은 반이면 내 계획이다', () => {
    expect(isPlanForBeneficiary(legacyGroupPlan, BEN, 'A반')).toBe(true);
    expect(isPlanForBeneficiary(legacyGroupPlan, BEN, 'B반')).toBe(false);
  });
});
