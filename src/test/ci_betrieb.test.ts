// @vitest-environment node

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { inspectFailedLog } from '../../scripts/roter-schritt.mjs';

it('nennt fehlgeschlagene Vitest- und Playwright-Fälle', () => {
  const result = inspectFailedLog([
    'Job\tVitest\t2026-11-30T14:00:00Z \x1b[31mFAIL\x1b[0m src/test/beispiel.test.ts > TEST Ablehnung',
    'Job\tPlaywright\t2026-11-30T14:00:01Z ^[[1A^[[2K  1) e2e/beispiel.spec.ts:1:1 › TEST Eingabe › TEST Speicherung',
  ].join('\n'));
  expect(result.flake).toBe(false);
  expect(result.tests).toEqual([
    'src/test/beispiel.test.ts > TEST Ablehnung',
    'e2e/beispiel.spec.ts:1:1 › TEST Eingabe › TEST Speicherung',
  ]);
});

it.each(['address already in use', 'failed to start docker container'])('erkennt Runner-Flakes mit %s', message => {
  expect(inspectFailedLog('Replay\tStart\t2026-11-30T14:00:00Z ' + message)).toMatchObject({
    flake: true, errors: [message],
  });
});

it('übernimmt eine alte PID-Datei und lässt die zweite Prüfung nacheinander laufen', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'TEST-kreile-precommit-'));
  const directory = join(temp, 'kreile-precommit');
  mkdirSync(directory);
  writeFileSync(join(directory, 'precommit.pid'), '0');
  function start(hold: boolean) {
    const work = hold ? "await new Promise(resolve => process.stdin.once('data', resolve)); process.stdin.pause();" : '';
    const child = spawn(process.execPath, ['--input-type=module', '-e',
      "import { withPrecommitLock } from './scripts/verify-precommit.mjs'; await withPrecommitLock(async () => { console.log('TEST Prüfung betreten'); " + work + ' });',
    ], { env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += String(chunk); });
    return { child, output: () => output, exited: once(child, 'close') };
  }
  const first = start(true);
  let second: ReturnType<typeof start> | undefined;
  try {
    await vi.waitFor(() => expect(first.output()).toContain('TEST Prüfung betreten'));
    second = start(false);
    await vi.waitFor(() => expect(second?.output()).toContain('Pre-Commit wartet'));
    expect(second.output()).not.toContain('TEST Prüfung betreten');
    first.child.stdin.end('TEST fertig\n');
    expect(await first.exited).toEqual([0, null]);
    expect(await second.exited).toEqual([0, null]);
    expect(second.output()).toContain('TEST Prüfung betreten');
  } finally {
    first.child.kill();
    second?.child.kill();
    await Promise.allSettled([first.exited, second?.exited]);
    rmSync(join(directory, 'precommit.pid'), { force: true });
    rmdirSync(directory);
    rmdirSync(temp);
  }
});
