/**
 * ModalShell 의 포커스 동작 테스트.
 *
 * axe 로는 잡히지 않는 항목이다 — 포커스 트랩·포커스 이동·복귀는 정적 마크업 검사로
 * 판정할 수 없어 "항상 수동 확인" 목록에 있었다(accessibility 룰 §5). 여기서 그 셋을
 * 자동 회귀로 바꾼다.
 *
 * jsdom 은 브라우저의 기본 Tab 이동을 구현하지 않는다. 그래서 이 테스트는
 * **ModalShell 의 keydown 핸들러가 무엇을 하는가**(preventDefault + 지정 요소로 focus)를
 * 검증한다 — 트랩 로직 자체가 검증 대상이고, 브라우저 기본 동작은 대상이 아니다.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import ModalShell from '../../components/common/ModalShell';

/** 카드 안에 버튼 셋을 둔 표준 모달 */
function ThreeButtonModal({ isOpen = true }: { isOpen?: boolean }) {
    return (
        <ModalShell isOpen={isOpen} ariaLabel="테스트 모달">
            <button type="button">첫째</button>
            <button type="button">둘째</button>
            <button type="button">셋째</button>
        </ModalShell>
    );
}

describe('ModalShell — 다이얼로그 시맨틱', () => {
    it('role=dialog + aria-modal 을 달아 배경을 읽지 않게 한다', () => {
        render(<ThreeButtonModal />);
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toHaveAttribute('aria-label', '테스트 모달');
    });

    it('ariaLabelledBy 를 주면 aria-label 대신 그것을 쓴다 (둘이 겹치면 label 이 이긴다)', () => {
        render(
            <ModalShell isOpen ariaLabelledBy="t" ariaLabel="무시될 라벨">
                <h2 id="t">제목</h2>
            </ModalShell>
        );
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveAttribute('aria-labelledby', 't');
        expect(dialog).not.toHaveAttribute('aria-label');
    });

    it('backdrop 닫기 버튼은 탭 순서·스크린리더에서 빠진다', () => {
        const { container } = render(
            <ModalShell isOpen closeOnBackdrop onClose={() => {}} ariaLabel="m">
                <button type="button">확인</button>
            </ModalShell>
        );
        // aria-hidden 이라 role 쿼리로는 안 잡히는 것이 정상 — DOM 에서 직접 찾는다.
        const backdrop = container.querySelector('button[aria-hidden="true"]');
        expect(backdrop).not.toBeNull();
        expect(backdrop).toHaveAttribute('tabindex', '-1');
    });
});

describe('ModalShell — 포커스 이동과 복귀', () => {
    it('열릴 때 카드 안 첫 포커스 대상으로 옮긴다', () => {
        render(<ThreeButtonModal />);
        expect(screen.getByRole('button', { name: '첫째' })).toHaveFocus();
    });

    it('포커스 대상이 없으면 카드 자체가 포커스를 받는다', () => {
        render(
            <ModalShell isOpen ariaLabel="안내">
                <p>저장되었습니다.</p>
            </ModalShell>
        );
        expect(screen.getByRole('dialog')).toHaveFocus();
    });

    it('닫힐 때 모달을 연 요소로 포커스를 되돌린다', async () => {
        const user = userEvent.setup();
        function Harness() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>열기</button>
                    <ModalShell isOpen={open} ariaLabel="m">
                        <button type="button" onClick={() => setOpen(false)}>닫기</button>
                    </ModalShell>
                </>
            );
        }
        render(<Harness />);
        const opener = screen.getByRole('button', { name: '열기' });

        await user.click(opener);
        expect(screen.getByRole('button', { name: '닫기' })).toHaveFocus();

        await user.click(screen.getByRole('button', { name: '닫기' }));
        // 복귀가 없으면 포커스가 body 로 떨어져 키보드 사용자는 처음부터 Tab 해야 한다.
        expect(opener).toHaveFocus();
    });
});

describe('ModalShell — 포커스 트랩', () => {
    it('마지막 요소에서 Tab 을 누르면 첫 요소로 돌아온다', async () => {
        const user = userEvent.setup();
        render(<ThreeButtonModal />);
        const [first, , third] = ['첫째', '둘째', '셋째'].map((n) =>
            screen.getByRole('button', { name: n })
        );

        third.focus();
        await user.tab();
        expect(first).toHaveFocus();
    });

    it('첫 요소에서 Shift+Tab 을 누르면 마지막 요소로 간다', async () => {
        const user = userEvent.setup();
        render(<ThreeButtonModal />);
        const first = screen.getByRole('button', { name: '첫째' });
        const third = screen.getByRole('button', { name: '셋째' });

        first.focus();
        await user.tab({ shift: true });
        expect(third).toHaveFocus();
    });

    it('카드 밖에 포커스가 있으면 Tab 이 카드 안으로 끌어온다', async () => {
        const user = userEvent.setup();
        render(
            <>
                <button type="button">모달 밖 버튼</button>
                <ThreeButtonModal />
            </>
        );
        const outside = screen.getByRole('button', { name: '모달 밖 버튼' });
        outside.focus();

        await user.tab();
        expect(screen.getByRole('button', { name: '첫째' })).toHaveFocus();
    });

    it('disabled 버튼은 트랩의 정지점에서 제외한다', async () => {
        const user = userEvent.setup();
        render(
            <ModalShell isOpen ariaLabel="m">
                <button type="button">첫째</button>
                <button type="button" disabled>저장 중</button>
                <button type="button">마지막</button>
            </ModalShell>
        );
        const last = screen.getByRole('button', { name: '마지막' });
        last.focus();
        await user.tab();
        expect(screen.getByRole('button', { name: '첫째' })).toHaveFocus();
    });
});

describe('ModalShell — ESC 닫기 (기존 동작 보존)', () => {
    it('closeOnEsc 를 켜면 ESC 로 닫힌다', async () => {
        const user = userEvent.setup();
        let closed = false;
        render(
            <ModalShell isOpen closeOnEsc onClose={() => { closed = true; }} ariaLabel="m">
                <button type="button">확인</button>
            </ModalShell>
        );
        await user.keyboard('{Escape}');
        expect(closed).toBe(true);
    });

    it('closeOnEsc 기본값(off)에서는 ESC 가 아무 일도 하지 않는다', async () => {
        const user = userEvent.setup();
        let closed = false;
        render(
            <ModalShell isOpen onClose={() => { closed = true; }} ariaLabel="m">
                <button type="button">확인</button>
            </ModalShell>
        );
        await user.keyboard('{Escape}');
        expect(closed).toBe(false);
    });
});
