/**
 * VoucherUploadModal — 이미 저장된 결제가 있으면 저장 전에 확인 창을 띄운다
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockCount = vi.fn();
const mockSave = vi.fn();
const mockConfirm = vi.fn();

vi.mock('../../lib/firestore/voucherPayments', () => ({
    countVoucherRowDuplicates: (...args: unknown[]) => mockCount(...args),
    saveVoucherRows: (...args: unknown[]) => mockSave(...args),
}));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import VoucherUploadModal from '../../components/admin/VoucherUpload/VoucherUploadModal';

const ROWS = [
    { seq: 1, approvedAt: '2026-06-02', beneficiaryName: '홍길동', amount: 80_000, usedHours: 6, serviceType: '주간활동' },
    { seq: 2, approvedAt: '2026-06-03', beneficiaryName: '홍길동', amount: 80_000, usedHours: 6, serviceType: '주간활동' },
    { seq: 3, approvedAt: '2026-06-04', beneficiaryName: '홍길동', amount: 80_000, usedHours: 6, serviceType: '주간활동' },
];

/** 엑셀 파싱 Worker 를 대신해 미리보기 행을 바로 돌려준다. */
class FakeWorker {
    onmessage: ((evt: { data: unknown }) => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    postMessage() {
        setTimeout(() => this.onmessage?.({ data: { success: true, parsed: ROWS, detectedYearMonth: '2026-06' } }));
    }
    terminate() {}
}

async function renderWithPreview() {
    render(
        <VoucherUploadModal
            orgId="org-1"
            userData={null}
            monthOptions={['2026-06']}
            onUploadSuccess={vi.fn()}
            onClose={vi.fn()}
        />,
    );
    const input = document.getElementById('voucher-file-input') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [{ name: '결제승인.xlsx', arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }] } });
    await screen.findByText('총 3건');
}

const clickSave = () => fireEvent.click(screen.getByRole('button', { name: '데이터 저장하기' }));

describe('VoucherUploadModal — 중복 업로드 확인 창', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('Worker', FakeWorker);
        mockSave.mockResolvedValue({ saved: 0, skipped: 0 });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('이미 저장된 결제가 없으면 확인 창 없이 저장한다', async () => {
        mockCount.mockResolvedValue({ newCount: 3, duplicateCount: 0 });
        mockSave.mockResolvedValue({ saved: 3, skipped: 0 });
        await renderWithPreview();
        clickSave();

        await screen.findByText(/3건이 저장되었습니다/);
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it('일부가 이미 저장돼 있으면 확인 창을 띄우고, 확인하면 새 결제만 저장한다', async () => {
        mockCount.mockResolvedValue({ newCount: 1, duplicateCount: 2 });
        mockConfirm.mockResolvedValue(true);
        mockSave.mockResolvedValue({ saved: 1, skipped: 2 });
        await renderWithPreview();
        clickSave();

        await screen.findByText(/1건이 저장되었습니다/);
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: '이미 저장된 결제가 있습니다',
            message: expect.stringContaining('3건 중 2건은 이미 저장되어 있습니다'),
            confirmText: '새 결제 1건 저장',
        }));
        expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it('확인 창에서 취소하면 저장하지 않는다', async () => {
        mockCount.mockResolvedValue({ newCount: 1, duplicateCount: 2 });
        mockConfirm.mockResolvedValue(false);
        await renderWithPreview();
        clickSave();

        await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
        await waitFor(() => expect(screen.getByRole('button', { name: '데이터 저장하기' })).not.toBeDisabled());
        expect(mockSave).not.toHaveBeenCalled();
    });

    it('전부 이미 저장된 파일이면 확인 창 없이 안내만 하고 저장하지 않는다', async () => {
        mockCount.mockResolvedValue({ newCount: 0, duplicateCount: 3 });
        await renderWithPreview();
        clickSave();

        expect(await screen.findByRole('alert')).toHaveTextContent('3건은 모두 이미 저장되어 있습니다');
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(mockSave).not.toHaveBeenCalled();
    });

    it('중복 확인(기존 결제 조회)이 실패하면 저장하지 않고 오류를 보여 준다', async () => {
        mockCount.mockRejectedValue(new Error('unavailable'));
        await renderWithPreview();
        clickSave();

        expect(await screen.findByRole('alert')).toHaveTextContent('저장 중 오류가 발생했습니다');
        expect(mockSave).not.toHaveBeenCalled();
    });
});

describe('VoucherUploadModal — 엑셀 파서 워커 오류', () => {
    let fireWorkerError: (evt: Event) => void;

    class FailingWorker {
        onmessage: ((evt: { data: unknown }) => void) | null = null;
        onerror: ((evt: Event) => void) | null = null;
        constructor() {
            fireWorkerError = (evt) => this.onerror?.(evt);
        }
        postMessage() {}
        terminate() {}
    }

    function pickFile() {
        render(
            <VoucherUploadModal orgId="org-1" userData={null} monthOptions={['2026-06']} onUploadSuccess={vi.fn()} onClose={vi.fn()} />,
        );
        const input = document.getElementById('voucher-file-input') as HTMLInputElement;
        fireEvent.change(input, { target: { files: [{ name: '결제승인.xlsx', arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }] } });
    }

    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('Worker', FailingWorker);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('워커 파일을 못 불러오면(메시지 없는 error) 새로고침 안내를 띄우고 error 로 보고하지 않는다', async () => {
        const { logger } = await import('../../lib/logger');
        pickFile();
        await waitFor(() => expect(fireWorkerError).toBeDefined());
        fireWorkerError(new Event('error'));

        expect(await screen.findByRole('alert')).toHaveTextContent('새 버전으로 업데이트');
        expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
        expect(logger.warn).toHaveBeenCalled();
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('워커 안에서 난 예외는 위치를 담은 Error 로 보고하고 새로고침 버튼은 띄우지 않는다', async () => {
        const { logger } = await import('../../lib/logger');
        pickFile();
        await waitFor(() => expect(fireWorkerError).toBeDefined());
        fireWorkerError(new ErrorEvent('error', { message: 'boom', filename: 'w.js', lineno: 3, colno: 7 }));

        expect(await screen.findByRole('alert')).toHaveTextContent('파일 형식을 확인');
        expect(screen.queryByRole('button', { name: '새로고침' })).not.toBeInTheDocument();
        const reported = vi.mocked(logger.error).mock.calls[0][1] as Error;
        expect(reported).toBeInstanceOf(Error);
        expect(reported.message).toBe('boom (w.js:3:7)');
    });
});
