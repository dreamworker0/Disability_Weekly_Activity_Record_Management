import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import SlotTimeInput from '../../components/admin/ActivityRecord/Editable/SlotTimeInput';

/**
 * 활동기록 슬롯 시간 입력 회귀 테스트.
 *
 * 배경: 예전에는 <input type="time"> 의 onChange 를 매 키스트로크마다 그대로 저장했다.
 * 시(hour)만 입력된 중간 상태에서 브라우저가 넘기는 ''(빈 값)이 저장되고,
 * 상위 폴백 체인이 다시 걸려 입력값이 원래 시간으로 되돌아가 키보드 입력이 불가능했다.
 *
 * 여기서 고정하는 것:
 *  - text 모드(기본): 숫자만 쳐도 HH:MM 으로 저장되고, 해석 불가/Esc 는 저장하지 않는다
 *  - picker 모드(터치): 중간 빈 값을 저장하지 않고, 완전한 값만 1회 저장한다
 */

const COMMIT_DELAY_MS = 700;
const LABEL = '오전 시작 시간';

/** pointer:coarse 여부로 기본 모드가 갈리므로 테스트마다 지정한다 */
function mockPointer(coarse: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('coarse') ? coarse : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

/** 상위 폴백 체인(기록 없으면 계획/기본값)을 흉내낸 래퍼 — 저장 전에는 항상 fallback 을 내려준다 */
function Harness({ fallback, onCommit }: { fallback: string; onCommit: (v: string) => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <SlotTimeInput
      ariaLabel={LABEL}
      value={saved ?? fallback}
      onCommit={(v) => { onCommit(v); setSaved(v); }}
    />
  );
}

const getInput = () => screen.getByLabelText(LABEL) as HTMLInputElement;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SlotTimeInput — text 모드(마우스/키보드 기기 기본)', () => {
  beforeEach(() => mockPointer(false));

  it('숫자만 입력하고 포커스를 벗어나면 HH:MM 으로 저장한다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '1320' } });
    // 타이핑 중에는 저장하지 않는다
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(getInput());

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('13:20');
    expect(getInput().value).toBe('13:20');
  });

  it('세 자리 숫자는 앞자리를 시로 해석한다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '950' } });
    fireEvent.blur(getInput());

    expect(onCommit).toHaveBeenCalledWith('09:50');
  });

  it('Enter 로 저장하며 중복 저장하지 않는다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '오후 1:30' } });
    // Enter → blur 까지 이어져도 저장은 한 번만
    fireEvent.keyDown(getInput(), { key: 'Enter' });
    fireEvent.blur(getInput());

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('13:30');
  });

  it('Esc 는 저장하지 않고 원래 값으로 되돌린다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '1320' } });
    fireEvent.keyDown(getInput(), { key: 'Escape' });
    // Esc 직후 뒤따르는 blur 도 저장하지 않아야 한다
    fireEvent.blur(getInput());

    expect(onCommit).not.toHaveBeenCalled();
    expect(getInput().value).toBe('11:50');
  });

  it('해석할 수 없는 입력은 저장하지 않고 원래 값으로 되돌린다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '25시' } });
    fireEvent.blur(getInput());

    expect(onCommit).not.toHaveBeenCalled();
    expect(getInput().value).toBe('11:50');
  });

  it('값이 그대로면 저장하지 않는다 (불필요한 쓰기 방지)', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '1150' } });
    fireEvent.blur(getInput());

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('미저장 입력이 남은 상태로 언마운트되면 저장한다', () => {
    const onCommit = vi.fn();
    const { unmount } = render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '1400' } });
    unmount();

    expect(onCommit).toHaveBeenCalledWith('14:00');
  });

  it('시계 버튼으로 네이티브 피커 모드로 전환한다', () => {
    render(<Harness fallback="11:50" onCommit={vi.fn()} />);
    expect(getInput().type).toBe('text');

    fireEvent.mouseDown(screen.getByLabelText(`${LABEL} 선택기 열기`));

    expect(getInput().type).toBe('time');
  });
});

describe('SlotTimeInput — picker 모드(터치 기기 기본)', () => {
  beforeEach(() => {
    mockPointer(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it('터치 기기에서는 네이티브 time 입력으로 시작한다', () => {
    render(<Harness fallback="11:50" onCommit={vi.fn()} />);
    expect(getInput().type).toBe('time');
  });

  it('시만 입력된 중간 상태(빈 값)는 저장하지 않는다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    // 브라우저는 시가 확정되기 전 value 를 ''로 보고한다
    fireEvent.change(getInput(), { target: { value: '' } });
    act(() => { vi.advanceTimersByTime(COMMIT_DELAY_MS * 2); });

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('입력 중에는 상위 폴백 값이 입력값을 되돌리지 않는다', () => {
    render(<Harness fallback="11:50" onCommit={vi.fn()} />);

    fireEvent.change(getInput(), { target: { value: '' } });
    // 예전 버그: 여기서 '11:50'(폴백)으로 되돌아가 다음 숫자를 못 눌렀다
    expect(getInput().value).toBe('');

    fireEvent.change(getInput(), { target: { value: '13:00' } });
    expect(getInput().value).toBe('13:00');
  });

  it('완전한 값은 디바운스 후 한 번만 저장한다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    // 타이핑 도중 잠깐 만들어지는 완전한 중간값 → 최종값만 저장돼야 한다
    fireEvent.change(getInput(), { target: { value: '01:50' } });
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.change(getInput(), { target: { value: '' } });
    fireEvent.change(getInput(), { target: { value: '13:20' } });
    act(() => { vi.advanceTimersByTime(COMMIT_DELAY_MS); });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('13:20');
  });

  it('blur 하면 디바운스를 기다리지 않고 즉시 저장한다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '09:30' } });
    fireEvent.blur(getInput());

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('09:30');
  });

  it('불완전한 입력으로 blur 하면 저장하지 않고 원래 값으로 되돌린다', () => {
    const onCommit = vi.fn();
    render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '' } });
    fireEvent.blur(getInput());

    expect(onCommit).not.toHaveBeenCalled();
    expect(getInput().value).toBe('11:50');
  });

  it('저장 대기 중 언마운트되면 입력을 잃지 않고 저장한다', () => {
    const onCommit = vi.fn();
    const { unmount } = render(<Harness fallback="11:50" onCommit={onCommit} />);

    fireEvent.change(getInput(), { target: { value: '14:00' } });
    unmount();

    expect(onCommit).toHaveBeenCalledWith('14:00');
  });
});
