import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// 외부 의존성 Mock 설정
const mockGetBeneficiaries = vi.fn();
const mockGetOrgMemberDirectory = vi.fn();
const mockGetOrganization = vi.fn();
const mockGetClassMatchings = vi.fn();
const mockGetDailyPlanTemplates = vi.fn();
const mockGetGroupsForYearMonth = vi.fn();
const mockSaveClassMatchings = vi.fn();
const mockSaveClassMatchingsAndGroups = vi.fn();
const mockDeleteClassMatching = vi.fn();

vi.mock('../../lib/firestore/beneficiaries', () => ({
    getBeneficiaries: (...args: any[]) => mockGetBeneficiaries(...args),
}));

vi.mock('../../lib/firestore', () => ({
    getOrgMemberDirectory: (...args: any[]) => mockGetOrgMemberDirectory(...args),
    getOrganization: (...args: any[]) => mockGetOrganization(...args),
    updateOrganization: vi.fn(),
}));

vi.mock('../../lib/firestore/classMatchings', () => ({
    getClassMatchings: (...args: any[]) => mockGetClassMatchings(...args),
    saveClassMatchings: (...args: any[]) => mockSaveClassMatchings(...args),
    saveClassMatchingsAndGroups: (...args: any[]) => mockSaveClassMatchingsAndGroups(...args),
    deleteClassMatching: (...args: any[]) => mockDeleteClassMatching(...args),
}));

vi.mock('../../lib/firestore/dailyPlanTemplates', () => ({
    getDailyPlanTemplates: (...args: any[]) => mockGetDailyPlanTemplates(...args),
}));

const mockGetBeneficiaryMonthlyActivitiesByMonth = vi.fn();
const mockSaveDailyPlanTemplateAssignments = vi.fn();
vi.mock('../../lib/firestore/beneficiaryMonthlyActivities', () => ({
    getBeneficiaryMonthlyActivitiesByMonth: (...args: any[]) => mockGetBeneficiaryMonthlyActivitiesByMonth(...args),
    saveDailyPlanTemplateAssignments: (...args: any[]) => mockSaveDailyPlanTemplateAssignments(...args),
}));

vi.mock('../../lib/groupHistory', () => ({
    getGroupsForYearMonth: (...args: any[]) => mockGetGroupsForYearMonth(...args),
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        userData: { organizationId: 'org1', name: 'Admin', email: 'admin@test.com' },
    }),
}));

// 앱에는 react-hot-toast의 <Toaster/>가 없어 훅은 프로젝트 공용 토스트(useToast)를 쓴다
const mockShowToast = vi.fn();
vi.mock('../../hooks/useToast', () => ({
    useToast: () => ({ showToast: (...args: any[]) => mockShowToast(...args) }),
}));

// 반 삭제 확인 모달 — 기본은 '확인'. 취소 케이스는 각 테스트에서 mockResolvedValueOnce(false)로 덮는다.
const mockConfirm = vi.fn();
vi.mock('../../hooks/useConfirm', () => ({
    useConfirm: () => ({ confirm: (...args: any[]) => mockConfirm(...args) }),
}));

vi.mock('../../lib/logger', () => ({
    logger: {
        error: vi.fn(),
        info: vi.fn(),
    },
}));

// Hook 임포트
import { useClassMatchingManager } from '../../hooks/useClassMatchingManager';

/**
 * 실행 시점 기준 'YYYY-MM' — 훅은 항상 **오늘이 속한 달**을 조회한다.
 *
 * ⚠️ 여기에 달을 하드코딩하면 그 달에만 통과하고 다음 달 1일에 CI 가 빨개진다
 * (실제로 '2026-08' 을 박아 둔 테스트가 2026-09-01 에 깨졌다). 달이 관련된
 * 기대값은 반드시 이 헬퍼로 만든다.
 */
const ymOffset = (months: number) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

