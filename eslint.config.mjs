import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// Finds mistakes, not style: the layout of the code is left to whoever writes it.
export default tseslint.config(
  {ignores:['**/dist/**','**/node_modules/**','.knowledge-*/**','PO/**','Design/**','ARCHI/**']},
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions:{globals:{...globals.node}},
    rules:{
      // Control characters are refused on purpose in what people type.
      'no-control-regex':'off',
      '@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_',caughtErrors:'none',ignoreRestSiblings:true}],
    },
  },
  {
    files:['**/test/**','tests/**'],
    rules:{'@typescript-eslint/no-explicit-any':'off'},
  },
  {
    files:['apps/web/**','tests/**'],
    languageOptions:{globals:{...globals.browser}},
  },
  {
    files:['apps/web/src/**/*.{ts,tsx}'],
    plugins:{'react-hooks':reactHooks},
    rules:{'react-hooks/rules-of-hooks':'error','react-hooks/exhaustive-deps':'error'},
  },
);
