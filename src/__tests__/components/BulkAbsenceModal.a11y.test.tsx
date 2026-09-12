/**
 * 결석 일괄 등록 모달의 접근성 — 키보드 이동·포커스 트랩·복귀·오류 안내.
 *
 * ## 왜 E2E 가 아니라 컴포넌트 테스트인가
 *
 * 이 모달은 **로그인 뒤 관리자 화면**에만 뜬다. mock E2E(`npm run test:e2e`)는 비로그인
 * 화면만 렌더하므로 닿지 않고, 인증 E2E(`npm run test:e2e:emulator`)는 `ci.yml` 상
 * **master push 에서만** 돈다 — 즉 거기에 두면 접근성 회귀가 **머지된 뒤에야** 보인다.
 *
 * 컴포넌트 테스트는 모든 PR 에서 돌고(`npm test`), 프리커밋의 `vitest related` 에도 걸린다.
 * 게다가 포커스 트랩·복귀는 실제 브라우저 없이도 **핸들러 동작**으로 결정적으로 검증된다
 * (`ModalShell.a11y.test.tsx` 와 같은 방식). 그래서 이쪽을 택했다.
 *
 * ## 이 파일이 잡아낸 것 (2026-09)
 *
 * 이 모달은 공통 `ModalShell` 을 쓰지 않고 backdrop·카드 마크업을 직접 그렸다. 그래서
 * `ModalShell` 이 모든 모달에 보장하는 것을 **하나도** 갖고 있지 않았다:
 *   - `role="dialog"` · `aria-modal` 없음 → 스크린리더가 배경을 계속 읽는다
 *   - 열릴 때 포커스 이동 없음 → 키보드 사용자는 모달이 열린 줄 모른다
 *   - 포커스 트랩 없음 → Tab 이 배경 화면으로 새어 나간다
 *   - 닫힐 때 포커스 복귀 없음 → 포커스가 body 로 떨어진다
 *   - 화면 전체를 덮는 투명 '닫기' 버튼이 **탭 순서 첫 정지점**이었다
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';

vi.mock('../../lib/firestore/bulkAbsence', () => ({
    bulkCreateAbsenceRecords: vi.fn(async () => ({ createdDates: [], skippedDates: [] })),
    bulkDeleteAbsenceRecords: vi.fn(async () => ({ deletedIds: [], conflicts: [] })),
    BulkAbsenceOfflineError: class extends Error {},
    absenceRecordId: (b: string, d: string, s: string | null) => `${b}__${d}__${s ?? 'absent'}`,
}));
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

import BulkAbsenceModal from '../../components/admin/BulkAbsenceModal';
import type { Beneficiary } from '../../types/beneficiary';

const beneficiaries = [
    { id: 'b1', name: '홍길동' },
    { id: 'b2', name: '김이음' },
] as Beneficiary[];

function renderModal(isOpen = true) {
    return render(
        <BulkAbsenceModal
            isOpen={isOpen}
            onClose={() => {}}
            beneficiaries={beneficiaries}
            records={[]}
            setRecords={() => {}}
            organizationId="org-1"
            userId="u-1"
            holidays={{}}
            templateSlots={['오전', '오후']}
        />
    );
}

/** 모달을 버튼으로 여닫는 하네스 — 포커스 복귀 검증용. */
function ModalHarness() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>결석 일괄 등록</button>
            <BulkAbsenceModal
                isOpen={open}
                onClose={() => setOpen(false)}
                beneficiaries={beneficiaries}
                records={[]}
                setRecords={() => {}}
                organizationId="org-1"
                userId="u-1"
                holidays={{}}
                templateSlots={['오전']}
            />
        </>
    );
}

beforeEach(() => vi.clearAllMocks());

