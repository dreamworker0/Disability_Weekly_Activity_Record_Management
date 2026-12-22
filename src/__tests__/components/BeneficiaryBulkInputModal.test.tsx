/** 일괄 등록은 당사자마다 첫 이력을 함께 저장해야 한다 — 빠지면 배정시간 변경이 지난달까지 번진다. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const addBeneficiary = vi.hoisted(() => vi.fn());
vi.mock('../../lib/firestore/beneficiaries', () => ({ addBeneficiary }));
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import BeneficiaryBulkInputModal from '../../components/admin/BeneficiaryBulkInputModal';

beforeEach(() => {
  addBeneficiary.mockReset().mockResolvedValue('new-id');
});

it('붙여넣은 당사자를 등록월 이력과 함께 저장한다', async () => {
  const onSuccess = vi.fn();
  render(
    <BeneficiaryBulkInputModal
      isOpen onClose={vi.fn()} existingBeneficiaries={[]} organizationId="org-1" onSuccess={onSuccess}
    />,
  );
  fireEvent.paste(screen.getByRole('table'), {
    clipboardData: { getData: () => '홍길동\t1990-01-01\t남\t176\t지적\t2026-03-02' },
  });
  fireEvent.click(screen.getByRole('button', { name: /저장/ }));

  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(addBeneficiary).toHaveBeenCalledTimes(1);
  expect(addBeneficiary).toHaveBeenCalledWith('org-1', expect.objectContaining({
    name: '홍길동',
    history: [expect.objectContaining({ appliedYearMonth: '2026-03', allottedHours: 176, isActive: true })],
  }));
});
