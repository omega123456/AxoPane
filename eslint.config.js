import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import { localRulesPlugin } from './scripts/eslint-local-rules.mjs'

const MAXIMUM_FUNCTION_LINES = 60

const NAMED_CONDITIONS_RULE = { 'local/named-conditions': 'error' }
const ID_LENGTH_RULE = {
  'id-length': ['error', { min: 2, properties: 'never', exceptions: ['_'] }],
}
const COMPLEXITY_RULE = { complexity: ['error', 10] }
const MAX_PARAMS_RULE = { 'max-params': ['error', 3] }
const MAX_DEPTH_RULE = { 'max-depth': ['error', 2] }
const FUNCTION_LENGTH_RULE = {
  'max-lines-per-function': [
    'error',
    { max: MAXIMUM_FUNCTION_LINES, skipBlankLines: true, skipComments: true },
  ],
}
const TEST_FUNCTION_LENGTH_RULE = {
  'local/test-function-length': ['error', { max: MAXIMUM_FUNCTION_LINES }],
}
const FILE_LENGTH_RULE = {
  'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
}
const NESTED_TERNARY_RULE = { 'no-nested-ternary': 'error' }
const ELSE_RULE = {
  'no-restricted-syntax': [
    'error',
    {
      selector: 'IfStatement[alternate]',
      message: 'Use guard clauses, a lookup table, or a named function instead of else',
    },
  ],
}
const MAGIC_NUMBERS_RULE = {
  'no-magic-numbers': 'off',
  '@typescript-eslint/no-magic-numbers': [
    'error',
    {
      ignore: [0, 1, -1],
      ignoreArrayIndexes: true,
      ignoreDefaultValues: true,
      ignoreClassFieldInitialValues: true,
      ignoreEnums: true,
      ignoreNumericLiteralTypes: true,
      ignoreReadonlyClassProperties: true,
      ignoreTypeIndexes: true,
    },
  ],
}
const COUNT_ONLY_ASSERTIONS_RULE = { 'local/no-count-only-assertions': 'error' }
const OBJECT_SHORTHAND_RULE = { 'object-shorthand': ['error', 'consistent'] }
const NON_NULL_ASSERTION_RULE = { '@typescript-eslint/no-non-null-assertion': 'error' }
const UNNECESSARY_TYPE_ASSERTION_RULE = {
  '@typescript-eslint/no-unnecessary-type-assertion': 'error',
}

export const TEST_FILES = ['src/tests/**/*.{ts,tsx}', 'e2e/**/*.ts']

export const TEST_DATA_FILES = [
  '**/*.expected.ts',
  '**/*.fixtures.ts',
  'src/tests/utils/*-fixtures.ts',
  'src/tests/playwright-fixtures/**',
]

const HARNESS_AND_ROOT_TEST_FILES = [
  'src/tests/ipc-mock.ts',
  'src/tests/fixtures.ts',
  'src/tests/setup.ts',
  'src/tests/element-width.ts',
  'src/tests/utils/**/*.{ts,tsx}',
  'src/tests/App.test.tsx',
  'src/tests/Navigation.test.tsx',
  'src/tests/scripts/**/*.ts',
]

const STORE_TEST_FILES = ['src/tests/stores/**/*.ts']

const HARNESS_AND_STORE_TEST_FILES = [...HARNESS_AND_ROOT_TEST_FILES, ...STORE_TEST_FILES]

const COMPONENT_LIB_AND_E2E_TEST_FILES = [
  'src/tests/components/**/*.{ts,tsx}',
  'src/tests/lib/**/*.{ts,tsx}',
  'src/tests/playwright-fixtures/**/*.ts',
  'e2e/**/*.ts',
]

const HELPER_ADOPTED_TEST_FILES = [
  ...HARNESS_AND_STORE_TEST_FILES,
  ...COMPONENT_LIB_AND_E2E_TEST_FILES,
]

export const TEST_CONFORMANCE_RULE_SCOPES = [
  { files: HELPER_ADOPTED_TEST_FILES, rules: NAMED_CONDITIONS_RULE },
  { files: TEST_FILES, rules: ID_LENGTH_RULE },
  { files: [], rules: COMPLEXITY_RULE },
  { files: HELPER_ADOPTED_TEST_FILES, rules: MAX_PARAMS_RULE },
  { files: [], rules: MAX_DEPTH_RULE },
  { files: TEST_FILES, rules: TEST_FUNCTION_LENGTH_RULE },
  { files: TEST_FILES, rules: FILE_LENGTH_RULE },
  { files: [], rules: NESTED_TERNARY_RULE },
  { files: [], rules: ELSE_RULE },
  { files: TEST_FILES, ignores: TEST_DATA_FILES, rules: MAGIC_NUMBERS_RULE },
  { files: TEST_FILES, rules: COUNT_ONLY_ASSERTIONS_RULE },
  { files: TEST_FILES, rules: OBJECT_SHORTHAND_RULE },
  { files: TEST_FILES, rules: NON_NULL_ASSERTION_RULE },
  { files: TEST_FILES, rules: UNNECESSARY_TYPE_ASSERTION_RULE },
]

function hasFiles(ruleScope) {
  return ruleScope.files.length > 0
}

const enabledTestConformanceRuleScopes = TEST_CONFORMANCE_RULE_SCOPES.filter(hasFiles)

export default tseslint.config(
  {
    ignores: ['dist', 'coverage', 'src-tauri/target', 'playwright-report'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      local: localRulesPlugin,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-console': 'error',
    },
  },
  {
    files: ['vite.config.ts', 'vitest.config.ts', 'e2e/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/tests/**'],
    rules: {
      ...NAMED_CONDITIONS_RULE,
      ...ID_LENGTH_RULE,
      ...COMPLEXITY_RULE,
      ...MAX_PARAMS_RULE,
      ...MAX_DEPTH_RULE,
      ...FUNCTION_LENGTH_RULE,
      ...FILE_LENGTH_RULE,
      ...NESTED_TERNARY_RULE,
      ...ELSE_RULE,
      ...MAGIC_NUMBERS_RULE,
    },
  },
  {
    files: ['src/lib/app-log-commands.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['src/tests/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        project: ['./tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  ...enabledTestConformanceRuleScopes,
)
