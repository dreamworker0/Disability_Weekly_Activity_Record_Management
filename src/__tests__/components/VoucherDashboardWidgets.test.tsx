/**
 * VoucherDashboardWidgets — 총 결제 금액·총 제공 시간이 취소된 원결제를 빼는지 (ADR-0021)
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import VoucherDashboardWidgets from '../../components/admin/VoucherUpload/VoucherDashboardWidgets';
import { VoucherPaymentSchema } from '../../types/voucherPayment';

const row = (day: number, paymentType: string, minutes: number, amount: number) => {
    const date = `2026-06-${String(day).padStart(2, '0')}`;
    return VoucherPaymentSchema.parse({
        beneficiaryName: '홍길동', serviceType: '주간활동', paymentType,
        totalMinutes: minutes, amount, startTime: `${date} 09:00`, approvedAt: `${date} 17:00:00`,
    });
};

describe('VoucherDashboardWidgets', () => {
    it('정상 → 승인취소 → 재결제에서 취소된 원결제를 합계에서 뺀다', () => {
        const list = [
            row(1, '정상결제', 360, 80_000),
            row(2, '정상결제', 360, 80_000),
            row(2, '승인취소', -360, -80_000),
            row(2, '정상결제', 360, 80_000),
        ];
        render(<VoucherDashboardWidgets filteredList={list} totalBeneficiariesCount={1} />);

        expect(screen.getByText('160,000')).toBeDefined(); // 240,000 아님
        expect(screen.getByText('12')).toBeDefined();      // 18시간 아님
        expect(screen.getAllByText('취소 1건·취소된 원결제 1건 제외 합계')).toHaveLength(2);
    });

    it('짝 없는 취소는 그 행만 빼고 안내한다', () => {
        const list = [row(1, '정상결제', 390, 90_000), row(1, '승인취소', -30, -7_000)];
        render(<VoucherDashboardWidgets filteredList={list} totalBeneficiariesCount={1} />);

        expect(screen.getByText('90,000')).toBeDefined();
        expect(screen.getByText('6.5')).toBeDefined();
        expect(screen.getAllByText('취소 1건 제외 합계')).toHaveLength(2);
    });
});
