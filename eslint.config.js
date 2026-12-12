import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'playwright-report', 'test-results', 'public'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strict],
    languageOptions: {
      ecmaVersion: 2023,
      globals: { ...globals.browser },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
    },
  },
  {
    // Architectural boundary: the domain layer is pure and portable.
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['three', 'three/*', 'nedo-web-sim', 'nedo-web-sim/*'],
              message: 'domain must not depend on rendering or the solver',
            },
            {
              group: ['react', 'react-dom', '@mantine/*'],
              message: 'domain must not depend on UI',
            },
            {
              group: ['**/engine/**', '**/ui/**', '**/platform/**', '**/application/**'],
              message: 'domain must not import outer layers',
            },
          ],
        },
      ],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'navigator'],
    },
  },
  {
    files: ['src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['three', 'three/*', 'nedo-web-sim', 'nedo-web-sim/*'],
              message: 'application talks to the engine through the ClothRuntime port',
            },
            {
              group: ['react', 'react-dom', '@mantine/*'],
              message: 'application must not depend on UI',
            },
            {
              group: ['**/engine/**', '**/ui/**'],
              message: 'application must not import outer layers',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['tools/**/*.{js,mjs}', '*.config.{js,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
);
