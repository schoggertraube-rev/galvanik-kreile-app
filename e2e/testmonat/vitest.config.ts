import { defineConfig, mergeConfig } from 'vitest/config';
import base from '../../vitest.config';

const config = mergeConfig(base, defineConfig({ test: {
  environment: 'node', fileParallelism: false, testTimeout: 60_000,
} }));
config.test = { ...config.test, include: ['e2e/testmonat/**/*.test.ts'] };
export default config;
