/**
 * 마크다운 서식 단추의 동작 — 글과 선택 범위를 받아 바뀐 글과 새 선택 범위를 돌려준다.
 *
 * 화면(MarkdownEditor)과 떼어 둔 이유: 선택 범위 계산이 틀리기 쉬운 부분이라 순수 함수로 두고
 * 테스트로 고정한다. 문법은 src/lib/miniMarkdown.ts 가 읽는 것만 만든다.
 */

export interface EditResult {
    text: string;
    selectionStart: number;
    selectionEnd: number;
}

/**
 * 선택한 글자를 기호로 감싼다(굵게 `**`, 기울임 `*`, 코드 `` ` ``).
 * 이미 감싸져 있으면 벗긴다. 선택이 없으면 자리표시 글자를 넣고 그것을 선택해 바로 덮어 쓰게 한다.
 */
export function toggleWrap(text: string, start: number, end: number, marker: string, placeholder: string): EditResult {
    const selected = text.slice(start, end);
    const m = marker.length;
    const ch = marker[0];

    // 선택 바깥에 기호가 붙어 있으면 벗긴다: **[글자]**
    const outerBefore = runLength(text, start, ch, -1);
    const outerAfter = runLength(text, end, ch, 1);
    if (hasMarker(outerBefore, m) && hasMarker(outerAfter, m)) {
        return {
            text: text.slice(0, start - m) + selected + text.slice(end + m),
            selectionStart: start - m,
            selectionEnd: end - m,
        };
    }
    // 선택 안에 기호까지 들어 있으면 벗긴다: [**글자**]
    if (
        selected.length >= m * 2 &&
        hasMarker(runLength(selected, 0, ch, 1), m) &&
        hasMarker(runLength(selected, selected.length, ch, -1), m)
    ) {
        const inner = selected.slice(m, selected.length - m);
        return { text: text.slice(0, start) + inner + text.slice(end), selectionStart: start, selectionEnd: start + inner.length };
    }

    // 선택 앞뒤 공백은 기호 밖으로 뺀다 — '**글자 **'는 굵게로 읽히지 않는다
    const lead = selected.length - selected.trimStart().length;
    const trail = selected.length - selected.trimEnd().length;
    const core = selected.trim() || placeholder;
    const before = text.slice(0, start) + selected.slice(0, lead);
    const after = selected.slice(selected.length - trail) + text.slice(end);
    const coreStart = before.length + m;
    return {
        text: before + marker + core + marker + after,
        selectionStart: coreStart,
        selectionEnd: coreStart + core.length,
    };
}

/** at 에서 dir 쪽으로 ch 가 몇 개 연달아 있는지 센다(dir -1 은 at 앞쪽, 1 은 at 부터 뒤쪽). */
function runLength(text: string, at: number, ch: string, dir: -1 | 1): number {
    let n = 0;
    let i = dir === -1 ? at - 1 : at;
    while (i >= 0 && i < text.length && text[i] === ch) {
        n++;
        i += dir;
    }
    return n;
}

/**
 * 연달아 붙은 기호 run 개 속에 marker(길이 m)가 들어 있는가.
 * 한 글자 기호(기울임 `*`, 코드 `` ` ``)는 홀수 개일 때만 — `**`(굵게) 안의 `*` 하나를
 * 기울임으로 착각해 벗기면 굵게가 기울임으로 바뀐다. `***`(굵게+기울임)는 둘 다 들어 있다.
 */
function hasMarker(run: number, m: number): boolean {
    if (run < m) return false;
    return m === 1 ? run % 2 === 1 : true;
}

/** 선택이 걸친 줄 전체의 [시작, 끝) */
function lineRange(text: string, start: number, end: number): [number, number] {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    // 줄 끝에서 선택이 끝나면(다음 줄 맨 앞) 그 다음 줄은 넣지 않는다
    const effectiveEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
    const nl = text.indexOf('\n', effectiveEnd);
    return [lineStart, nl === -1 ? text.length : nl];
}

export type LineStyle = 'heading' | 'bullet' | 'ordered' | 'quote';

const LINE_PREFIX_RE: Record<LineStyle, RegExp> = {
    heading: /^#{1,3}\s+/,
    bullet: /^\s*[-*+]\s+/,
    ordered: /^\s*\d{1,3}[.)]\s+/,
    quote: /^\s*>\s?/,
};

/**
 * 선택이 걸친 줄마다 앞에 기호를 붙인다(제목 `## `, 목록 `- `, 번호 `1. `, 인용 `> `).
 * 모든 줄에 이미 붙어 있으면 뗀다. 번호는 1부터 차례로 매긴다. 다른 줄 기호(목록 → 번호)는 바꿔 단다.
 */
export function toggleLinePrefix(text: string, start: number, end: number, style: LineStyle): EditResult {
    const [from, to] = lineRange(text, start, end);
    const lines = text.slice(from, to).split('\n');
    const re = LINE_PREFIX_RE[style];
    const allHave = lines.every(l => !l.trim() || re.test(l));

    let n = 0;
    const next = lines.map(l => {
        if (allHave) return l.replace(re, '');
        if (!l.trim() && lines.length > 1) return l;
        // 다른 줄 기호가 붙어 있으면 떼고 새로 단다
        const bare = Object.values(LINE_PREFIX_RE).reduce((s, r) => s.replace(r, ''), l);
        n += 1;
        const prefix = style === 'heading' ? '## ' : style === 'bullet' ? '- ' : style === 'ordered' ? `${n}. ` : '> ';
        return prefix + bare;
    }).join('\n');

    const result = text.slice(0, from) + next + text.slice(to);
    // 한 줄에 커서만 있었으면 커서를 줄 끝에 둔다(바로 이어 쓰게). 여러 줄이면 바뀐 줄 전체를 선택한다.
    if (start === end && lines.length === 1) {
        const caret = from + next.length;
        return { text: result, selectionStart: caret, selectionEnd: caret };
    }
    return { text: result, selectionStart: from, selectionEnd: from + next.length };
}

const LINK_LABEL = '링크 글자';
const LINK_URL = 'https://';

/**
 * 링크를 넣는다. 선택한 글자가 주소면 그것을 주소로, 아니면 글자로 쓴다.
 * 비어 있는 자리(주소 또는 글자)를 선택해 두어 바로 붙여 넣거나 덮어 쓰게 한다.
 */
export function insertLink(text: string, start: number, end: number): EditResult {
    const selected = text.slice(start, end).trim();
    const isUrl = /^(https?:\/\/|mailto:)\S+$/i.test(selected);
    if (isUrl) {
        const inserted = `[${LINK_LABEL}](${selected})`;
        return { text: text.slice(0, start) + inserted + text.slice(end), selectionStart: start + 1, selectionEnd: start + 1 + LINK_LABEL.length };
    }
    const label = selected || LINK_LABEL;
    const inserted = `[${label}](${LINK_URL})`;
    const urlStart = start + label.length + 3;
    return {
        text: text.slice(0, start) + inserted + text.slice(end),
        selectionStart: urlStart,
        selectionEnd: urlStart + LINK_URL.length,
    };
}
