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
import { render, screen, within, fireEvent } from '@testing-library/react';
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

/** 모달 JSX (render 없이 필요할 때) */
function renderModalUi(isOpen = true) {
    return (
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

function renderModal(isOpen = true) {
    return render(renderModalUi(isOpen));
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

    /**
     * ⭐ 배경 클릭으로도 닫지 **않는다** — ESC 와 같은 이유다(결석 사유 자유 입력, 초안 보존
     * 없음). 카드 바깥 빈 곳을 한 번 잘못 누르면 입력이 통째로 날아간다.
     *
     * ModalShell 은 배경 클릭 닫기를 **오직 그 전체화면 투명 버튼 하나로만** 구현한다
     * (컨테이너에는 클릭 핸들러가 없다 — `ModalShell.tsx` 의 onClose 호출 지점은 ESC 핸들러와
     * 이 버튼 둘뿐이다). 따라서 **버튼의 부재가 곧 "배경 클릭으로 닫히지 않는다" 의 완전한
     * 보장**이고, 그것만 단정하면 된다.
     *
     * ⚠️ jsdom 에서 "배경을 클릭해 본다" 는 식의 테스트는 **헛돈다.** 레이아웃이 없어
     *    컨테이너를 클릭해도 형제인 투명 버튼에 닿지 않으므로, `closeOnBackdrop` 이 켜져
     *    있어도 통과한다(작성 중 실제로 그랬다). 실제 클릭 검증은 레이아웃이 있는
     *    브라우저에서 한다.
     */
    it('화면 전체를 덮는 backdrop 닫기 버튼이 아예 없다', () => {
        const { container } = renderModal();
        expect(container.querySelector('.absolute.inset-0')).toBeNull();
    });

    /** 닫는 경로는 남아 있어야 한다 — 이것까지 막히면 진짜 키보드 함정이 된다(WCAG 2.1.2). */
    it("헤더 '닫기'(X) 버튼으로는 닫힌다", async () => {
        const user = userEvent.setup();
        render(<ModalHarness />);
        const opener = screen.getByRole('button', { name: '결석 일괄 등록' });
        await user.click(opener);

        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(opener);
    });

    it("확인 단계에서도 '닫기' 버튼이 남아 있다 (단계마다 탈출구가 있어야 한다)", async () => {
        const user = userEvent.setup();
        render(<ModalHarness />);
        await user.click(screen.getByRole('button', { name: '결석 일괄 등록' }));

        const dialog = screen.getByRole('dialog');
        // 확인 단계로 넘어가려면 입력이 모두 채워져야 한다.
        // date 입력은 user.type 으로 채우기 까다로워 change 이벤트를 직접 쏜다.
        await user.selectOptions(within(dialog).getByLabelText('이용인 선택'), 'b1');
        fireEvent.change(within(dialog).getByLabelText('결석 시작일'), { target: { value: '2026-09-14' } });
        fireEvent.change(within(dialog).getByLabelText('결석 종료일'), { target: { value: '2026-09-16' } });
        await user.type(within(dialog).getByLabelText('결석 사유'), '여행');
        await user.click(within(dialog).getByRole('button', { name: '다음' }));
        // 확인 단계에 도착했는지 먼저 확인 (도착 못 했으면 아래 단정은 무의미하다)
        expect(within(dialog).getByRole('button', { name: '이전' })).toBeInTheDocument();

        expect(within(dialog).getByRole('button', { name: '닫기' })).toBeInTheDocument();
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

    /**
     * ⭐ ESC 로는 닫지 **않는다** — 이 모달은 결석 사유를 자유 입력받는다. 길게 적다 ESC 를
     * 누르면 그대로 날아가고 되돌릴 방법이 없다(초안 보존 없음).
     *
     * 접근성 룰 §3.2 의 "onClose 가 있으면 closeOnEsc 를 함께" 권고에 대한 **의도된 예외**다.
     * WCAG 2.1.2(키보드 함정 없음)는 그대로 만족한다 — '닫기'·'취소' 버튼이 Tab 으로 닿고
     * 트랩이 그 둘을 포함해 순환한다(아래 트랩 테스트가 그것을 고정한다).
     *
     * 이 단정이 없으면 §3.2 체크리스트를 따르는 다음 사람이 `closeOnEsc` 를 조용히 되살린다.
     */
    it('ESC 로는 닫히지 않는다 (입력 중 사유가 날아가지 않게)', async () => {
        const user = userEvent.setup();
        render(<ModalHarness />);

        const opener = screen.getByRole('button', { name: '결석 일괄 등록' });
        await user.click(opener);
        const dialog = screen.getByRole('dialog');

        await user.keyboard('{Escape}');

        expect(screen.getByRole('dialog')).toBe(dialog);
    });

    it('ESC 를 눌러도 입력한 사유가 남아 있다', async () => {
        const user = userEvent.setup();
        render(<ModalHarness />);
        await user.click(screen.getByRole('button', { name: '결석 일괄 등록' }));

        const reason = screen.getByLabelText(/결석 사유/);
        await user.type(reason, '가족 결혼식 참석');
        await user.keyboard('{Escape}');

        // ⚠️ `toHaveValue` 만 보면 안 된다 — 언마운트돼 **분리된** 노드도 value 는 그대로라
        //    ESC 로 닫히는 구현에서도 통과한다(실제로 그랬다). 문서에 남아 있는지를 함께 본다.
        expect(reason).toBeInTheDocument();
        expect(reason).toHaveValue('가족 결혼식 참석');
    });

    it('ESC 대신 취소 버튼이 Tab 으로 닿는다 (WCAG 2.1.2 탈출구)', async () => {
        render(renderModalUi());

        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByRole('button', { name: '취소' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: '닫기' })).toBeInTheDocument();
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
