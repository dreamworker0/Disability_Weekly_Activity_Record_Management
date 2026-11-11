import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 새 버전 안내 — 사용자가 눌러야 적용된다 (registerType: 'prompt').
 * 예전에는 autoUpdate 설정이 실제로는 아무것도 적용하지 못했고, 바로 적용하면 작성 중에 새로고침됐다.
 */
type Options = { onNeedRefresh?: () => void; onRegisteredSW?: (url: string, reg?: unknown) => void };
let captured: Options = {};
const mockUpdateSW = vi.fn().mockResolvedValue(undefined);

vi.mock('virtual:pwa-register', () => ({
  registerSW: (opts: Options) => { captured = opts; return mockUpdateSW; },
}));

import UpdatePrompt from '../../components/common/UpdatePrompt';
import { SW_CONTROLLER_CHANGED_EVENT } from '../../lib/pwaUpdate';

beforeEach(() => {
  captured = {};
  mockUpdateSW.mockClear();
});

describe('UpdatePrompt', () => {
  it('새 버전이 없으면 아무것도 그리지 않는다', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('새 버전이 오면 자동 적용하지 않고 안내만 띄운다', () => {
    render(<UpdatePrompt />);
    act(() => captured.onNeedRefresh?.());
    expect(screen.getByRole('status').textContent).toContain('새 버전이 준비되었습니다');
    expect(mockUpdateSW).not.toHaveBeenCalled();
  });

  it('[새로고침]을 누르면 그때 적용한다', () => {
    render(<UpdatePrompt />);
    act(() => captured.onNeedRefresh?.());
    fireEvent.click(screen.getByText('새로고침'));
    expect(mockUpdateSW).toHaveBeenCalledWith(true);
  });

  it('[나중에]를 누르면 닫히고 적용하지 않는다', () => {
    render(<UpdatePrompt />);
    act(() => captured.onNeedRefresh?.());
    fireEvent.click(screen.getByLabelText('새 버전 안내 닫기 (나중에 새로고침)'));
    expect(screen.queryByRole('status')).toBeNull();
    expect(mockUpdateSW).not.toHaveBeenCalled();
  });

  it('다른 탭이 새 버전을 적용하면 이 탭은 새로고침하지 않고 안내만 한다', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(<UpdatePrompt />);
    act(() => { window.dispatchEvent(new Event(SW_CONTROLLER_CHANGED_EVENT)); });
    expect(screen.getByRole('status').textContent).toContain('새 버전이 적용되었습니다');
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('새로고침'));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
