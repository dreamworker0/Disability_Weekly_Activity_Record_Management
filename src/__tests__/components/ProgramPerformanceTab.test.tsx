import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ProgramPerformanceTab from '../../components/admin/ProgramPerformanceTab';
import { useProgramPerformance } from '../../hooks/useProgramPerformance';
import { useBeneficiaries } from '../../hooks/firestore/useBeneficiaries';
import { buildProgramCategoryMap } from '../../lib/activityPlanProgramCategory';
import type { Program } from '../../types/program';
import type { Beneficiary } from '../../types/beneficiary';
import type { ActivityRecord } from '../../types/activityRecord';

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({ userData: { id: 'u1', organizationId: 'org1', role: 'admin' } }),
}));
const showToast = vi.fn();
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../hooks/useProgramPerformance', () => ({ useProgramPerformance: vi.fn() }));
vi.mock('../../hooks/firestore/useBeneficiaries', () => ({ useBeneficiaries: vi.fn() }));

const downloadSpy = vi.fn().mockResolvedValue(undefined);
vi.mock('../../lib/excel/programPerformanceExcel', () => ({
    downloadProgramPerformanceExcel: (...args: unknown[]) => downloadSpy(...args),
}));

const THIS_MONTH = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

function beneficiary(id: string, name: string): Beneficiary {
    return {
        id, orgId: 'org1', name, birthDate: '1990-01-01', gender: '남',
        allottedHours: 132, disabilityType: '지적장애', isActive: true,
        terminationDate: '', registrationDate: '', history: [], assignedStaffUids: [],
    } as unknown as Beneficiary;
}

function record(beneficiaryId: string, day: string, programCategory: string): ActivityRecord {
    return {
        id: `${beneficiaryId}-${day}-${programCategory}`, orgId: 'org1', beneficiaryId,
        beneficiaryName: beneficiaryId, date: `${THIS_MONTH}-${day}`, programCategory,
        supportContent: '', paymentApproved: false, paymentModified: false,
        createdBy: 'u1', createdAt: '', updatedAt: '', status: 'completed',
    } as unknown as ActivityRecord;
}

const programs: Program[] = [
    { id: 'p1', orgId: 'org1', subCategory: '음악놀이', midCategory: '음악활동', mainCategory: '내부', isActive: true, createdAt: '' },
    { id: 'p2', orgId: 'org1', subCategory: '산책', midCategory: '신체활동', mainCategory: '외부', isActive: true, createdAt: '' },
];

function setup(records: ActivityRecord[]) {
    vi.mocked(useBeneficiaries).mockReturnValue({
        beneficiaries: [beneficiary('b1', '김민준'), beneficiary('b2', '이서윤')],
        setBeneficiaries: vi.fn(),
        loading: false,
        error: null,
    });
    vi.mocked(useProgramPerformance).mockReturnValue({
        records,
        categoryMap: buildProgramCategoryMap(programs),
        loading: false,
        error: null,
        refetch: vi.fn(),
    });
}

describe('ProgramPerformanceTab', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('대분류·중분류별로 건수·실인원·연인원을 표로 낸다', () => {
        setup([
            record('b1', '05', '음악놀이'),
            record('b2', '05', '음악놀이'),
            record('b1', '12', '산책'),
        ]);
        render(<ProgramPerformanceTab />);

        const musicRow = screen.getByRole('row', { name: /음악활동/ });
        expect(within(musicRow).getByText('내부')).toBeInTheDocument();
        // 건수 2 · 실인원 2 · 연인원 2 (한 달이므로 실인원과 같다)
        expect(within(musicRow).getAllByText('2')).toHaveLength(3);

        const walkRow = screen.getByRole('row', { name: /신체활동/ });
        expect(within(walkRow).getByText('외부')).toBeInTheDocument();
    });

    it('합계는 각 열의 단순 합으로 보여주고, 중복 제거 값은 참고로 덧붙인다', () => {
        setup([
            record('b1', '05', '음악놀이'),
            record('b1', '12', '산책'),
        ]);
        render(<ProgramPerformanceTab />);

        // 같은 사람이 두 분류에 참여 → 단순 합이라 2명
        expect(screen.getByText('총 이용 건수').parentElement).toHaveTextContent('2건');
        expect(screen.getByText('총 연인원').parentElement).toHaveTextContent('2명');
        expect(screen.getByText('총 연인원').parentElement).toHaveTextContent('실인원 2명');
        // 기준이 갈리는 경우에만 중복 제거 값을 참고로 노출한다
        expect(screen.getByText(/중복을 제거하면 실인원 1명/)).toBeInTheDocument();
    });

    it('단순 합과 중복 제거 값이 같으면 참고 문구를 띄우지 않는다', () => {
        setup([record('b1', '05', '음악놀이')]);
        render(<ProgramPerformanceTab />);

        expect(screen.queryByText(/중복을 제거하면/)).not.toBeInTheDocument();
    });

    it('이용자 체크를 해제하면 그 사람의 실적이 빠진다', () => {
        setup([
            record('b1', '05', '음악놀이'),
            record('b2', '05', '음악놀이'),
        ]);
        render(<ProgramPerformanceTab />);

        expect(screen.getByText('총 이용 건수').parentElement).toHaveTextContent('2건');

        fireEvent.click(screen.getByRole('checkbox', { name: '이서윤 실적 집계 포함' }));

        expect(screen.getByText('총 이용 건수').parentElement).toHaveTextContent('1건');
        expect(screen.getByText('선택 이용자 수').parentElement).toHaveTextContent('1명');
    });

    it('분류표에 없는 프로그램은 미분류로 집계하고 안내를 띄운다', () => {
        setup([record('b1', '05', '요가교실')]);
        render(<ProgramPerformanceTab />);

        expect(screen.getByRole('status')).toHaveTextContent('요가교실');
        expect(screen.getByRole('row', { name: /요가교실/ })).toBeInTheDocument();
    });

    it('기록이 없으면 빈 상태를 알리고, 엑셀 내려받기는 막는다', async () => {
        setup([]);
        render(<ProgramPerformanceTab />);

        expect(screen.getByText('선택한 기간·이용자의 프로그램 참여 기록이 없습니다.')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '프로그램 참여 실적 엑셀 내려받기' }));
        expect(downloadSpy).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('내려받을 실적이 없습니다'), 'warning');
    });

    it('엑셀 내려받기에 조회 기간과 선택 이용자를 함께 넘긴다', async () => {
        setup([record('b1', '05', '음악놀이')]);
        render(<ProgramPerformanceTab />);

        fireEvent.click(screen.getByRole('button', { name: '이번 달만 선택' }));
        fireEvent.click(screen.getByRole('button', { name: '프로그램 참여 실적 엑셀 내려받기' }));

        expect(downloadSpy).toHaveBeenCalledTimes(1);
        const arg = downloadSpy.mock.calls[0][0] as { periodLabel: string; beneficiaryNames: string[] };
        expect(arg.periodLabel).toMatch(/^\d{4}년 \d{1,2}월$/);
        expect(arg.beneficiaryNames).toEqual(['김민준', '이서윤']);
    });
});
