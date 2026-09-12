/**
 * 일괄 업로드 화면의 **오류 안내 연결**.
 *
 * ## 왜 필요한가
 *
 * 업로드 오류 목록은 **비동기로 나타난다** — 파일을 고르고 업로드를 누른 뒤 검증이 끝나야
 * 뜬다. 그 순간 포커스는 업로드 버튼에 그대로 있다. 그래서 목록이 평범한 `<div>` 면
 * 스크린리더는 **아무 말도 하지 않고**, 사용자는 "눌렀는데 아무 일도 안 일어난다" 로 겪는다.
 * 화면에는 빨간 상자가 떠 있는데도.
 *
 * 두 가지를 고정한다.
 *  1. `role="alert"` — 나타나는 순간 읽힌다.
 *  2. `aria-describedby` — 나중에 파일 선택 컨트롤로 돌아왔을 때도 "무엇이 잘못됐는지"가
 *     그 컨트롤과 함께 읽힌다. alert 는 한 번 읽고 끝이라 이것이 없으면 사용자가 다시
 *     확인할 방법이 없다.
 *
 * `aria-invalid` 는 **쓰지 않는다** — 이 컨트롤의 역할은 button 이고 ARIA 명세상 button 이
 * 지원하는 속성이 아니다(값을 입력받는 위젯용). `jsx-a11y/role-supports-aria-props` 가 막는다.
 */
import { render, screen } from '@testing-library/react';
import { axe } from 'jest-axe';
import { describe, it, expect, vi } from 'vitest';
import { useRef } from 'react';
import {
    BulkUploadDropzone,
    BulkUploadErrorList,
    BULK_UPLOAD_ERROR_LIST_ID,
} from '../../components/admin/common/BulkUploadShell';

function Harness({ errors }: { errors: string[] }) {
    const ref = useRef<HTMLInputElement | null>(null);
    return (
        <>
            <BulkUploadDropzone
                selectedFile={null}
                fileInputRef={ref}
                onFileSelect={vi.fn()}
                hasErrors={errors.length > 0}
            />
            <BulkUploadErrorList errors={errors} />
        </>
    );
}

describe('BulkUploadErrorList — 오류 안내', () => {
    it('오류가 없으면 아무것도 렌더하지 않는다', () => {
        render(<BulkUploadErrorList errors={[]} />);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('오류가 뜨면 role=alert 로 즉시 읽힌다 (비동기로 나타나므로)', () => {
        render(<BulkUploadErrorList errors={['3행: 이용자를 찾을 수 없습니다.']} />);

        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent('업로드 오류 (1건)');
        expect(alert).toHaveTextContent('3행: 이용자를 찾을 수 없습니다.');
    });

    it('오류 개수를 제목에 함께 말한다', () => {
        render(<BulkUploadErrorList errors={['a', 'b', 'c']} />);
        expect(screen.getByRole('alert')).toHaveTextContent('업로드 오류 (3건)');
    });
});

describe('BulkUploadDropzone — 오류와의 연결', () => {
    it('오류가 없으면 aria-describedby 를 달지 않는다', () => {
        render(<Harness errors={[]} />);
        expect(screen.getByRole('button')).not.toHaveAttribute('aria-describedby');
    });

    it('오류가 있으면 파일 선택 컨트롤이 그 목록을 가리킨다', () => {
        render(<Harness errors={['3행: 이용자를 찾을 수 없습니다.']} />);
        expect(screen.getByRole('button')).toHaveAttribute('aria-describedby', BULK_UPLOAD_ERROR_LIST_ID);
    });

    /** button 역할이 지원하지 않는 속성이라 달면 린트가 막는다 — 연결은 describedby 로 한다. */
    it('button 에 aria-invalid 를 달지 않는다', () => {
        render(<Harness errors={['오류']} />);
        expect(screen.getByRole('button')).not.toHaveAttribute('aria-invalid');
    });

    it('가리키는 id 가 실제로 존재한다 (끊어진 aria-describedby 는 아무것도 읽지 않는다)', () => {
        const { container } = render(<Harness errors={['오류']} />);
        expect(container.querySelector(`#${BULK_UPLOAD_ERROR_LIST_ID}`)).not.toBeNull();
    });

    it('연결된 오류 문구가 컨트롤의 설명으로 읽힌다', () => {
        render(<Harness errors={['3행: 이용자를 찾을 수 없습니다.']} />);
        expect(screen.getByRole('button')).toHaveAccessibleDescription(/3행: 이용자를 찾을 수 없습니다/);
    });

    it('오류 상태에도 접근성 위반이 없다', async () => {
        const { container } = render(<Harness errors={['오류 1', '오류 2']} />);
        expect(await axe(container)).toHaveNoViolations();
    });
});
