import { describe, it, expect } from 'vitest';
import { parseMarkdown, parseInline, markdownToPlainText, renderMarkdownEmailHtml, isSafeHref } from '../../lib/miniMarkdown';

/**
 * 건의·문의 질문과 운영자 답변용 작은 마크다운 해석기(src/lib/miniMarkdown.ts).
 * 운영자 화면·알림함·답변 이메일·푸시가 모두 이 해석을 쓰므로(functions 로 복사) 규칙을 여기서 고정한다.
 */
describe('parseInline', () => {
    it('굵게·기울임·코드·링크를 읽는다', () => {
        expect(parseInline('**굵게** *기울임* `코드` [안내](https://a.kr)')).toEqual([
            { type: 'strong', children: [{ type: 'text', text: '굵게' }] },
            { type: 'text', text: ' ' },
            { type: 'em', children: [{ type: 'text', text: '기울임' }] },
            { type: 'text', text: ' ' },
            { type: 'code', text: '코드' },
            { type: 'text', text: ' ' },
            { type: 'link', href: 'https://a.kr', children: [{ type: 'text', text: '안내' }] },
        ]);
    });

    it('맨 주소를 링크로 만들고 끝의 문장부호는 뺀다', () => {
        expect(parseInline('주소는 https://a.kr/x. 입니다')).toEqual([
            { type: 'text', text: '주소는 ' },
            { type: 'link', href: 'https://a.kr/x', children: [{ type: 'text', text: 'https://a.kr/x' }] },
            { type: 'text', text: '. 입니다' },
        ]);
    });

    it('mailto 링크는 만든다', () => {
        expect(parseInline('[메일](mailto:a@b.kr)')).toEqual([
            { type: 'link', href: 'mailto:a@b.kr', children: [{ type: 'text', text: '메일' }] },
        ]);
    });

    it.each(['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative', 'ftp://a.kr'])(
        '%s 주소는 링크로 만들지 않고 글자로 둔다',
        (href) => {
            const nodes = parseInline(`[누르기](${href})`);
            expect(nodes.some(n => n.type === 'link')).toBe(false);
            expect(nodes.map(n => (n.type === 'text' ? n.text : '')).join('')).toContain('[누르기]');
        },
    );

    it('isSafeHref 는 http·https·mailto 만 허용한다', () => {
        expect(isSafeHref('https://a.kr')).toBe(true);
        expect(isSafeHref('HTTP://a.kr')).toBe(true);
        expect(isSafeHref('mailto:a@b.kr')).toBe(true);
        expect(isSafeHref('javascript:alert(1)')).toBe(false);
        expect(isSafeHref(' data:x')).toBe(false);
    });

    it('HTML 태그는 해석하지 않고 글자 그대로 둔다', () => {
        expect(parseInline('<script>alert(1)</script>')).toEqual([{ type: 'text', text: '<script>alert(1)</script>' }]);
    });

    it('짝이 없는 별표·공백 붙은 별표는 글자 그대로', () => {
        expect(parseInline('2 * 3 = 6, **미완')).toEqual([{ type: 'text', text: '2 * 3 = 6, **미완' }]);
    });

    it('굵게 안의 링크도 읽는다', () => {
        expect(parseInline('**https://a.kr 참고**')).toEqual([
            {
                type: 'strong',
                children: [
                    { type: 'link', href: 'https://a.kr', children: [{ type: 'text', text: 'https://a.kr' }] },
                    { type: 'text', text: ' 참고' },
                ],
            },
        ]);
    });

    it('코드 안의 기호는 서식이 아니다', () => {
        expect(parseInline('`**a**`')).toEqual([{ type: 'code', text: '**a**' }]);
    });
});

