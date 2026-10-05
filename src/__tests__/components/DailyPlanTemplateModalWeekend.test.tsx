import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

/**
 * 하루 계획틀 — 휴무 요일 잠금.
 *
 * 기관이 '주말 제외'로 설정했는데 계획틀 모달은 토·일 탭을 그대로 열어 두고 있었다.
 * 그 요일 시간표를 만들어도 활동계획이 생성되지 않아 헛일이 된다("주말 근무 안 한다고
 * 설정했는데 왜 토·일을 고르게 하냐" 제보).
 *
 * 다만 **이미 만들어 둔 휴무 요일 시간표는 막지 않는다** — 설정을 바꾸기 전에 만든 자료를
 * 손도 못 대게 하면 왜 사라졌는지 알 수 없다.
 */
vi.mock('../../lib/notify', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import DailyPlanTemplateModal from '../../components/admin/DailyPlanTemplateModal';

const slot = (name: string) => ({ id: `s-${name}`, name, startTime: '09:00', endTime: '10:00' });

const renderModal = (props: Partial<React.ComponentProps<typeof DailyPlanTemplateModal>> = {}) =>
  render(
    <MemoryRouter>
      <DailyPlanTemplateModal
        isOpen
        onClose={vi.fn()}
        onSave={vi.fn()}
        templates={[slot('오전')]}
        slotsByWeekday={{ 1: [slot('월오전')] }}   // 요일별 모드로 열리게 한다
        {...props}
      />
    </MemoryRouter>
  );

const dayTab = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}요일`) });

// 첫 테스트가 모달(과 그 import 트리)의 첫 렌더 비용을 혼자 떠안는다. CI 커버리지(v8) 계측까지
// 겹치면 기본 5초를 넘겨 무관한 PR 이 실패했다(2026-10-05, 5.5초). 로직이 느린 게 아니라 콜드 로드다.
describe('DailyPlanTemplateModal — 휴무 요일', { timeout: 20_000 }, () => {
  it('주말 제외 기관에서는 토·일 탭이 잠긴다', () => {
    renderModal({ nonWorkingWeekdays: [6, 0] });

    expect(dayTab('토')).toBeDisabled();
    expect(dayTab('일')).toBeDisabled();
    expect(dayTab('월')).toBeEnabled();
  });

  it('왜 잠겼는지와 어디서 바꾸는지 알려준다', () => {
    renderModal({ nonWorkingWeekdays: [6, 0] });

    expect(screen.getByText(/토·일요일은 기관 설정상/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /설정 → 주말·공휴일 설정/ })).toHaveAttribute('href', '/admin/settings');
  });

  it('휴무 요일이라도 이미 시간표가 있으면 열어 둔다 (자료를 숨기지 않는다)', async () => {
    const user = userEvent.setup();
    renderModal({ nonWorkingWeekdays: [6, 0], slotsByWeekday: { 1: [slot('월오전')], 6: [slot('토특강')] } });

    const sat = dayTab('토');
    expect(sat).toBeEnabled();

    await user.click(sat);
    expect(screen.getByDisplayValue('토특강')).toBeInTheDocument();
    expect(screen.getByText(/이미 만들어 둔 휴무 요일 시간표는 그대로 두었습니다/)).toBeInTheDocument();
  });

  it('주말도 운영하는 기관이면 아무 요일도 잠그지 않는다', () => {
    renderModal({ nonWorkingWeekdays: [] });

    expect(dayTab('토')).toBeEnabled();
    expect(dayTab('일')).toBeEnabled();
    expect(screen.queryByText(/기관 설정상/)).not.toBeInTheDocument();
  });
});
