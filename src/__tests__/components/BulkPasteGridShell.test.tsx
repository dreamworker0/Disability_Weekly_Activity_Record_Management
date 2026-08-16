import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BulkPasteGridShell from '../../components/admin/common/BulkPasteGridShell';

/**
 * 안내 배너 접기 — 일괄 등록 모달은 안내가 화면 위쪽을 크게 차지해 정작 입력 그리드가
 * 몇 줄밖에 보이지 않는다는 제보가 있었다. 접힘 상태는 기기에 남아 다음에 열 때도 유지된다.
 */
const renderShell = (props?: Partial<React.ComponentProps<typeof BulkPasteGridShell>>) =>
    render(
        <BulkPasteGridShell
            isOpen
            title="당사자 일괄 관리 및 등록 (엑셀 붙여넣기 지원)"
            onClose={vi.fn()}
            onSave={vi.fn()}
            onAddRow={vi.fn()}
            onPaste={vi.fn()}
            loading={false}
            maxWidthClass="max-w-6xl"
            guideStorageKey="beneficiary"
            guideContent={<p>1. 엑셀에서 아래 열 순서에 맞춰 데이터를 작성하고 복사하세요.</p>}
            headerCells={<th>이름</th>}
            footerCountText="0건 저장 가능"
            {...props}
        >
            <tr><td>행</td></tr>
        </BulkPasteGridShell>
    );

const guideToggle = () => screen.getByRole('button', { name: /복사\/붙여넣기 가이드/ });
const guideBody = () => screen.queryByText('1. 엑셀에서 아래 열 순서에 맞춰 데이터를 작성하고 복사하세요.');

describe('BulkPasteGridShell — 안내 배너 접기', () => {
    beforeEach(() => {
        localStorage.clear();
        cleanup();
    });

    it('처음 열면 안내가 펼쳐져 있다 (처음 쓰는 사람에게는 안내가 필요하다)', () => {
        renderShell();

        expect(guideToggle()).toHaveAttribute('aria-expanded', 'true');
        expect(guideBody()).toBeInTheDocument();
    });

    it('제목 줄을 누르면 접히고, 다시 누르면 펼쳐진다', async () => {
        const user = userEvent.setup();
        renderShell();

        await user.click(guideToggle());
        expect(guideToggle()).toHaveAttribute('aria-expanded', 'false');
        expect(guideBody()).not.toBeInTheDocument();
        // 접어도 제목 줄은 남아 다시 펼칠 수 있어야 한다
        expect(screen.getByText('엑셀(스프레드시트) 복사/붙여넣기 가이드')).toBeInTheDocument();

        await user.click(guideToggle());
        expect(guideToggle()).toHaveAttribute('aria-expanded', 'true');
        expect(guideBody()).toBeInTheDocument();
    });

    it('접은 상태는 다음에 열 때도 유지된다', async () => {
        const user = userEvent.setup();
        const first = renderShell();
        await user.click(guideToggle());
        first.unmount();

        renderShell();
        expect(guideToggle()).toHaveAttribute('aria-expanded', 'false');
        expect(guideBody()).not.toBeInTheDocument();
    });

    it('접힘 상태는 모달별로 따로 기억한다 (안내 분량이 서로 다르다)', async () => {
        const user = userEvent.setup();
        const first = renderShell();
        await user.click(guideToggle());   // 당사자 모달만 접음
        first.unmount();

        renderShell({ guideStorageKey: 'program' });
        expect(guideToggle()).toHaveAttribute('aria-expanded', 'true');
    });

    it('접혀 있어도 입력 그리드와 저장 버튼은 그대로 쓸 수 있다', async () => {
        const user = userEvent.setup();
        const onSave = vi.fn();
        renderShell({ onSave });

        await user.click(guideToggle());

        expect(screen.getByRole('columnheader', { name: '이름' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: '일괄 저장' }));
        expect(onSave).toHaveBeenCalledTimes(1);
    });
});
