/**
 * 결제 실패 화면 (보안 점검 15번) — 주소에 실린 문구를 그대로 띄우지 않는다.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PaymentFail from '../../components/payment/PaymentFail';

const renderAt = (search: string) =>
    render(
        <MemoryRouter initialEntries={[`/payment/fail${search}`]}>
            <PaymentFail />
        </MemoryRouter>,
    );

describe('PaymentFail', () => {
    it('주소의 message 문구를 보여 주지 않는다', () => {
        renderAt('?code=PAY_PROCESS_ABORTED&message=' + encodeURIComponent('환불은 010-0000-0000 으로 문의'));
        expect(screen.queryByText(/010-0000-0000/)).toBeNull();
        expect(screen.getByText('결제가 중단되었습니다. 잠시 후 다시 시도해 주세요.')).toBeInTheDocument();
    });

    it('알 수 없는 코드는 공통 문구, 이상한 코드는 UNKNOWN_ERROR 로 보인다', () => {
        renderAt('?code=' + encodeURIComponent('<b>가짜</b>') + '&message=x');
        expect(screen.getByText('결제 처리 중 문제가 발생했습니다.')).toBeInTheDocument();
        expect(screen.getByText('UNKNOWN_ERROR')).toBeInTheDocument();
    });

    it('잘못된 % 인코딩이 있어도 화면이 깨지지 않는다', () => {
        renderAt('?code=PAY_PROCESS_CANCELED&message=%E0%A4%A');
        expect(screen.getByText('결제를 취소했습니다.')).toBeInTheDocument();
    });
});
