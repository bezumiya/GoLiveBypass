import { defineConfig } from 'vitest/config';
export default defineConfig({ test: {
  include: ['test/**/*.test.ts'],
  // Vários testes abrem processos de verdade: com a máquina ocupada (CI), 5 s não bastam
  testTimeout: 30_000,
} });
