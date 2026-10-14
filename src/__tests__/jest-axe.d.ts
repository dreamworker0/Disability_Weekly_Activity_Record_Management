/**
 * jest-axe 11 은 타입을 싣지 않는다(@types/jest-axe 를 새로 들이는 대신 — D15).
 * 테스트가 실제로 쓰는 `axe()` 하나만 선언한다. 매처 `toHaveNoViolations` 는 testing-env.d.ts.
 *
 * import 가 없는 **스크립트** 파일이어야 한다 — 모듈 파일 안의 `declare module` 은 보강으로
 * 해석되는데, 타입이 없는 모듈은 보강할 수 없다.
 */
declare module 'jest-axe' {
    export function axe(
        html: Element | string,
        options?: import('axe-core').RunOptions & import('axe-core').Spec,
    ): Promise<import('axe-core').AxeResults>;
}
