import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MarkdownEditor from '../../components/common/MarkdownEditor';

/** 운영자 답변 칸 — 서식 단추 줄 + 쓰기/미리보기 탭 */
function Harness({ initial = '', maxLength, focusOnMount }: { initial?: string; maxLength?: number; focusOnMount?: boolean }) {
    const [value, setValue] = useState(initial);
    return (
        <>
            <label htmlFor="ed">답변</label>
            <MarkdownEditor id="ed" value={value} onChange={setValue} maxLength={maxLength} focusOnMount={focusOnMount} />
        </>
    );
}

const textarea = () => screen.getByLabelText('답변') as HTMLTextAreaElement;

describe('MarkdownEditor', () => {
    it('단추 줄은 "서식" 툴바이고, 단추마다 이름과 단축키 안내가 있다', () => {
        render(<Harness />);
        const toolbar = screen.getByRole('toolbar', { name: '서식' });
        expect(toolbar).toBeInTheDocument();
        for (const name of ['굵게', '기울임', '제목', '목록', '번호 목록', '인용', '코드', '링크']) {
            expect(screen.getByRole('button', { name })).toBeInTheDocument();
        }
        expect(screen.getByRole('button', { name: '굵게' })).toHaveAttribute('title', '굵게 (Ctrl+B)');
        expect(screen.getByRole('button', { name: '링크' })).toHaveAttribute('title', '링크 (Ctrl+K)');
    });

    it('입력 칸이 서식 도움말을 설명으로 가진다', () => {
        render(<Harness />);
        expect(textarea()).toHaveAccessibleDescription(/서식을 쓸 수 있어요/);
    });

    it('글자를 고르고 [굵게]를 누르면 감싸고, 그 글자를 계속 선택해 둔다', () => {
        render(<Harness initial="반영했습니다" />);
        const el = textarea();
        el.setSelectionRange(0, 2);
        fireEvent.click(screen.getByRole('button', { name: '굵게' }));
        expect(el.value).toBe('**반영**했습니다');
        expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('반영');
    });

    it('단추를 누를 때 mousedown 기본 동작(선택 풀림)을 막는다', () => {
        render(<Harness initial="가" />);
        const notPrevented = fireEvent.mouseDown(screen.getByRole('button', { name: '굵게' }));
        expect(notPrevented).toBe(false);
    });

    it('[목록]은 커서가 있는 줄 앞에 기호를 붙인다', () => {
        render(<Harness initial="첫째" />);
        textarea().setSelectionRange(0, 0);
        fireEvent.click(screen.getByRole('button', { name: '목록' }));
        expect(textarea().value).toBe('- 첫째');
    });

    it('[링크]는 [글자](https://) 를 만들고 주소 자리를 선택한다', () => {
        render(<Harness initial="도움말" />);
        const el = textarea();
        el.setSelectionRange(0, 3);
        fireEvent.click(screen.getByRole('button', { name: '링크' }));
        expect(el.value).toBe('[도움말](https://)');
        expect(el.value.slice(el.selectionStart, el.selectionEnd)).toBe('https://');
    });

    it('Ctrl+B·Ctrl+I·Ctrl+K 단축키가 동작한다', () => {
        render(<Harness initial="가나" />);
        const el = textarea();
        el.setSelectionRange(0, 2);
        fireEvent.keyDown(el, { key: 'b', ctrlKey: true });
        expect(el.value).toBe('**가나**');
        fireEvent.keyDown(el, { key: 'i', ctrlKey: true });
        expect(el.value).toBe('***가나***');
        fireEvent.keyDown(el, { key: 'k', metaKey: true });
        expect(el.value).toContain('](https://)');
    });

    it('글자 수 제한을 넘기는 서식은 적용하지 않고 알린다', () => {
        render(<Harness initial="가나다" maxLength={5} />);
        const el = textarea();
        el.setSelectionRange(0, 3);
        fireEvent.click(screen.getByRole('button', { name: '굵게' }));
        expect(el.value).toBe('가나다');
        expect(screen.getByRole('status')).toHaveTextContent('글자 수 제한(5자)');
    });

    it('제한 안이면 서식을 넣는다, 벗기는 것은 제한과 상관없다', () => {
        render(<Harness initial="**가**" maxLength={5} />);
        const el = textarea();
        el.setSelectionRange(0, 5);
        fireEvent.click(screen.getByRole('button', { name: '굵게' }));
        expect(el.value).toBe('가');
    });

    it('[미리보기]에서는 서식대로 보이고 단추 줄이 숨는다, [쓰기]로 돌아오면 글이 그대로다', () => {
        render(<Harness initial={'**중요**\n- 하나'} />);
        fireEvent.click(screen.getByRole('button', { name: '미리보기' }));
        expect(screen.getByRole('button', { name: '미리보기' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('중요').tagName).toBe('STRONG');
        expect(screen.queryByRole('toolbar')).toBeNull();
        expect(screen.queryByLabelText('답변')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: '쓰기' }));
        expect(textarea().value).toBe('**중요**\n- 하나');
    });

    it('빈 글을 미리 보면 안내가 뜬다', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: '미리보기' }));
        expect(screen.getByText('미리 볼 내용이 없어요.')).toBeInTheDocument();
    });

    it('focusOnMount 면 처음 나타날 때 입력 칸에 포커스한다', () => {
        render(<Harness focusOnMount />);
        expect(document.activeElement).toBe(textarea());
    });

    it('focusOnMount 가 없으면 포커스를 가져가지 않는다', () => {
        render(<Harness />);
        expect(document.activeElement).not.toBe(textarea());
    });
});
