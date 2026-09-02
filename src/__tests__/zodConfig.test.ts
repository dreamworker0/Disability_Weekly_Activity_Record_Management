import { readFileSync } from 'fs';
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import '../lib/zodConfig';

describe('Zod JIT 비활성화', () => {
    it('zodConfig 를 로드하면 jitless 가 켜진다', () => {
        // JIT 이 켜져 있으면 zod 가 `Function('')` 로 실행 가능 여부를 탐침하는데,
        // 우리 CSP 에는 'unsafe-eval' 이 없어 CSP 위반 리포트가 쌓인다.
        expect(z.config().jitless).toBe(true);
    });

    it('main.tsx 의 첫 import 가 zodConfig 다 (import 호이스팅 방어)', () => {
        // ES 모듈은 본문보다 import 가 먼저 평가된다. 다른 import 가 앞서면
        // 그 모듈이 만든 스키마가 설정 적용 전에 탐침을 돌릴 수 있다.
        const main = readFileSync('src/main.tsx', 'utf8');
        const firstImport = main.split(/\r?\n/).find((line) => line.startsWith('import '));
        expect(firstImport).toBe("import './lib/zodConfig';");
    });
});
