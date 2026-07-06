// @ts-check
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/drizzle/**',
      '.embedded-postgres/**',
      'apps/web/**', // owned by the web worktree
    ],
  },
  ...tseslint.configs.recommended.map((cfg) => ({
    ...cfg,
    files: ['**/*.ts', '**/*.mts', '**/*.cts'],
  })),
  {
    // Hard requirement: no explicit `any` in the logic packages.
    files: ['packages/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Isolation guard (plan.md §5.4): app code must not build raw, workspace-less
    // Drizzle/postgres clients. Connections are created only inside packages/db.
    files: ['apps/**/*.ts'],
    ignores: ['apps/**/*.test.ts', 'apps/**/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'postgres',
              message:
                'Do not create raw postgres connections in app code. Use createSql/createDb from @flowtick/db.',
            },
            {
              name: 'drizzle-orm/postgres-js',
              message:
                'Do not create raw Drizzle clients in app code. Use createDb/scopedDb from @flowtick/db.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    languageOptions: {
      sourceType: 'module',
    },
  },
);
