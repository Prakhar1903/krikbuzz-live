import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'public/**',
      'server/**',
      'src/**',
      'test/**',
      'apps/web/public/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['scripts/benchmark/*.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
    },
  },
  {
    // Railway supplies railway/iac in its own runtime. Keep syntax and style checks here.
    files: ['.railway/railway.ts'],
    languageOptions: { parserOptions: { projectService: false } },
  },
  {
    files: ['apps/api/src/db/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['apps/api/tests/**/*.ts', 'apps/web/tests/**/*.ts', 'scripts/benchmark/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
);
