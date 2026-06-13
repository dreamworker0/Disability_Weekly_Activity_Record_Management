---
name: resolve-eslint-typescript
description: 타입스크립트 any 타입 사용 제한 및 명확한 타입 정의를 위한 코딩 가이드라인
---

# TypeScript & ESLint Strictness Guide

프로젝트의 타입 안정성을 유지하기 위해 코드 작성 및 리팩토링 시 다음 타입 규칙을 반드시 준수해야 합니다. 특히 `@typescript-eslint/no-explicit-any` 린트 에러를 방지하는 것이 핵심입니다.

## 1. `any` 타입 사용 금지
*   **원칙**: 새로운 코드를 작성하거나 기존 코드를 수정할 때 `any` 타입은 절대로 사용하지 않습니다.
*   **해결책**: 데이터의 구조를 알 수 없는 경우 `unknown`을 사용하고, 런타임에 타입 가드(Type Guard)나 Zod 스키마를 통해 검증한 후 사용합니다.

## 2. 명시적 인터페이스(Interface) 및 타입(Type) 선언
*   API 응답, Firestore 문서 데이터, 외부 라이브러리 연동 시 반드시 데이터 구조에 맞는 `interface` 또는 `type`을 정의합니다.
*   **예시**:
    ```typescript
    // ❌ Bad
    const data: any = await fetchData();
    
    // ✅ Good
    interface UserProfile {
      id: string;
      name: string;
      role: 'admin' | 'user';
    }
    const data: UserProfile = await fetchData();
    ```

## 3. 유틸리티 타입 적극 활용
*   `Partial<T>`, `Pick<T, K>`, `Omit<T, K>`, `Record<K, T>` 등의 내장 유틸리티 타입을 활용하여 중복된 타입 선언을 피하고 코드의 재사용성을 높입니다.

## 4. Third-party 라이브러리 및 브라우저 API 반환 값 처리
*   타입 정의를 제공하지 않는 라이브러리를 사용할 경우, `any`로 강제 캐스팅(`as any`)하기보다는 `src/types/` 경로에 해당 모듈의 선언 파일(`.d.ts`)을 추가하거나 자체 래퍼 타입을 정의합니다.
*   Excel 데이터, 파일 객체, 이벤트 객체 등 DOM 또는 브라우저 API 반환 값은 `any`가 아닌 React나 DOM에서 제공하는 명확한 타입을 사용합니다. (예: `React.ChangeEvent<HTMLInputElement>`)
