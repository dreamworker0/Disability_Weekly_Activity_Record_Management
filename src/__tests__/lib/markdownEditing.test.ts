import { describe, it, expect } from 'vitest';
import { toggleWrap, toggleLinePrefix, insertLink, type EditResult } from '../../lib/markdownEditing';

/** 결과의 선택 범위에 걸린 글자 */
const selected = (r: EditResult) => r.text.slice(r.selectionStart, r.selectionEnd);

describe('toggleWrap', () => {
    it('선택한 글자를 감싸고, 감싼 글자를 계속 선택해 둔다', () => {
        const r = toggleWrap('반영했습니다', 0, 2, '**', '굵은 글자');
        expect(r.text).toBe('**반영**했습니다');
        expect(selected(r)).toBe('반영');
    });

    it('이미 감싸진 글자(기호 바깥 선택)는 벗긴다', () => {
        const r = toggleWrap('**반영**했습니다', 2, 4, '**', '굵은 글자');
        expect(r.text).toBe('반영했습니다');
        expect(selected(r)).toBe('반영');
    });

    it('기호까지 선택했으면 벗긴다', () => {
        const r = toggleWrap('a **b** c', 2, 7, '**', '굵은 글자');
        expect(r.text).toBe('a b c');
        expect(selected(r)).toBe('b');
    });

    it('선택이 없으면 자리표시 글자를 넣고 선택한다', () => {
        const r = toggleWrap('가', 1, 1, '*', '기울인 글자');
        expect(r.text).toBe('가*기울인 글자*');
        expect(selected(r)).toBe('기울인 글자');
    });

    it('선택 앞뒤 공백은 기호 밖으로 뺀다', () => {
        const r = toggleWrap('a b c', 1, 4, '`', '코드');
        expect(r.text).toBe('a `b` c');
        expect(selected(r)).toBe('b');
    });

    it('굵은 글자에 기울임을 더하면 굵게+기울임이 된다(굵게의 별 하나를 벗기지 않는다)', () => {
        const outer = toggleWrap('**가나**', 2, 4, '*', '기울인 글자');
        expect(outer.text).toBe('***가나***');
        expect(selected(outer)).toBe('가나');

        const inner = toggleWrap('**가나**', 0, 6, '*', '기울인 글자');
        expect(inner.text).toBe('***가나***');
    });

    it('굵게+기울임에서 기울임·굵게를 하나씩 뗄 수 있다', () => {
        expect(toggleWrap('***가나***', 3, 5, '*', '기울인 글자').text).toBe('**가나**');
        expect(toggleWrap('***가나***', 3, 5, '**', '굵은 글자').text).toBe('*가나*');
    });

    it('기울인 글자에 굵게를 더하면 굵게+기울임이 된다', () => {
        expect(toggleWrap('*가나*', 1, 3, '**', '굵은 글자').text).toBe('***가나***');
    });
});

describe('toggleLinePrefix', () => {
    it('커서가 있는 줄 앞에 기호를 붙이고 커서를 줄 끝에 둔다', () => {
        const r = toggleLinePrefix('첫째\n둘째', 4, 4, 'bullet');
        expect(r.text).toBe('첫째\n- 둘째');
        expect(r.selectionStart).toBe(r.text.length);
        expect(r.selectionEnd).toBe(r.text.length);
    });

    it('여러 줄이면 줄마다 붙이고, 번호는 1부터 차례로 매긴다', () => {
        const text = '가\n나\n다';
        const r = toggleLinePrefix(text, 0, text.length, 'ordered');
        expect(r.text).toBe('1. 가\n2. 나\n3. 다');
        expect(selected(r)).toBe('1. 가\n2. 나\n3. 다');
    });

    it('모든 줄에 이미 붙어 있으면 뗀다', () => {
        const text = '> 가\n> 나';
        expect(toggleLinePrefix(text, 0, text.length, 'quote').text).toBe('가\n나');
    });

    it('다른 줄 기호는 바꿔 단다(목록 → 번호)', () => {
        const text = '- 가\n- 나';
        expect(toggleLinePrefix(text, 0, text.length, 'ordered').text).toBe('1. 가\n2. 나');
    });

    it('여러 줄 사이 빈 줄은 건드리지 않는다', () => {
        const text = '가\n\n나';
        expect(toggleLinePrefix(text, 0, text.length, 'bullet').text).toBe('- 가\n\n- 나');
    });

    it('다음 줄 맨 앞에서 끝난 선택은 그 줄을 넣지 않는다', () => {
        const text = '가\n나';
        expect(toggleLinePrefix(text, 0, 2, 'heading').text).toBe('## 가\n나');
    });
});

describe('insertLink', () => {
    it('글자를 골랐으면 [글자](https://) 로 만들고 주소 자리를 선택한다', () => {
        const r = insertLink('도움말 보기', 0, 3);
        expect(r.text).toBe('[도움말](https://) 보기');
        expect(selected(r)).toBe('https://');
    });

    it('주소를 골랐으면 그것을 주소로 쓰고 글자 자리를 선택한다', () => {
        const r = insertLink('https://a.kr', 0, 12);
        expect(r.text).toBe('[링크 글자](https://a.kr)');
        expect(selected(r)).toBe('링크 글자');
    });

    it('아무것도 고르지 않았으면 자리표시 링크를 넣는다', () => {
        const r = insertLink('', 0, 0);
        expect(r.text).toBe('[링크 글자](https://)');
        expect(selected(r)).toBe('https://');
    });
});
