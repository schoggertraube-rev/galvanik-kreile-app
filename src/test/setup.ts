import '@testing-library/jest-dom';
import { aroundAll } from 'vitest';

if (process.env.KREILE_ACCEPTANCE_LOCAL_STORAGE === '1') {
  // Install the fixture after file-level guards have rejected inherited credentials.
  aroundAll(async runSuite => {
    const { withLocalReplayStorage } = await import('./localReplayStorage');
    await withLocalReplayStorage(runSuite);
  });
}
