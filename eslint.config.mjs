// ESLint ketat untuk backend: typescript-eslint strict + type-checked, tanpa `any`.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dist-tools', 'coverage', 'node_modules', '.data', 'src/db/types.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: { allowDefaultProject: ['*.js', '*.mjs', 'scripts/*.mjs', 'test/setup/*.mjs'] }, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // NestJS memakai kelas dengan dekorator saja (module) dan konstruktor kosong — pola framework, bukan kode mati.
      '@typescript-eslint/no-extraneous-class': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Augmentasi tipe Express (`declare global { namespace Express … }`) adalah pola resmi @types/express.
      '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],
      // Aturan baru typescript-eslint 8.74: NestJS mendeklarasikan tipe opsi (NestApplicationContextOptions) sebagai
      // kelas, sehingga setiap objek opsi biasa ditandai. Alarm palsu untuk pola resmi framework.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['**/*.spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      // Body respons supertest bertipe `any`; uji memeriksanya dengan expect + validasi kontrak OpenAPI.
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
);