describe('BulkAbsenceModal — 다이얼로그 시맨틱', () => {
    it('role=dialog + aria-modal 을 달아 배경을 읽지 않게 한다', () => {
        renderModal();
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-modal', 'true');
    });

    it('다이얼로그에 접근 가능한 이름이 있다 (무엇이 열렸는지 읽힌다)', () => {
        renderModal();
        expect(screen.getByRole('dialog')).toHaveAccessibleName(/연속 결석 등록/);
    });

    it('닫혀 있으면 아무것도 렌더하지 않는다', () => {
        renderModal(false);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('화면 전체를 덮는 backdrop 은 탭 순서·스크린리더에서 빠진다', () => {
        const { container } = renderModal();
        const backdrop = container.querySelector('.absolute.inset-0');
        // 있어도 되지만, 있다면 반드시 탭 순서 밖이어야 한다.
        if (backdrop) {
            expect(backdrop).toHaveAttribute('aria-hidden', 'true');
            expect(backdrop).toHaveAttribute('tabindex', '-1');
        }
    });
});

describe('BulkAbsenceModal — 폼 레이블 연결', () => {
    it('이용인 선택은 레이블로 찾을 수 있다 (placeholder 가 아니라 label)', () => {
        renderModal();
        expect(screen.getByLabelText(/이용인 선택/)).toBeInTheDocument();
    });

    it('결석 기간의 시작·종료 입력이 각각 구분되는 이름을 가진다', () => {
        renderModal();
        // 같은 이름의 입력이 둘이면 음성 입력·스크린리더 사용자가 지목할 수 없다.
        expect(screen.getByLabelText(/결석 시작일/)).toBeInTheDocument();
        expect(screen.getByLabelText(/결석 종료일/)).toBeInTheDocument();
    });

    it('결석 사유 입력이 레이블과 연결돼 있다', () => {
        renderModal();
        expect(screen.getByLabelText(/결석 사유/)).toBeInTheDocument();
    });

    it('되돌리기 탭의 입력도 레이블과 연결돼 있다', async () => {
        const user = userEvent.setup();
        renderModal();
        await user.click(screen.getByRole('tab', { name: /되돌리기/ }));

        expect(screen.getByLabelText(/되돌릴 이용인/)).toBeInTheDocument();
        expect(screen.getByLabelText(/되돌릴 시작일/)).toBeInTheDocument();
        expect(screen.getByLabelText(/되돌릴 종료일/)).toBeInTheDocument();
    });
});

describe('BulkAbsenceModal — 탭 전환', () => {
    it('탭이 role=tab 과 선택 상태를 노출한다', async () => {
        const user = userEvent.setup();
        renderModal();

        const register = screen.getByRole('tab', { name: /결석 등록/ });
        const revert = screen.getByRole('tab', { name: /되돌리기/ });
        expect(register).toHaveAttribute('aria-selected', 'true');
        expect(revert).toHaveAttribute('aria-selected', 'false');

        await user.click(revert);
        expect(revert).toHaveAttribute('aria-selected', 'true');
        expect(register).toHaveAttribute('aria-selected', 'false');
    });
});

describe('BulkAbsenceModal — 포커스', () => {
    it('열릴 때 다이얼로그 안으로 포커스가 들어간다', () => {
        renderModal();
        const dialog = screen.getByRole('dialog');
        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('Tab 이 다이얼로그 밖으로 새어 나가지 않는다 (포커스 트랩)', async () => {
        const user = userEvent.setup();
        render(
            <>
                <button type="button">배경 버튼</button>
                <BulkAbsenceModal
                    isOpen
                    onClose={() => {}}
                    beneficiaries={beneficiaries}
                    records={[]}
                    setRecords={() => {}}
                    organizationId="org-1"
                    userId="u-1"
                    holidays={{}}
                    templateSlots={['오전']}
                />
            </>
        );

        const dialog = screen.getByRole('dialog');
        const focusables = within(dialog).getAllByRole('button');
        // 마지막 정지점에서 Tab 을 누르면 배경이 아니라 다이얼로그 처음으로 돌아와야 한다.
        focusables[focusables.length - 1].focus();
        await user.tab();
        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('닫힐 때 모달을 연 요소로 포커스를 되돌린다', async () => {
        const user = userEvent.setup();
        render(<ModalHarness />);

        const opener = screen.getByRole('button', { name: '결석 일괄 등록' });
        opener.focus();
        await user.click(opener);
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(opener);
    });
});

describe('BulkAbsenceModal — axe 스모크', () => {
    it('등록 탭에 접근성 위반이 없다', async () => {
        const { container } = renderModal();
        expect(await axe(container)).toHaveNoViolations();
    });

    it('되돌리기 탭에 접근성 위반이 없다', async () => {
        const user = userEvent.setup();
        const { container } = renderModal();
        await user.click(screen.getByRole('tab', { name: /되돌리기/ }));
        expect(await axe(container)).toHaveNoViolations();
    });
});
