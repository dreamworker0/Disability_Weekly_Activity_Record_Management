/**
 * 테스트 전용 타입 선언 — **런타임 동작은 바꾸지 않는다.**
 *
 * setup.ts 가 런타임에 `expect.extend` 로 붙이는 매처들(jest-dom · jest-axe)의 타입을
 * vitest 의 `Assertion` 에 알려 준다. 테스트 폴더가 tsc 검사 밖(tsconfig exclude)에
 * 있던 동안에는 이 선언이 없어도 아무도 몰랐다 — 2026-10 테스트를 type-check 에 편입하며
 * 드러난 에러 184건 중 168건이 이 두 가지였다.
 */
/// <reference types="@testing-library/jest-dom/vitest" />
// 이 파일은 모듈(import/export 있음)이라 `declare module 'vitest'` 가 **보강**으로 동작한다.
// jest-axe 는 타입이 아예 없어 보강할 대상이 없으므로 선언을 jest-axe.d.ts(스크립트)에 따로 둔다.
export {};

declare module 'vitest' {
    interface Assertion {
        /** `import 'jest-axe/extend-expect'` (setup.ts) 가 등록하는 매처 */
        toHaveNoViolations(): void;
    }
}
