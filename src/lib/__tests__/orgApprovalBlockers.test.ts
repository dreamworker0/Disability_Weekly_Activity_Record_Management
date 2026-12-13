import { describe, it, expect } from 'vitest';
import { getAutoApprovalBlockers } from '../orgApprovalBlockers';
import type { Organization } from '../../types';

/** 테스트용 최소 기관 문서 — 검증에 쓰이는 필드만 채운다. */
const makeApp = (overrides: Partial<Organization> = {}): Organization =>
    ({ id: 'org1', name: '화성시아르딤복지관', status: 'pending', ...overrides }) as Organization;

const detail = (over: Record<string, unknown> = {}) => ({
    documentType: '고유번호증',
    uniqueNumber: '124-82-64102',
    extractedName: '화성시아르딤복지관',
    nameMatch: true,
    address: '경기도 화성시',
    nonProfit: true,
    duplicateUniqueNumber: false,
    ...over,
}) as Organization['aiVerifyDetail'];

describe('getAutoApprovalBlockers', () => {
    it('아직 분석하지 않은 건은 사유가 없다', () => {
        expect(getAutoApprovalBlockers(makeApp())).toEqual([]);
    });

    it('모든 조건을 만족하면 사유가 없다', () => {
        const app = makeApp({ aiVerified: true, aiVerifyDetail: detail() });
        expect(getAutoApprovalBlockers(app)).toEqual([]);
    });

    it('기관명 불일치를 서류/신청 값과 함께 알려준다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ nameMatch: false, extractedName: '경기도장애인복지종합지원센터' }),
        });
        const [blocker] = getAutoApprovalBlockers(app);
        expect(blocker.key).toBe('nameMismatch');
        expect(blocker.detail).toContain('경기도장애인복지종합지원센터');
        expect(blocker.detail).toContain('화성시아르딤복지관');
    });

    it('고유번호 미추출을 사유로 올린다', () => {
        const app = makeApp({ aiVerified: false, aiVerifyDetail: detail({ uniqueNumber: null }) });
        expect(getAutoApprovalBlockers(app).map(b => b.key)).toContain('noUniqueNumber');
    });

    it('비영리 미판별과 고유번호 중복을 각각 사유로 올린다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ nonProfit: false, duplicateUniqueNumber: true }),
        });
        const keys = getAutoApprovalBlockers(app).map(b => b.key);
        expect(keys).toContain('notNonProfit');
        expect(keys).toContain('duplicateUniqueNumber');
    });

    it('읽은 고유번호의 검증번호가 틀리면 그 번호와 함께 사유로 올린다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ uniqueNumber: '220-81-62518', uniqueNumberValid: false }),
        });
        const blockers = getAutoApprovalBlockers(app);
        expect(blockers.map(b => b.key)).toEqual(['invalidUniqueNumber']);
        expect(blockers[0].detail).toContain('220-81-62518');
    });

    it('검증번호 정보가 없는(구버전) 문서는 번호 오류로 단정하지 않는다', () => {
        const app = makeApp({ aiVerified: true, aiVerifyDetail: detail({ uniqueNumberValid: undefined }) });
        expect(getAutoApprovalBlockers(app)).toEqual([]);
    });

    it('여러 조건이 동시에 걸리면 모두 나열한다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ nameMatch: false, uniqueNumber: null, nonProfit: false }),
        });
        expect(getAutoApprovalBlockers(app)).toHaveLength(3);
    });

    it('nonProfit·중복 정보가 없는(구버전) 문서를 통과로 단정하지 않는다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ nameMatch: false, nonProfit: undefined, duplicateUniqueNumber: undefined }),
        });
        const keys = getAutoApprovalBlockers(app).map(b => b.key);
        expect(keys).toEqual(['nameMismatch']);
    });

    it('사유를 저장하지 않던 시절 문서는 재분석을 유도한다', () => {
        const app = makeApp({
            aiVerified: false,
            aiVerifyDetail: detail({ nonProfit: undefined, duplicateUniqueNumber: undefined }),
        });
        expect(getAutoApprovalBlockers(app).map(b => b.key)).toEqual(['unknown']);
    });
});