describe('useClassMatchingManager', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        // 기본 Mock 반환값 설정
        mockGetBeneficiaries.mockResolvedValue([
            { id: 'b1', name: '홍길동', isActive: true, registrationDate: '2023-01-01' },
            { id: 'b2', name: '김철수', isActive: true, registrationDate: '2023-01-01' },
        ]);
        mockGetOrgMemberDirectory.mockResolvedValue([
            { id: 's1', name: '선생님1', role: 'staff' },
            { id: 's2', name: '선생님2', role: 'staff' },
        ]);
        mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관' });
        mockGetGroupsForYearMonth.mockReturnValue(['A반', 'B반']);
        mockGetDailyPlanTemplates.mockResolvedValue([]);
        mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValue([]);
        mockConfirm.mockResolvedValue(true);
        mockSaveClassMatchingsAndGroups.mockResolvedValue(undefined);
        mockSaveDailyPlanTemplateAssignments.mockResolvedValue(undefined);
    });

    describe('초기 데이터 로딩 및 이전 달 이월 로직', () => {
        it('이번 달 매칭이 없고 이전 달 매칭이 있으면 temp- ID로 이월한다', async () => {
            // 이번 달 데이터 없음
            mockGetClassMatchings.mockImplementation((orgId, yearMonth) => {
                if (yearMonth.endsWith('-05')) return Promise.resolve([]); // 현재 달이 5월이라고 가정 (테스트 환경에 따라 다름)
                return Promise.resolve([]); // 기본적으로 빈 배열
            });

            // 임의의 년월을 강제로 맞추기보다, getClassMatchings 호출 순서를 기반으로 mock
            mockGetClassMatchings
                .mockResolvedValueOnce([]) // 이번 달: 없음
                .mockResolvedValueOnce([ // 이전 달: 이월 대상
                    { id: 'prev1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-04' }
                ]);

            const { result } = renderHook(() => useClassMatchingManager());

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            const matchings = result.current.matchings;
            expect(matchings).toHaveLength(2); // b1, b2

            const b1Matching = matchings.find(m => m.beneficiaryId === 'b1');
            expect(b1Matching?.id).toMatch(/^temp-/); // 새 ID 생성 확인
            expect(b1Matching?.group).toBe('A반'); // 이전 달 데이터 유지 확인

            const b2Matching = matchings.find(m => m.beneficiaryId === 'b2');
            expect(b2Matching?.id).toMatch(/^temp-/); // 빈 템플릿 생성 확인
            expect(b2Matching?.group).toBe(''); // 빈 값
        });

        it('이번 달에 이미 매칭이 있으면 해당 데이터를 사용한다', async () => {
            mockGetClassMatchings
                .mockResolvedValueOnce([
                    { id: 'current1', beneficiaryId: 'b1', group: 'B반', staffId: 's2', staffIds: ['s2'], organizationId: 'org1', yearMonth: '2023-05' }
                ])
                .mockResolvedValueOnce([]); // 이전 달 무시됨

            const { result } = renderHook(() => useClassMatchingManager());

            await waitFor(() => {
                expect(result.current.loading).toBe(false);
            });

            const b1Matching = result.current.matchings.find(m => m.beneficiaryId === 'b1');
            expect(b1Matching?.id).toBe('current1'); // 기존 ID 유지
            expect(b1Matching?.group).toBe('B반');
        });
    });

    describe('삭제된 이용자 이름 표시 (getBeneficiaryName)', () => {
        it('명단에 없는 id 는 문서 ID 대신 "(삭제된 이용자)" 로 표시한다', async () => {
            // 이용자를 지워도 classMatchings 는 남는다(ADR-0013). 예전에는 `|| id` 폴백 때문에
            // 이름 자리에 wqo3FTbwQSi6BI9RPX0h 같은 내부 문서 ID 가 그대로 찍혔다.
            mockGetClassMatchings
                .mockResolvedValueOnce([
                    { id: 'orphan1', beneficiaryId: 'wqo3FTbwQSi6BI9RPX0h', group: 'A반', staffId: '', staffIds: [], organizationId: 'org1', yearMonth: '2023-05' }
                ])
                .mockResolvedValueOnce([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.getBeneficiaryName('wqo3FTbwQSi6BI9RPX0h')).toBe('(삭제된 이용자)');
            expect(result.current.getBeneficiaryName('wqo3FTbwQSi6BI9RPX0h')).not.toContain('wqo3');
        });

        it('명단에 있는 id 는 이름을 그대로 돌려준다', async () => {
            mockGetClassMatchings.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.getBeneficiaryName('b1')).not.toBe('(삭제된 이용자)');
        });
    });

    describe('종결일자 기준 편성 대상 (월 경계)', () => {
        it('종결일자가 이번 달이면 편성 대상에 남는다 (그 달에는 이용했다)', async () => {
            mockGetBeneficiaries.mockResolvedValue([
                { id: 'b1', name: '홍길동', isActive: true, registrationDate: '2023-01-01' },
                { id: 'b2', name: '김철수', isActive: false, registrationDate: '2023-01-01', terminationDate: `${ymOffset(0)}-15` },
            ]);
            mockGetClassMatchings.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.map(m => m.beneficiaryId).sort()).toEqual(['b1', 'b2']);
        });

        it('종결일자가 지난 달이면 편성 대상에서 빠진다', async () => {
            mockGetBeneficiaries.mockResolvedValue([
                { id: 'b1', name: '홍길동', isActive: true, registrationDate: '2023-01-01' },
                { id: 'b2', name: '김철수', isActive: false, registrationDate: '2023-01-01', terminationDate: `${ymOffset(-1)}-20` },
            ]);
            mockGetClassMatchings.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.map(m => m.beneficiaryId)).toEqual(['b1']);
        });

        it('종결일자가 없는 비활성 이용자는 종전처럼 제외된다 (하위 호환)', async () => {
            mockGetBeneficiaries.mockResolvedValue([
                { id: 'b1', name: '홍길동', isActive: true, registrationDate: '2023-01-01' },
                { id: 'b2', name: '김철수', isActive: false, registrationDate: '2023-01-01' },
            ]);
            mockGetClassMatchings.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.map(m => m.beneficiaryId)).toEqual(['b1']);
        });
    });

    describe('isDirty 계산 (데이터 변경 감지)', () => {
        it('초기 로드 직후 (temp- ID 포함)에는 isDirty가 false이다', async () => {
            mockGetClassMatchings.mockResolvedValue([
                { id: 'current1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' }
            ]);
            
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.isDirty).toBe(false);
        });

        it('전월에서 이월된 반 배정은 아직 저장 전이므로 isDirty가 true다', async () => {
            // 이번 달 문서 없음 + 전월에 A반 배정 있음 → 화면에는 A반으로 보이지만 Firestore에는 없다.
            // '미저장' 표시가 떠야 저장하지 않고 나가서 그 달 배정이 사라지는 사고를 막을 수 있다.
            mockGetClassMatchings
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { id: 'prev1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-04' }
                ]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.find(m => m.beneficiaryId === 'b1')?.group).toBe('A반');
            expect(result.current.isDirty).toBe(true);
        });

        it('이월도 저장 데이터도 없는 새 달은 isDirty가 false다', async () => {
            // 반·담당자가 비어 있는 항목만 있는 상태를 미저장으로 오인하면 매달 경고가 뜬다
            mockGetClassMatchings.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.every(m => m.group === '')).toBe(true);
            expect(result.current.isDirty).toBe(false);
        });

        it('이용자의 반(group)을 변경하면 isDirty가 true가 된다', async () => {
            mockGetClassMatchings.mockResolvedValue([
                { id: 'current1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' }
            ]);
            
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            act(() => {
                result.current.assignToGroup('b1', 'B반');
            });

            expect(result.current.isDirty).toBe(true);
        });
    });

    describe('반 배정 로직 (assignToGroup / removeFromGroup)', () => {
        it('반에 배정하면 group과 해당 반의 staffIds가 함께 연동된다', async () => {
            mockGetClassMatchings.mockResolvedValueOnce([
                { id: 'current1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' }
            ]).mockResolvedValueOnce([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            act(() => {
                result.current.assignToGroup('b2', 'A반');
            });

            const b2Matching = result.current.matchings.find(m => m.beneficiaryId === 'b2');
            expect(b2Matching?.group).toBe('A반');
            expect(b2Matching?.staffIds).toEqual(['s1']); // A반 담당자가 동기화됨
            expect(b2Matching?.staffId).toBe('s1');
        });

        it('미배정 처리 시 group, staffId, staffIds 모두 초기화된다', async () => {
            mockGetClassMatchings.mockResolvedValueOnce([
                { id: 'current1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' }
            ]).mockResolvedValueOnce([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            act(() => {
                result.current.removeFromGroup('b1');
            });

            const b1Matching = result.current.matchings.find(m => m.beneficiaryId === 'b1');
            expect(b1Matching?.group).toBe('');
            expect(b1Matching?.staffIds).toEqual([]);
            expect(b1Matching?.staffId).toBe('');
        });
    });

    /**
     * 제보: "8월 반별 매칭에서 E변윤정반을 삭제하려고 하면 그 반에 매칭돼 있던 이용자도 함께 삭제된다.
     * 그 이용자만 매칭에서 빼려고 해도 저장이 되지 않고, 저장 후에는 다시 E변윤정반으로 돌아온다."
     *
     * 원인은 하나였다 — 비게 된 매칭 **문서를 지워** 버리면, 다음 조회에서 그 사람은 '이 달 문서 없음'이
     * 되어 전월 배정이 그대로 다시 이월된다. 반까지 지운 경우엔 이월된 반이 이 달 목록에 없어
     * 반 카드에도 미배정 목록에도 안 잡히므로 이용자가 통째로 사라진 것처럼 보였다.
     */
    describe('반에서 뺀 이용자가 되돌아오지 않는다 (전월 이월 되살아남 방지)', () => {
        /** 이 달 문서 없음 + 전월에 E반 배정 → 화면에는 E반으로 이월돼 보이는 상태 */
        const renderCarriedOver = async () => {
            mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관', beneficiaryGroups: ['E반'] });
            mockGetGroupsForYearMonth.mockReturnValue(['E반']);
            mockGetClassMatchings
                .mockResolvedValueOnce([])   // 이번 달: 문서 없음
                .mockResolvedValueOnce([     // 전월: E반 배정
                    { id: 'prevE', beneficiaryId: 'b1', group: 'E반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-04' },
                ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.matchings.find(m => m.beneficiaryId === 'b1')?.group).toBe('E반');
            return result;
        };

        it('이월분을 반에서 빼면 "이 달은 미배정" 문서를 남긴다', async () => {
            const result = await renderCarriedOver();

            act(() => { result.current.removeFromGroup('b1'); });
            await act(async () => { await result.current.handleSaveAll(); });

            const [, savedMatchings] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            const b1 = savedMatchings.find((m: any) => m.beneficiaryId === 'b1');
            // 빈 문서를 남겨야 다음 조회가 전월 배정을 또 이월하지 않는다
            expect(b1).toBeDefined();
            expect(b1.group).toBe('');
            expect(b1.id).toBe('');   // 새 문서(temp- 는 저장 계층에서 새 id 를 받는다)
        });

        it('이월분을 반에서 빼면 미저장 표시가 뜬다', async () => {
            // 저장할 게 없다고 판단하면 사용자는 '저장이 안 된다'고 느낀다.
            const result = await renderCarriedOver();

            act(() => { result.current.removeFromGroup('b1'); });

            expect(result.current.isDirty).toBe(true);
        });

        it('한 번도 배정된 적 없는 빈칸은 여전히 문서를 만들지 않는다', async () => {
            // 되살아남을 막자고 모든 빈 행을 저장하면, 예전의 '빈 껍데기 양산' 문제로 되돌아간다.
            const result = await renderCarriedOver();   // b1=이월(E반), b2=빈칸

            await act(async () => { await result.current.handleSaveAll(); });

            const [, savedMatchings] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            expect(savedMatchings.map((m: any) => m.beneficiaryId)).toEqual(['b1']);
        });

        it('이 달에 없는 반으로 이월되면 미배정으로 낮춰 받는다', async () => {
            // 반 카드는 이 달 반 목록만 돌고 미배정 목록은 group 이 빈 행만 담는다 —
            // 없는 반으로 이월되면 이용자가 화면 어디에도 그려지지 않는다.
            mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관', beneficiaryGroups: ['A반'] });
            mockGetGroupsForYearMonth.mockReturnValue(['A반']);   // 이 달에는 E반이 없다
            mockGetClassMatchings
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { id: 'prevE', beneficiaryId: 'b1', group: 'E반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-04' },
                ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.unassigned.map(m => m.beneficiaryId)).toContain('b1');
            // 손대지 않은 이상 빈 문서를 만들지는 않는다(빈칸과 다를 바 없다)
            expect(result.current.isDirty).toBe(false);
        });

        it('반 목록이 아직 비어 있는 달은 이월 배정을 그대로 들고 있는다', async () => {
            // '지난달 반 구성 불러오기' 가 반 목록과 배정을 함께 되살리는 경로를 깨지 않는다.
            mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관', beneficiaryGroups: [] });
            mockGetGroupsForYearMonth.mockImplementation((_org: any, ym: string) =>
                ym === '2023-04' ? ['E반'] : []
            );
            mockGetClassMatchings
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { id: 'prevE', beneficiaryId: 'b1', group: 'E반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-04' },
                ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            expect(result.current.matchings.find(m => m.beneficiaryId === 'b1')?.group).toBe('E반');
        });
    });

    describe('반별 담당 인력 교체 (setGroupStaffs)', () => {
        it('반 전체 담당인력 교체 시 동일 반의 모든 이용자의 staffId(s)가 동기화된다', async () => {
            mockGetClassMatchings.mockResolvedValueOnce([
                { id: 'current1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' },
                { id: 'current2', beneficiaryId: 'b2', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' }
            ]).mockResolvedValueOnce([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            act(() => {
                result.current.setGroupStaffs('A반', ['s1', 's2']);
            });

            const matchings = result.current.matchings;
            expect(matchings.find(m => m.beneficiaryId === 'b1')?.staffIds).toEqual(['s1', 's2']);
            expect(matchings.find(m => m.beneficiaryId === 'b2')?.staffIds).toEqual(['s1', 's2']);
            expect(matchings.find(m => m.beneficiaryId === 'b1')?.staffId).toBe('s1'); // 첫 번째 요소
        });
    });

    describe('하루 계획틀 배정 (초안 → 상단 저장으로 일괄 커밋)', () => {
        /** b1=A반(계획틀 t1 저장됨), b2=A반(미지정) 상태로 로드 */
        const renderWithTemplates = async () => {
            const current = [
                { id: 'c1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' },
                { id: 'c2', beneficiaryId: 'b2', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' },
            ];
            // 저장 후 handleSaveAll이 fetchData를 다시 호출하므로 3번째 이후 호출에도 값이 있어야 한다
            mockGetClassMatchings.mockResolvedValueOnce(current).mockResolvedValueOnce([]).mockResolvedValue(current);
            mockGetDailyPlanTemplates.mockResolvedValue([
                { id: 't1', label: '기본형' },
                { id: 't2', label: '오전형' },
            ]);
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValue([
                { id: 'a1', beneficiaryId: 'b1', yearMonth: '2023-05', dailyPlanTemplateId: 't1' },
            ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));
            return result;
        };

        it('저장된 계획틀을 읽고, 초기에는 초안이 없어 isDirty가 false다', async () => {
            const result = await renderWithTemplates();

            expect(result.current.getTemplateId('b1')).toBe('t1');
            expect(result.current.getTemplateId('b2')).toBe('');
            expect(result.current.isTemplateDraft('b1')).toBe(false);
            expect(result.current.isDirty).toBe(false);
        });

        it('계획틀을 바꾸면 초안으로 잡히고 isDirty가 true가 된다', async () => {
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b2', 't2'); });

            expect(result.current.getTemplateId('b2')).toBe('t2');
            expect(result.current.isTemplateDraft('b2')).toBe(true);
            expect(result.current.isDirty).toBe(true);
        });

        it('저장된 값과 같은 값으로 되돌리면 초안이 해제되어 isDirty가 false로 돌아온다', async () => {
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b1', 't2'); });
            expect(result.current.isDirty).toBe(true);

            act(() => { result.current.setBeneficiaryTemplate('b1', 't1'); });
            expect(result.current.isTemplateDraft('b1')).toBe(false);
            expect(result.current.isDirty).toBe(false);
        });

        it('빈 문자열로 바꾸면 미지정 초안이 된다 (해제 가능)', async () => {
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b1', ''); });

            expect(result.current.getTemplateId('b1')).toBe('');
            expect(result.current.isTemplateDraft('b1')).toBe(true);
        });

        it('반 일괄 적용(빈 곳만)은 이미 지정된 이용자를 덮어쓰지 않는다', async () => {
            const result = await renderWithTemplates();

            let changed = 0;
            act(() => { changed = result.current.applyTemplateToGroup('A반', 't2', true); });

            expect(changed).toBe(1);                              // b2만 대상
            expect(result.current.getTemplateId('b1')).toBe('t1'); // 기존 지정 보존
            expect(result.current.getTemplateId('b2')).toBe('t2');
        });

        it('반 일괄 적용(덮어쓰기)은 반 전원을 같은 계획틀로 바꾼다', async () => {
            const result = await renderWithTemplates();

            let changed = 0;
            act(() => { changed = result.current.applyTemplateToGroup('A반', 't2', false); });

            expect(changed).toBe(2);
            expect(result.current.getTemplateId('b1')).toBe('t2');
            expect(result.current.getTemplateId('b2')).toBe('t2');
        });

        it('이미 전원이 해당 계획틀이면 변경 인원 0을 반환한다', async () => {
            const result = await renderWithTemplates();

            act(() => { result.current.applyTemplateToGroup('A반', 't1', false); });
            let changed = 0;
            act(() => { changed = result.current.applyTemplateToGroup('A반', 't1', false); });

            expect(changed).toBe(0);
        });

        it('미지정 인원 수는 반에 배정된 이용자만 센다', async () => {
            mockGetClassMatchings.mockResolvedValueOnce([
                { id: 'c1', beneficiaryId: 'b1', group: 'A반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' },
                { id: 'c2', beneficiaryId: 'b2', group: '', staffId: '', staffIds: [], organizationId: 'org1', yearMonth: '2023-05' },
            ]).mockResolvedValueOnce([]);
            mockGetDailyPlanTemplates.mockResolvedValue([{ id: 't1', label: '기본형' }]);
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            // b1(A반, 미지정) 1명만 카운트 — b2는 미배정이라 아직 계획틀이 필요 없다
            expect(result.current.templateMissingCount).toBe(1);

            act(() => { result.current.setBeneficiaryTemplate('b1', 't1'); });
            expect(result.current.templateMissingCount).toBe(0);
        });

        it('저장 시 변경된 계획틀만 일괄 저장 함수로 전달된다', async () => {
            mockSaveClassMatchingsAndGroups.mockResolvedValue(undefined);
            mockSaveDailyPlanTemplateAssignments.mockResolvedValue(undefined);
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b2', 't2'); });
            await act(async () => { await result.current.handleSaveAll(); });

            expect(mockSaveClassMatchingsAndGroups).toHaveBeenCalledTimes(1);
            expect(mockSaveDailyPlanTemplateAssignments).toHaveBeenCalledWith(
                'org1',
                expect.any(String),
                [{ beneficiaryId: 'b2', dailyPlanTemplateId: 't2' }] // b1은 변경 없음 → 미포함
            );
        });

        it('전월 계획틀을 반 배정된 미지정자에게만 채운다', async () => {
            const result = await renderWithTemplates();
            // 전월(prev)에는 b1·b2 모두 지정돼 있었지만, b1은 이번 달에 이미 t1이 있으므로 건드리지 않는다
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValueOnce([
                { beneficiaryId: 'b1', dailyPlanTemplateId: 't2' },
                { beneficiaryId: 'b2', dailyPlanTemplateId: 't2' },
            ]);

            let outcome: { filled: number; skippedDeleted: number; prevCount: number } | undefined;
            await act(async () => { outcome = await result.current.carryOverTemplatesFromPrevMonth(); });

            expect(outcome).toEqual({ filled: 1, skippedDeleted: 0, prevCount: 2 });
            expect(result.current.getTemplateId('b1')).toBe('t1'); // 기존 지정 보존
            expect(result.current.getTemplateId('b2')).toBe('t2'); // 미지정자만 채움
            expect(result.current.isDirty).toBe(true);             // 초안이므로 미저장 표시
        });

        it('전월 계획틀이 삭제된 경우 제외하고 그 수를 보고한다', async () => {
            const result = await renderWithTemplates();
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValueOnce([
                { beneficiaryId: 'b2', dailyPlanTemplateId: 'deleted-tmpl' },
            ]);

            let outcome: { filled: number; skippedDeleted: number; prevCount: number } | undefined;
            await act(async () => { outcome = await result.current.carryOverTemplatesFromPrevMonth(); });

            expect(outcome).toEqual({ filled: 0, skippedDeleted: 1, prevCount: 1 });
            expect(result.current.getTemplateId('b2')).toBe(''); // 깨진 id를 심지 않는다
            expect(result.current.isDirty).toBe(false);
        });

        it('전월에 지정된 계획틀이 없으면 아무것도 채우지 않는다', async () => {
            const result = await renderWithTemplates();
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValueOnce([]);

            let outcome: { filled: number; skippedDeleted: number; prevCount: number } | undefined;
            await act(async () => { outcome = await result.current.carryOverTemplatesFromPrevMonth(); });

            expect(outcome).toEqual({ filled: 0, skippedDeleted: 0, prevCount: 0 });
            expect(result.current.isDirty).toBe(false);
        });

        it('조회 대기 중 사용자가 직접 고른 계획틀을 전월 값으로 덮어쓰지 않는다', async () => {
            const result = await renderWithTemplates();

            // 전월 조회가 끝나기 전에 사용자가 칩에서 b2를 t1로 지정하는 상황을 만든다
            let releasePrevFetch: (v: unknown[]) => void = () => {};
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockReturnValueOnce(
                new Promise(resolve => { releasePrevFetch = resolve; })
            );

            let pending: Promise<{ filled: number }> | undefined;
            act(() => { pending = result.current.carryOverTemplatesFromPrevMonth(); });

            // 조회가 진행되는 동안 수동 선택
            act(() => { result.current.setBeneficiaryTemplate('b2', 't1'); });

            // 이제 전월 데이터가 도착한다 (b2는 전월에 t2였다)
            await act(async () => {
                releasePrevFetch([{ beneficiaryId: 'b2', dailyPlanTemplateId: 't2' }]);
                await pending;
            });

            // 사용자의 선택(t1)이 살아 있어야 한다
            expect(result.current.getTemplateId('b2')).toBe('t1');
            expect((await pending!).filled).toBe(0);
        });

        it('반에 배정되지 않은 이용자는 전월 승계 대상이 아니다', async () => {
            mockGetClassMatchings.mockResolvedValueOnce([
                { id: 'c2', beneficiaryId: 'b2', group: '', staffId: '', staffIds: [], organizationId: 'org1', yearMonth: '2023-05' },
            ]).mockResolvedValueOnce([]);
            mockGetDailyPlanTemplates.mockResolvedValue([{ id: 't2', label: '오전형' }]);
            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValue([]);

            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            mockGetBeneficiaryMonthlyActivitiesByMonth.mockResolvedValueOnce([
                { beneficiaryId: 'b2', dailyPlanTemplateId: 't2' },
            ]);
            let outcome: { filled: number } | undefined;
            await act(async () => { outcome = await result.current.carryOverTemplatesFromPrevMonth(); });

            expect(outcome?.filled).toBe(0);
            expect(result.current.getTemplateId('b2')).toBe('');
        });

        it('저장은 됐지만 재조회가 실패하면 그 사실을 구분해 알린다 (성공 토스트 아님)', async () => {
            mockSaveClassMatchingsAndGroups.mockResolvedValue(undefined);
            mockSaveDailyPlanTemplateAssignments.mockResolvedValue(undefined);
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b2', 't2'); });

            // 저장 후 재조회에서 실패시킨다
            mockGetBeneficiaries.mockRejectedValueOnce(new Error('network'));
            await act(async () => { await result.current.handleSaveAll(); });

            expect(mockShowToast).toHaveBeenCalledWith(
                expect.stringContaining('저장은 완료됐지만'),
                'warning'
            );
            // 성공 토스트와 fetchData의 자체 실패 토스트가 함께 뜨지 않아야 한다
            expect(mockShowToast).not.toHaveBeenCalledWith('모든 변경사항이 저장되었습니다.', 'success');
            expect(mockShowToast).not.toHaveBeenCalledWith('데이터를 불러오는데 실패했습니다.', 'error');
            // 재조회가 실패했으니 초안은 남아 미저장 표시가 유지된다
            expect(result.current.isDirty).toBe(true);
        });

        it('저장 후에는 초안이 비워져 isDirty가 false로 돌아온다', async () => {
            mockSaveClassMatchingsAndGroups.mockResolvedValue(undefined);
            mockSaveDailyPlanTemplateAssignments.mockResolvedValue(undefined);
            const result = await renderWithTemplates();

            act(() => { result.current.setBeneficiaryTemplate('b2', 't2'); });
            await act(async () => { await result.current.handleSaveAll(); });

            // 재조회까지 정상 완료했음을 보장 (실패 토스트가 없어야 한다)
            expect(mockShowToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
            expect(result.current.isTemplateDraft('b2')).toBe(false);
            expect(result.current.isDirty).toBe(false);
        });
    });
    describe('반 관리 모달 저장 (handleSaveGroups) — 즉시 커밋', () => {
        /** 반 목록 A/B/C, b1은 C반 배정 상태로 로드 */
        const renderWithGroups = async () => {
            mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관', beneficiaryGroups: ['A반', 'B반', 'C반'] });
            mockGetGroupsForYearMonth.mockReturnValue(['A반', 'B반', 'C반']);
            mockGetClassMatchings.mockResolvedValue([
                { id: 'c1', beneficiaryId: 'b1', group: 'C반', staffId: 's1', staffIds: ['s1'], organizationId: 'org1', yearMonth: '2023-05' },
            ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));
            return result;
        };

        it('반을 지우고 모달에서 저장하면 상단 저장을 누르지 않아도 Firestore에 반영된다', async () => {
            // 회귀 방지: 예전에는 로컬 상태만 바꿔서, 사용자가 상단 저장을 누르지 않고 화면을 떠나면
            // 지운 반이 그대로 되살아났다("반 관리에서 반을 지워도 적용이 안 된다" 제보).
            const result = await renderWithGroups();

            act(() => { result.current.setLocalGroups(['A반', 'B반']); });
            await act(async () => { await result.current.handleSaveGroups(); });

            expect(mockSaveClassMatchingsAndGroups).toHaveBeenCalledTimes(1);
            const [, , , savedGroups, savedHistory] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            expect(savedGroups).toEqual(['A반', 'B반']);
            // 이번 달 이력에 새 목록이 남고, 이전 달에는 옛 목록이 보존된다
            expect(savedHistory[0].groups).toEqual(['A반', 'B반']);
            expect(savedHistory[savedHistory.length - 1].groups).toEqual(['A반', 'B반', 'C반']);
            expect(result.current.isGroupManagerOpen).toBe(false);
        });

        it('반을 모두 지워도 빈 목록이 그대로 저장된다', async () => {
            const result = await renderWithGroups();

            act(() => { result.current.setLocalGroups([]); });
            await act(async () => { await result.current.handleSaveGroups(); });

            expect(mockSaveClassMatchingsAndGroups.mock.calls[0][3]).toEqual([]);
        });

        it('삭제된 반의 이용자 매칭은 같은 트랜잭션에서 미배정으로 바뀐다', async () => {
            // 반 목록과 매칭 정리가 따로 저장되면 없는 반을 가리키는 매칭이 남아 이용자가 화면에서 사라진다.
            //
            // 회귀 방지: 예전에는 미배정이 된 매칭 **문서를 지웠다**. 그러면 다음 조회에서 그 사람은
            // '이 달 문서 없음'이 되어 전월 배정이 다시 이월됐고, 이월된 반은 방금 지운 반이라 카드도
            // 미배정 목록도 아닌 곳으로 사라졌다 — "반을 지우면 그 반의 이용자도 함께 삭제된다" 제보.
            // 빈 문서는 "이 달은 미배정"이라는 기록이므로 남긴다(삭제 가드는 이 껍데기를 막지 않는다).
            const result = await renderWithGroups();

            act(() => { result.current.setLocalGroups(['A반', 'B반']); });
            await act(async () => { await result.current.handleSaveGroups(); });

            const [, savedMatchings, deletedIds] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            const b1 = savedMatchings.find((m: any) => m.beneficiaryId === 'b1');
            expect(b1).toMatchObject({ id: 'c1', group: '', staffId: '', staffIds: [] });
            expect(deletedIds).not.toContain('c1');
        });

        it('배정 인원이 있는 반을 지울 때는 확인을 거치고, 취소하면 저장하지 않는다', async () => {
            const result = await renderWithGroups();
            mockConfirm.mockResolvedValueOnce(false);

            act(() => { result.current.setLocalGroups(['A반', 'B반']); });
            await act(async () => { await result.current.handleSaveGroups(); });

            expect(mockConfirm).toHaveBeenCalledTimes(1);
            expect(mockSaveClassMatchingsAndGroups).not.toHaveBeenCalled();
            expect(result.current.groups).toEqual(['A반', 'B반', 'C반']);
        });

        it('배정 인원이 없는 반만 지울 때는 확인 없이 저장한다', async () => {
            const result = await renderWithGroups();

            act(() => { result.current.setLocalGroups(['A반', 'C반']); }); // 인원 없는 B반만 삭제
            await act(async () => { await result.current.handleSaveGroups(); });

            expect(mockConfirm).not.toHaveBeenCalled();
            expect(mockSaveClassMatchingsAndGroups.mock.calls[0][3]).toEqual(['A반', 'C반']);
        });

        it('미배정 이용자는 빈 매칭 문서를 만들지 않는다', async () => {
            // 회귀 방지: 예전에는 화면의 빈 행까지 전부 저장해, 반에 한 번도 배정된 적 없는
            // 이용자에게도 group:'' 문서가 생겼다. 그게 삭제 가드에 '반 매칭 1건'으로 잡혀
            // 미배정 이용자를 지울 수 없었다.
            const result = await renderWithGroups();   // b1=C반 배정, b2=미배정

            await act(async () => { await result.current.handleSaveAll(); });

            const savedMatchings = mockSaveClassMatchingsAndGroups.mock.calls[0][1];
            expect(savedMatchings.map((m: any) => m.beneficiaryId)).toEqual(['b1']);
        });

        it('이미 저장돼 있던 빈 매칭 문서는 지우지 않고 그대로 둔다', async () => {
            // 이 달 문서가 있다는 사실 자체가 "이 달은 미배정"이라는 기록이다. 지우면 다음 조회에서
            // 전월 배정이 다시 이월돼 사용자가 뺀 사람이 원래 반으로 되돌아간다.
            // 껍데기 문서가 이용자 삭제를 막지 않도록 하는 일은 삭제 가드가 맡는다
            // (`beneficiaryDeletionGuard` 가 내용 없는 매칭을 '함께 지울 것'으로 분류한다).
            mockGetOrganization.mockResolvedValue({ id: 'org1', name: '테스트 기관', beneficiaryGroups: ['A반'] });
            mockGetGroupsForYearMonth.mockReturnValue(['A반']);
            mockGetClassMatchings.mockResolvedValue([
                { id: 'legacy-empty', beneficiaryId: 'b1', group: '', staffId: '', staffIds: [], organizationId: 'org1', yearMonth: '2023-05' },
            ]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            await act(async () => { await result.current.handleSaveAll(); });

            const [, savedMatchings, deletedIds] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            expect(savedMatchings.map((m: any) => m.id)).toEqual(['legacy-empty']);
            expect(deletedIds).not.toContain('legacy-empty');
        });

        it('지난달 반 구성 불러오기 — 이 달에 빈 목록이 저장돼 있어도 되살린다', async () => {
            // 반 목록은 월별 이력이라, 이 달에서 반을 전부 지운 적이 있으면 '빈 목록' 이력이
            // 명시적으로 남는다. 그 뒤 지난달에 반을 만들어도 이 달은 자기 빈 이력을 계속 쓴다.
            // (7월에 반을 등록했는데 8월에 안 나온다는 제보)
            const thisMonth = ymOffset(0);
            const prevMonth = ymOffset(-1);
            mockGetOrganization.mockResolvedValue({
                id: 'org1',
                name: '테스트 기관',
                beneficiaryGroups: [],
                groupHistory: [
                    { yearMonth: thisMonth, groups: [] },
                    { yearMonth: prevMonth, groups: ['A반', 'B반'] },
                ],
            });
            mockGetGroupsForYearMonth.mockImplementation((_org: any, ym: string) =>
                ym === prevMonth ? ['A반', 'B반'] : []
            );
            mockGetClassMatchings.mockResolvedValue([]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.groups).toEqual([]);
            expect(result.current.prevMonthGroups).toEqual(['A반', 'B반']);

            await act(async () => { await result.current.carryOverGroupsFromPrevMonth(); });

            const [, , , savedGroups, savedHistory] = mockSaveClassMatchingsAndGroups.mock.calls[0];
            expect(savedGroups).toEqual(['A반', 'B반']);
            // 이 달 이력이 지난달 구성으로 교체된다 (지난달 이력은 그대로 둔다)
            expect(savedHistory).toEqual(expect.arrayContaining([
                { yearMonth: thisMonth, groups: ['A반', 'B반'] },
                { yearMonth: prevMonth, groups: ['A반', 'B반'] },
            ]));
        });

        it('지난달에도 반이 없으면 불러오기는 아무것도 하지 않는다', async () => {
            mockGetGroupsForYearMonth.mockReturnValue([]);
            const { result } = renderHook(() => useClassMatchingManager());
            await waitFor(() => expect(result.current.loading).toBe(false));

            await act(async () => { await result.current.carryOverGroupsFromPrevMonth(); });

            expect(mockSaveClassMatchingsAndGroups).not.toHaveBeenCalled();
        });

        it('저장에 실패하면 모달을 열어 둔 채 알린다 (입력한 목록을 잃지 않도록)', async () => {
            const result = await renderWithGroups();
            mockSaveClassMatchingsAndGroups.mockRejectedValueOnce(new Error('permission-denied'));

            act(() => { result.current.setIsGroupManagerOpen(true); });
            act(() => { result.current.setLocalGroups(['A반']); });
            await act(async () => { await result.current.handleSaveGroups(); });

            expect(mockShowToast).toHaveBeenCalledWith('저장에 실패했습니다.', 'error');
            expect(result.current.isGroupManagerOpen).toBe(true);
        });
    });
});