describe('parseMarkdown', () => {
    it('문단 안의 줄바꿈을 살린다 — 지금까지 답변이 줄바꿈 그대로 보였다', () => {
        expect(parseMarkdown(['첫 줄', '둘째 줄', '', '새 문단'].join('\n'))).toEqual([
            { type: 'paragraph', lines: [[{ type: 'text', text: '첫 줄' }], [{ type: 'text', text: '둘째 줄' }]] },
            { type: 'paragraph', lines: [[{ type: 'text', text: '새 문단' }]] },
        ]);
    });

    it('여러 빈 줄은 문단 하나를 나눌 뿐이다', () => {
        expect(parseMarkdown('가\n\n\n\n나').map(b => b.type)).toEqual(['paragraph', 'paragraph']);
    });

    it('제목(1~3)·목록·번호 목록·인용·구분선을 읽는다', () => {
        const blocks = parseMarkdown(['# 안내', '- 하나', '* 둘', '', '3. 셋', '4) 넷', '> 인용', '---'].join('\n'));
        expect(blocks.map(b => b.type)).toEqual(['heading', 'list', 'list', 'quote', 'hr']);
        expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ text: '하나' }], [{ text: '둘' }]] });
        expect(blocks[2]).toMatchObject({ ordered: true, start: 3, items: [[{ text: '셋' }], [{ text: '넷' }]] });
    });

    it('제목 단계는 1~3, #### 는 제목이 아니다', () => {
        expect(parseMarkdown('### 셋')[0]).toMatchObject({ type: 'heading', level: 3 });
        expect(parseMarkdown('#### 넷')[0].type).toBe('paragraph');
        expect(parseMarkdown('#붙임')[0].type).toBe('paragraph');
    });

    it('글머리 목록과 번호 목록이 이어지면 따로 나눈다', () => {
        const blocks = parseMarkdown('- 가\n1. 나\n2. 다');
        expect(blocks).toMatchObject([
            { type: 'list', ordered: false, items: [[{ text: '가' }]] },
            { type: 'list', ordered: true, start: 1, items: [[{ text: '나' }], [{ text: '다' }]] },
        ]);
    });

    it('목록 뒤에 바로 이어진 일반 줄은 문단이 된다', () => {
        expect(parseMarkdown('- 가\n설명').map(b => b.type)).toEqual(['list', 'paragraph']);
    });

    it('줄 앞 굵게(**)는 목록이 아니다', () => {
        expect(parseMarkdown('**중요** 내용')[0].type).toBe('paragraph');
    });

    it('여러 줄 인용은 한 덩어리', () => {
        expect(parseMarkdown('> 가\n> 나')).toEqual([
            { type: 'quote', lines: [[{ type: 'text', text: '가' }], [{ type: 'text', text: '나' }]] },
        ]);
    });

    it('윈도우 줄바꿈(CRLF)도 같은 결과', () => {
        expect(parseMarkdown('가\r\n나')).toEqual(parseMarkdown('가\n나'));
    });

    it('빈 글은 빈 목록', () => {
        expect(parseMarkdown('')).toEqual([]);
        expect(parseMarkdown('  \n\n ')).toEqual([]);
    });
});

describe('markdownToPlainText', () => {
    it('기호를 걷고 목록은 •·번호로 남긴다(시작 번호 유지)', () => {
        expect(markdownToPlainText(['# 제목', '**굵게** [안내](https://a.kr) `x`', '- 하나', '3. 셋', '> 인용', '---'].join('\n')))
            .toBe(['제목', '굵게 안내 x', '• 하나', '3. 셋', '인용'].join('\n'));
    });

    it('맨 주소는 주소 그대로 남는다', () => {
        expect(markdownToPlainText('https://a.kr 참고')).toBe('https://a.kr 참고');
    });

    it('막힌 링크는 쓴 그대로 남는다', () => {
        expect(markdownToPlainText('[x](javascript:y)')).toBe('[x](javascript:y)');
    });
});

describe('renderMarkdownEmailHtml', () => {
    it('서식을 HTML로, 글자는 이스케이프해서 넣는다', () => {
        const html = renderMarkdownEmailHtml(['**<b>굵게</b>**', '- <script>x</script>'].join('\n'));
        expect(html).toContain('<strong>&lt;b&gt;굵게&lt;/b&gt;</strong>');
        expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
        expect(html).not.toContain('<script>');
        expect(html).toContain('<ul');
    });

    it('링크 주소의 따옴표도 이스케이프하고 새 창으로 연다', () => {
        const html = renderMarkdownEmailHtml('[a](https://a.kr/?q="x")');
        expect(html).toContain('href="https://a.kr/?q=&quot;x&quot;"');
        expect(html).toContain('rel="noopener noreferrer"');
    });

    it('번호 목록 시작값을 지킨다', () => {
        expect(renderMarkdownEmailHtml('5. 다섯')).toContain('<ol start="5"');
        expect(renderMarkdownEmailHtml('1. 하나')).not.toContain('start=');
    });

    it('위험한 링크는 a 태그가 되지 않는다', () => {
        const html = renderMarkdownEmailHtml('[x](javascript:alert(1))');
        expect(html).not.toContain('<a ');
    });
});
