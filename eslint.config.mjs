// The linter (npm run lint): only ESLint's recommended rules, to catch unused code and undefined names. No style rules.
// Each folder gets only the globals it really has, so server code that uses a page API (or the other way round) is an error.
import js from '@eslint/js';
import globals from 'globals';

const PURE = ['public/ride-core.mjs', 'public/combine-core.mjs'];

export default [
  { ignores: ['**/node_modules/', '**/out/', '**/.vercel/', '.claude/'] },
  { files: ['**/*.{js,mjs}'], ...js.configs.recommended },
  { files: ['**/*.{js,mjs}'], ignores: ['public/**', 'backtest/public/**'], languageOptions: { globals: globals.node } },
  { files: ['public/**/*.mjs'], ignores: PURE, languageOptions: { globals: globals.browser } },
  // Shared by the server and the browser: no Node or page APIs, only the language itself.
  { files: PURE, languageOptions: { globals: {} } },
  // This test puts a page's `document` on the global object itself.
  { files: ['test/lazy-accuracy.test.mjs'], languageOptions: { globals: { document: 'readonly' } } },
  {
    files: ['**/*.{js,mjs}'],
    rules: {
      // Left unused on purpose: names that start with _, keys taken out of an object to drop them, and the error in a catch.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' }],
    },
  },
  // Not polished: this code goes when the dashboard's accuracy part is retired (suggestions.md, section 2).
  { files: ['public/app/accuracy.mjs'], rules: { 'no-useless-assignment': 'off' } },
];
