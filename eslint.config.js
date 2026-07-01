// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([globalIgnores(['dist', 'coverage', 'functions', 'ios', 'android', 'public', 'scripts/print-css-repro']), {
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
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: 'firebase',
          message: 'firebase 루트 import 금지 → firebase/app, firebase/firestore, firebase/auth 등 sub-path 를 사용하세요. 트리쉐이킹 손실 방지.',
        },
      ],
    }],
    'jsx-a11y/click-events-have-key-events': 'warn',
    'jsx-a11y/no-static-element-interactions': 'warn',
    'jsx-a11y/no-noninteractive-element-interactions': 'off',
    'jsx-a11y/label-has-associated-control': 'off',
    'jsx-a11y/no-autofocus': 'off',
    'jsx-a11y/aria-role': 'off',
    'jsx-a11y/interactive-supports-focus': 'off',
    'react-hooks/refs': 'off',
    'react-hooks/immutability': 'off',
    'react-hooks/set-state-in-effect': 'off',
  },
}, {
  files: ['scripts/**/*.js', '*.config.js', '*.config.ts'],
  languageOptions: {
    globals: globals.node,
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
}, ...storybook.configs["flat/recommended"]])
