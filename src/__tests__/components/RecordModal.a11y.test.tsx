/**
 * 활동 일지 모달(RecordModal) — 대화상자 접근성.
 *
 * 지원사의 핵심 흐름이다. 한때 손으로 짠 div 라 role="dialog"·포커스 트랩·포커스 복귀가 없었다.
 * 자유 입력(활동 내용·결석 사유)을 받는데 초안 보존 장치가 없어 ESC 로는 닫지 않는다(§3.2 예외).
 * 실제 브라우저 동작(모바일 하단 시트 등)은 e2e/emulator/record-modal-a11y.spec.ts 가 본다.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import RecordModal, { type ModalState, type RecordFormData } from '../../components/employee/TodayDashboard/RecordModal';

const MODAL: ModalState = {
    mode: 'create',
    source: 'matching',
    beneficiaryId: 'b1',
    defaultStartTime: '09:00',
    defaultEndTime: '16:00',
};

const EMPTY: RecordFormData = {
    bodyTemp: '',
    supportContent: '',
    notes: '',
    startTime: '09:00',
    endTime: '16:00',
    attendance: 'present',
};

/** 여는 버튼 + 모달 — 부모(TodayDashboard)처럼 조건부로 마운트한다 */
function Harness() {
    const [open, setOpen] = useState(false);
    const [data, setData] = useState(EMPTY);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>홍길동 기록 추가</button>
            {open && (
                <RecordModal
                    activeModal={MODAL}
                    onClose={() => setOpen(false)}
                    onSave={(e) => e.preventDefault()}
                    isReadOnly={false}
                    recordData={data}
                    setRecordData={setData}
                    beneficiaryName="홍길동"
                />
            )}
        </>
    );
}

describe('RecordModal — 대화상자', () => {
    it('제목으로 이름 붙은 modal dialog 로 열리고 포커스가 안으로 들어간다', async () => {
        render(<Harness />);
        await userEvent.click(screen.getByRole('button', { name: '홍길동 기록 추가' }));
        const dialog = screen.getByRole('dialog', { name: '활동 일지 작성' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('ESC 로는 닫히지 않는다 — 입력 중인 내용이 한 번에 날아가지 않게', async () => {
        render(<Harness />);
        await userEvent.click(screen.getByRole('button', { name: '홍길동 기록 추가' }));
        await userEvent.keyboard('{Escape}');
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('화면 전체를 덮는 backdrop 닫기 버튼이 없다 (바깥 클릭으로도 안 닫힌다)', async () => {
        const { container } = render(<Harness />);
        await userEvent.click(screen.getByRole('button', { name: '홍길동 기록 추가' }));
        // ModalShell 은 배경 닫기를 이 투명 버튼 하나로만 구현한다 — 부재를 보면 충분하다(§3.2)
        expect(container.ownerDocument.querySelector('button.absolute.inset-0')).toBeNull();
    });

    it('닫기(X)로 닫으면 포커스가 연 버튼으로 돌아온다', async () => {
        render(<Harness />);
        const opener = screen.getByRole('button', { name: '홍길동 기록 추가' });
        await userEvent.click(opener);
        await userEvent.click(screen.getByRole('button', { name: '닫기' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(opener).toHaveFocus();
    });
});
