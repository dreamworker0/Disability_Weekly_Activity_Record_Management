/**
 * DocumentViewer — 증빙서류를 링크가 아니라 콜러블로 받아 blob URL 로 띄우는지 고정한다.
 *
 * 예전에는 기관 문서의 다운로드 토큰 URL 을 `<img src>` 에 그대로 넣었다. 그 URL 은 storage.rules 를
 * 거치지 않아 링크만 새면 누구나 고유번호증을 열 수 있었다. 이제 화면은 기관 ID 만 받고,
 * 서버가 superAdmin 인가를 확인한 파일만 띄운다. 닫으면 blob URL 을 해제한다.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fetchOrgDocument: vi.fn() }));
vi.mock('../../lib/orgDocument', () => ({ fetchOrgDocument: h.fetchOrgDocument }));

import DocumentViewer from '../../components/common/DocumentViewer';

const createObjectURL = vi.fn(() => 'blob:doc-1');
const revokeObjectURL = vi.fn();

beforeEach(() => {
    h.fetchOrgDocument.mockReset();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
});
afterEach(() => vi.restoreAllMocks());

describe('DocumentViewer', () => {
    it('기관 ID 로 서류를 받아 이미지를 blob URL 로 띄운다', async () => {
        h.fetchOrgDocument.mockResolvedValue({ blob: new Blob(['x'], { type: 'image/jpeg' }), isPdf: false });
        render(<DocumentViewer orgId="org-1" />);

        expect(screen.getByRole('status')).toHaveTextContent('불러오는 중');
        const img = await screen.findByRole('img', { name: '증빙서류' });
        expect(h.fetchOrgDocument).toHaveBeenCalledWith('org-1');
        expect(img).toHaveAttribute('src', 'blob:doc-1');
    });

    it('PDF 는 새 창 링크로 띄운다', async () => {
        h.fetchOrgDocument.mockResolvedValue({ blob: new Blob(['x'], { type: 'application/pdf' }), isPdf: true });
        render(<DocumentViewer orgId="org-1" />);

        const link = await screen.findByRole('link', { name: /PDF 증빙서류 보기/ });
        expect(link).toHaveAttribute('href', 'blob:doc-1');
        expect(link).toHaveAttribute('target', '_blank');
    });

    it('닫으면 blob URL 을 해제한다', async () => {
        h.fetchOrgDocument.mockResolvedValue({ blob: new Blob(['x']), isPdf: false });
        const { unmount } = render(<DocumentViewer orgId="org-1" />);
        await screen.findByRole('img', { name: '증빙서류' });

        unmount();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:doc-1');
    });

    it('파기된 서류는 안내하고, 다시 시도할 수 있다', async () => {
        h.fetchOrgDocument.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'functions/not-found' }));
        h.fetchOrgDocument.mockResolvedValueOnce({ blob: new Blob(['x']), isPdf: false });
        render(<DocumentViewer orgId="org-1" />);

        expect(await screen.findByRole('alert')).toHaveTextContent('보존기간이 지나 파기');
        fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
        await waitFor(() => expect(h.fetchOrgDocument).toHaveBeenCalledTimes(2));
        expect(await screen.findByRole('img', { name: '증빙서류' })).toBeInTheDocument();
    });
});
