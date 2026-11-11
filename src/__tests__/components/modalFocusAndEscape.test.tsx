import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ConfirmModal from '../../components/common/ConfirmModal';
import StaffHandoverModal from '../../components/admin/Employee/StaffHandoverModal';

/**
 * 수제 모달의 키보드 접근성 (accessibility 룰 §3).
 * - ConfirmModal 은 트랩·초기 포커스는 있었지만 닫힐 때 포커스를 돌려주지 않아 body 로 떨어졌다.
 * - StaffHandoverModal 은 Escape·포커스 이동·트랩·복귀가 모두 없었다.
 */
describe('ConfirmModal — 닫힐 때 포커스 복귀', () => {
  it('모달을 연 버튼으로 포커스가 돌아온다', () => {
    const Harness = ({ open }: { open: boolean }) => (
      <>
        <button type="button">여는 버튼</button>
        <ConfirmModal open={open} message="진행할까요?" onConfirm={vi.fn()} onCancel={vi.fn()} />
      </>
    );
    const { rerender } = render(<Harness open={false} />);
    const opener = screen.getByText('여는 버튼');
    opener.focus();
    rerender(<Harness open />);
    rerender(<Harness open={false} />);
    expect(document.activeElement).toBe(opener);
  });
});

describe('StaffHandoverModal — Escape 와 포커스', () => {
  const props = {
    resignedStaff: { id: 's1', name: '퇴사자' },
    matchings: [],
    allStaffs: [],
    assignableStaffs: [],
    onSave: vi.fn().mockResolvedValue(undefined),
  };

  it('Escape 로 닫는다', () => {
    const onClose = vi.fn();
    render(<StaffHandoverModal show onClose={onClose} {...props} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('저장 중에는 Escape 로 닫지 않는다 (닫기 버튼과 같은 조건)', () => {
    const onClose = vi.fn();
    render(<StaffHandoverModal show saving onClose={onClose} {...props} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('열리면 포커스가 모달 안으로 들어가고, 닫히면 연 요소로 돌아온다', async () => {
    const Harness = ({ show }: { show: boolean }) => (
      <>
        <button type="button">재배정 열기</button>
        <StaffHandoverModal show={show} onClose={vi.fn()} {...props} />
      </>
    );
    const { rerender } = render(<Harness show={false} />);
    const opener = screen.getByText('재배정 열기');
    opener.focus();
    await act(async () => { rerender(<Harness show />); });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await act(async () => { rerender(<Harness show={false} />); });
    expect(document.activeElement).toBe(opener);
  });
});
