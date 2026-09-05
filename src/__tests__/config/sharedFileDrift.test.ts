/**
 * 공유 파일 드리프트 검사가 **실제로 드리프트를 잡는가.**
 *
 * ## 왜 이 테스트가 있는가
 *
 * 도입할 때 이 검사가 **항상 통과했다.** 검사기가 `banner()` 를 복사 스크립트에서
 * import 했는데, 그 모듈은 **import 만으로 복사를 수행**한다. 즉 검사가 드리프트를 스스로
 * 고친 뒤 "일치합니다" 를 냈다. 사본을 손으로 고쳐 확인해 보고 나서야 알았다.
 *
 * 게이트의 고장 방식이 "조용한 통과" 인 전형적인 사례라, 그 계약을 여기서 고정한다:
 *  1. 순수 데이터 모듈(`shared-files.mjs`)은 import 해도 **파일을 쓰지 않는다**
 *  2. 배너·목록이 복사와 검사 양쪽의 **단일 출처**다
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { SHARED_FILES, banner } from '../../../scripts/shared-files.mjs';

const ROOT = resolve(__dirname, '..', '..', '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const norm = (s: string) => s.replace(/\r\n/g, '\n');

describe('shared-files — 목록과 배너', () => {
    it('공유 파일 목록이 비어 있지 않고 각 항목에 이유가 붙어 있다', () => {
        expect(SHARED_FILES.length).toBeGreaterThan(0);
        for (const entry of SHARED_FILES) {
            expect(entry.source).toMatch(/^src\//);
            expect(entry.target).toMatch(/^functions\/src\//);
            // "왜 같아야 하나" 가 없으면 나중에 누군가 목록에서 지워도 근거를 알 수 없다.
            expect(entry.why.length).toBeGreaterThan(10);
        }
    });

    it('배너가 정본 경로와 "고치지 마세요" 를 담는다', () => {
        const text = banner('src/lib/example.ts');
        expect(text).toContain('src/lib/example.ts');
        expect(text).toContain('직접 고치지 마세요');
        expect(text.endsWith('\n')).toBe(true);
    });

    // 이게 핵심이다 — 검사기가 이 모듈만 import 하므로, 여기에 부수효과가 있으면
    // 검사가 드리프트를 고쳐 버린다(도입 시 실제로 그랬다).
    it('순수 데이터 모듈이다 — 파일 쓰기 코드를 담지 않는다', () => {
        const source = read('scripts/shared-files.mjs');
        expect(source).not.toMatch(/writeFileSync|copyFileSync|appendFileSync/);
    });

    it('드리프트 검사기는 복사 스크립트를 import 하지 않는다', () => {
        const checker = read('scripts/check-shared-drift.ts');
        expect(checker).not.toContain("from './copy-shared-to-functions.mjs'");
        expect(checker).toContain("from './shared-files.mjs'");
    });
});

describe('현재 사본이 정본과 일치한다', () => {
    it.each(SHARED_FILES.map((f) => [f.target, f.source] as const))(
        '%s 가 %s 와 같다',
        (target, source) => {
            expect(norm(read(target))).toBe(norm(banner(source) + read(source)));
        },
    );

    it('사본 상단에 생성물 배너가 있다 (파일을 연 사람이 바로 알 수 있게)', () => {
        for (const { target } of SHARED_FILES) {
            expect(read(target).startsWith('// ⚠️ 이 파일은 생성된 사본입니다')).toBe(true);
        }
    });
});
