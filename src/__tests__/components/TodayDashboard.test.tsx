import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TodayDashboard from '../../components/employee/TodayDashboard';

// 1. Navigation 모킹
vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('react-router-dom');
    return {
        ...actual,
        useNavigate: () => vi.fn(),
    };
});

// 2. Auth 모킹
vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'test-user-123' },
        userData: { welcomeDismissed: true, organizationId: 'test-org', id: 'emp-1' },
    }),
}));

// 3. 비즈니스 훅 모킹
let mockUseTodayDashboardReturn: Record<string, unknown> = {};

// 컴포넌트는 fetchedDateStr !== 선택 날짜면 전환 스피너를 띄운다.
// 날짜 자동 보정을 검증하려면 훅이 '그 날짜 데이터를 이미 받은 상태'여야 하므로,
// mock 이 요청받은 날짜를 그대로 응답한 것처럼 흉내낸다.
vi.mock('../../hooks/useTodayDashboard', () => ({
    useTodayDashboard: (target: Date) => ({
        ...mockUseTodayDashboardReturn,
        fetchedDateStr: mockUseTodayDashboardReturn.followSelectedDate
            ? `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`
            : mockUseTodayDashboardReturn.fetchedDateStr,
    })
}));

describe('TodayDashboard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseTodayDashboardReturn = {
            isLoading: false,
            plans: [],
            beneficiaries: {},
            myMatchings: [],
            myGroups: [],
            todayRecords: [],
            holidays: [],
            refresh: vi.fn(),
            fetchedDateStr: '2026-05-07'
        };
        // 현재 시간을 2026-05-07로 고정 (옵셔널)
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 4, 7)); // 2026년 5월 7일 (달은 0-indexed)
    });

    it('로딩 중일 때 로딩 인디케이터가 표시된다', () => {
        mockUseTodayDashboardReturn.isLoading = true;
        render(
            <MemoryRouter>
                <TodayDashboard />
            </MemoryRouter>
        );
        expect(screen.getByText('⏳')).toBeInTheDocument();
    });

    it('로딩 완료 시 메인 타이틀이 정상적으로 렌더링된다', () => {
        render(
            <MemoryRouter>
                <TodayDashboard />
            </MemoryRouter>
        );
        expect(screen.getByText(/이용자 목록/i)).toBeInTheDocument();
    });

    it('데이터가 없을 때 기본 렌더링이 크래시 없이 동작한다', () => {
        const { container } = render(
            <MemoryRouter>
                <TodayDashboard />
            </MemoryRouter>
        );
        expect(container).toBeInTheDocument();
    });

    /**
     * 주말·공휴일에 앱을 열면 아무것도 없는 휴무일 화면이 떴다("주말에 운영하지 않는데
     * 일요일이 나온다"). 활동지원사가 그때 볼 것은 가장 최근 운영일이므로 그 날로 연다.
     */
    describe('휴무일 진입 시 첫 화면 날짜', () => {
        beforeEach(() => {
            mockUseTodayDashboardReturn.followSelectedDate = true;
        });

        it('일요일에 열면 직전 금요일을 연다', () => {
            vi.setSystemTime(new Date(2026, 7, 16)); // 2026-08-16 (일)
            render(
                <MemoryRouter>
                    <TodayDashboard />
                </MemoryRouter>
            );
            expect(screen.getByText(/2026년 8월 14일 \(금요일\)/)).toBeInTheDocument();
            expect(screen.getByText(/휴무일/)).toBeInTheDocument();
        });

        it('토요일에 열어도 직전 금요일을 연다', () => {
            vi.setSystemTime(new Date(2026, 7, 15)); // 2026-08-15 (토)
            render(
                <MemoryRouter>
                    <TodayDashboard />
                </MemoryRouter>
            );
            expect(screen.getByText(/2026년 8월 14일 \(금요일\)/)).toBeInTheDocument();
        });

        it('평일에는 오늘을 그대로 열고 안내도 띄우지 않는다', () => {
            vi.setSystemTime(new Date(2026, 7, 13)); // 2026-08-13 (목)
            render(
                <MemoryRouter>
                    <TodayDashboard />
                </MemoryRouter>
            );
            expect(screen.getByText(/2026년 8월 13일 \(목요일\)/)).toBeInTheDocument();
            expect(screen.queryByText(/휴무일/)).not.toBeInTheDocument();
        });

        it('휴무일 안내의 "오늘 보기"를 누르면 오늘로 돌아간다', () => {
            // 가짜 타이머를 쓰는 파일이라 userEvent 대신 동기 fireEvent 로 누른다
            vi.setSystemTime(new Date(2026, 7, 16)); // 일요일
            render(
                <MemoryRouter>
                    <TodayDashboard />
                </MemoryRouter>
            );

            fireEvent.click(screen.getByRole('button', { name: '오늘 보기' }));

            expect(screen.getByText(/2026년 8월 16일 \(일요일\)/)).toBeInTheDocument();
            expect(screen.queryByText(/휴무일/)).not.toBeInTheDocument();
        });

        it('오늘이 공휴일이면 휴일 목록을 반영해 직전 운영일로 옮긴다', () => {
            vi.setSystemTime(new Date(2026, 7, 17)); // 2026-08-17 (월) — 공휴일로 가정
            mockUseTodayDashboardReturn.holidays = { '2026-08-17': '임시공휴일' };
            render(
                <MemoryRouter>
                    <TodayDashboard />
                </MemoryRouter>
            );

            expect(screen.getByText(/2026년 8월 14일 \(금요일\)/)).toBeInTheDocument();
        });
    });
});
