import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([globalIgnores([
  'dist', 'coverage', 'ios', 'android', 'public', 'scripts/print-css-repro',
  // functions/ 는 **더 이상 통째로 무시하지 않는다** — 빌드 산출물만 제외한다.
  // 2026-09 이전에는 'functions' 전체가 무시 대상이라 CLAUDE.md 의 "enforces no-explicit-any"
  // 와 agents.md §1.1 의 "D4~D6 자동 검출" 이 Cloud Functions 에는 거짓이었다.
  'functions/lib', 'functions/node_modules',
  // Claude Code 작업 사본(.claude/worktrees)은 저장소 전체 복제본이다 — 검사 대상이 아니다.
  '.claude',
]), {
  files: ['**/*.{js,jsx}'],
  extends: [
    js.configs.recommended,
    reactHooks.configs.flat.recommended,
    reactRefresh.configs.vite,
    jsxA11y.flatConfigs.recommended,
  ],
  languageOptions: {
    ecmaVersion: 2020,
    globals: globals.browser,
    parserOptions: {
      ecmaVersion: 'latest',
      ecmaFeatures: { jsx: true },
      sourceType: 'module',
    },
  },
  rules: {
    'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    'no-restricted-globals': ['error',
      { name: 'confirm', message: 'window.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { name: 'alert', message: 'window.alert 금지 → useToast() 훅을 사용하세요.' },
      { name: 'prompt', message: 'window.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
    ],
    'no-restricted-properties': ['error',
      { object: 'window', property: 'confirm', message: 'window.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { object: 'window', property: 'alert', message: 'window.alert 금지 → useToast() 훅을 사용하세요.' },
      { object: 'window', property: 'prompt', message: 'window.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
      { object: 'globalThis', property: 'confirm', message: 'globalThis.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { object: 'globalThis', property: 'alert', message: 'globalThis.alert 금지 → useToast() 훅을 사용하세요.' },
      { object: 'globalThis', property: 'prompt', message: 'globalThis.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
    ],
  },
}, {
  files: ['**/*.{ts,tsx}'],
  extends: [
    js.configs.recommended,
    ...tseslint.configs.recommended,
    reactHooks.configs.flat.recommended,
    reactRefresh.configs.vite,
    jsxA11y.flatConfigs.recommended,
  ],
  languageOptions: {
    ecmaVersion: 2020,
    globals: globals.browser,
    parser: tseslint.parser,
    parserOptions: {
      ecmaVersion: 'latest',
      ecmaFeatures: { jsx: true },
      sourceType: 'module',
      // typescript-eslint 8.71+ 는 tsconfig 가 여러 곳에 보이면(작업 사본·functions 등) 기준 폴더를
      // 추측하지 않고 파싱을 거부한다. 저장소 루트로 못 박는다.
      tsconfigRootDir: import.meta.dirname,
    },
  },
  rules: {
    '@typescript-eslint/no-unused-vars': ['warn', { varsIgnorePattern: '^[A-Z_]', argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-empty-object-type': 'off',
    'no-unused-vars': 'off',
    'no-restricted-globals': ['error',
      { name: 'confirm', message: 'window.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { name: 'alert', message: 'window.alert 금지 → useToast() 훅을 사용하세요.' },
      { name: 'prompt', message: 'window.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
    ],
    'no-restricted-properties': ['error',
      { object: 'window', property: 'confirm', message: 'window.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { object: 'window', property: 'alert', message: 'window.alert 금지 → useToast() 훅을 사용하세요.' },
      { object: 'window', property: 'prompt', message: 'window.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
      { object: 'globalThis', property: 'confirm', message: 'globalThis.confirm 금지 → useConfirm() 훅을 사용하세요.' },
      { object: 'globalThis', property: 'alert', message: 'globalThis.alert 금지 → useToast() 훅을 사용하세요.' },
      { object: 'globalThis', property: 'prompt', message: 'globalThis.prompt 금지 → useConfirm() 또는 커스텀 입력 UI를 사용하세요.' },
    ],
    // 재도입 금지 목록(.agent/rules/do-not-reintroduce.md)의 기계 집행분.
    // 산문 규칙은 읽는 사람에게만 작동한다 — 실제로 2026-07 리팩터가 R4 를, 문서 지침이
    // R11 을 계속 재생산했다. import 로 잡을 수 있는 것은 여기서 막는다.
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: 'firebase',
          message: 'firebase 루트 import 금지 → firebase/app, firebase/firestore, firebase/auth 등 sub-path 를 사용하세요. 트리쉐이킹 손실 방지.',
        },
        {
          name: 'html2canvas',
          message: '⛔ R1 — DOM 캡처 PDF 는 2026-06-27 제거됨(수십 MB 비트맵·oklch 색 깨짐·rowSpan 잘림). 네이티브 인쇄(window.print() + PrintViewShell)를 쓰세요 → .agent/skills/add-print-view/SKILL.md',
        },
        {
          name: 'html2pdf.js',
          message: '⛔ R1 — DOM 캡처 PDF 는 2026-06-27 제거됨. 네이티브 인쇄(window.print() + PrintViewShell)를 쓰세요 → .agent/skills/add-print-view/SKILL.md',
        },
        {
          name: 'react-hot-toast',
          message: '⛔ R11 — <Toaster /> 를 마운트하지 않아 호출이 **무음 no-op** 이었다(32곳 방치). 컴포넌트·훅은 useToast(), React 트리 밖은 src/lib/notify.ts 의 toast 를 쓰세요.',
        },
        {
          name: 'xlsx',
          message: '⛔ R6 — 원본 xlsx 는 SheetJS 가 npm 발행을 중단해 보안 패치가 없다. 패치된 미러 @e965/xlsx 를 쓰세요(API 동일).',
        },
      ],
    }],
    'jsx-a11y/click-events-have-key-events': 'warn',
    'jsx-a11y/no-static-element-interactions': 'warn',
    // ── 2026-10 복원 ─────────────────────────────────────────────────────────
    // 아래 셋은 'off' 줄을 지워 recommended 기본값(error)으로 되돌렸다. 복원 시점 위반은
    // no-noninteractive-element-interactions 0건 · interactive-supports-focus 1건 ·
    // label-has-associated-control 65건(24파일)이었고 모두 고쳤다(htmlFor/id·fieldset 등).
    // react-hooks/immutability 도 같다(2건 — 선언 전 접근을 선언 순서로 해소).
    //
    // aria-role 은 켜되 컴포넌트 prop 은 보지 않는다. 위반 2건이 모두 `<UserManual role="admin">`
    // 처럼 **우리 컴포넌트의 role prop**(사용자 권한)이었다 — ARIA role 이 아니다.
    'jsx-a11y/aria-role': ['error', { ignoreNonDOM: true }],
    //
    // ── 의도적으로 'off' 유지 ───────────────────────────────────────────────
    // no-autofocus: 10곳 모두 **사용자가 방금 연** 모달·드롭다운·인라인 편집의 첫 입력이다.
    //   페이지 로드 때 포커스를 빼앗는 것(규칙이 막으려는 것)과 달리, 열자마자 입력 칸에 포커스가
    //   가야 키보드·스크린리더 사용자가 다음 동작을 찾는다. 켜면 접근성이 오히려 나빠진다.
    'jsx-a11y/no-autofocus': 'off',
    // refs: 렌더 중 ref.current 읽기/쓰기 50건 중 41건이 ActivityRecordManager.tsx 다(최신 값 보관용
    //   ref 패턴). 고치려면 그 화면의 상태 흐름을 다시 짜야 하고, 활동기록 편집은 자동 저장·동시 편집이
    //   얽혀 있어 회귀 위험이 크다. 화면을 재설계할 때 함께 켠다.
    'react-hooks/refs': 'off',
    // set-state-in-effect: 50건/46파일 — 거의 전부 "orgId 가 바뀌면 effect 에서 조회해 setState" 하는
    //   이 저장소의 표준 데이터 로딩 패턴이다. 규칙을 맞추려면 로딩 구조 전체(훅 46개)를 바꿔야 하고
    //   렌더 타이밍이 달라져 깜빡임·중복 조회 같은 렌더 버그를 부른다. 일괄 수정 대상이 아니다.
    'react-hooks/set-state-in-effect': 'off',
  },
}, {
  files: ['scripts/**/*.js', '*.config.js', '*.config.ts'],
  languageOptions: {
    globals: globals.node,
  },
}, {
  // ── Cloud Functions (런타임 Node 22, CJS 빌드) ─────────────────────────────────
  // 프론트 블록은 브라우저 전역·React 규칙을 전제하므로 별 블록으로 둔다.
  files: ['functions/src/**/*.ts'],
  extends: [tseslint.configs.recommended],
  languageOptions: {
    globals: globals.node,
    parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  },
  rules: {
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-restricted-imports': ['error', {
      paths: [
        {
          // ⛔ R7 — 미사용으로 제거됐다(전이 취약점·번들 비대).
          name: 'googleapis',
          message: '⛔ R7 — functions 에 googleapis 를 다시 넣지 마세요. 필요한 개별 @google-cloud/* 클라이언트만 추가합니다.',
        },
      ],
    }],
  },
}, {
  files: ['**/*.test.{js,jsx,ts,tsx}', '**/__tests__/**/*.{js,jsx,ts,tsx}'],
  languageOptions: {
    globals: {
      vi: 'readonly',
      describe: 'readonly',
      it: 'readonly',
      expect: 'readonly',
      beforeEach: 'readonly',
      afterEach: 'readonly',
      beforeAll: 'readonly',
      afterAll: 'readonly',
    },
  },
  rules: {
    // 테스트 모킹(부분 픽스처·모듈 패스스루)에는 any 가 불가피하고 안전성 이득이 없어 허용.
    '@typescript-eslint/no-explicit-any': 'off',
  },
}])
