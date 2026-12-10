import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MarkdownText from '../../components/common/MarkdownText';

/** 건의 질문·답변 표시 — 해석은 miniMarkdown, 여기서는 React 요소로 옮기기만 한다 */
describe('MarkdownText', () => {
    it('서식대로 그린다(굵게·목록·번호 목록 시작값·인용·링크)', () => {
        const { container } = render(
            <MarkdownText text={['**중요**', '- 하나', '3. 셋', '> 인용', '[안내](https://a.kr)'].join('\n')} />,
        );
        expect(screen.getByText('중요').tagName).toBe('STRONG');
        expect(container.querySelector('ul li')?.textContent).toBe('하나');
        expect(container.querySelector('ol')?.getAttribute('start')).toBe('3');
        expect(container.querySelector('blockquote')?.textContent).toBe('인용');
        const link = screen.getByRole('link', { name: '안내' });
        expect(link).toHaveAttribute('href', 'https://a.kr');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('HTML 은 글자로 보이고 요소가 되지 않는다', () => {
        const { container } = render(<MarkdownText text={'<img src=x onerror="alert(1)"><script>x</script>'} />);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('script')).toBeNull();
        expect(container.textContent).toContain('<script>x</script>');
    });

    it('javascript: 링크는 링크가 되지 않는다', () => {
        render(<MarkdownText text="[누르기](javascript:alert(1))" />);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('[누르기](javascript:alert(1))')).toBeInTheDocument();
    });

    it('stopLinkPropagation 이면 링크 클릭·Enter 가 감싼 카드로 번지지 않는다', () => {
        const onCardClick = vi.fn();
        const onCardKey = vi.fn();
        render(
            // 알림함 카드와 같은 모양 — 카드 전체가 눌리는 단추
            <div role="button" tabIndex={0} onClick={onCardClick} onKeyDown={onCardKey}>
                <MarkdownText text="https://a.kr" stopLinkPropagation />
            </div>,
        );
        const link = screen.getByRole('link');
        fireEvent.click(link);
        fireEvent.keyDown(link, { key: 'Enter' });
        expect(onCardClick).not.toHaveBeenCalled();
        expect(onCardKey).not.toHaveBeenCalled();
    });

    it('stopLinkPropagation 이 없으면 클릭은 그대로 번진다', () => {
        const onCardClick = vi.fn();
        render(
            <div role="button" tabIndex={0} onClick={onCardClick} onKeyDown={() => {}}>
                <MarkdownText text="https://a.kr" />
            </div>,
        );
        fireEvent.click(screen.getByRole('link'));
        expect(onCardClick).toHaveBeenCalledTimes(1);
    });
});
