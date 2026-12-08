import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const directory = join(tmpdir(), 'kreile-precommit');
const lockId = createHash('sha256').update(directory).digest('hex').slice(0, 16);
const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\kreile-precommit-' + lockId : '\0kreile-precommit-' + lockId;

export async function withPrecommitLock(work) {
  mkdirSync(directory, { recursive: true });
  const pidFile = join(directory, 'precommit.pid');
  // Der Rechner gibt den IPC-Endpunkt auch bei einem Prozessabbruch frei.
  // Erst sein neuer Besitzer ersetzt eine hinterbliebene PID-Datei.
  const lock = createServer(socket => socket.destroy());
  let waiting = false;
  for (;;) {
    try {
      await once(lock.listen(endpoint), 'listening');
      break;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (!waiting) console.log('Pre-Commit wartet auf die laufende Prüfung.');
      waiting = true;
      await pause(500);
    }
  }
  try {
    writeFileSync(pidFile, String(process.pid));
    return await work();
  } finally {
    try {
      rmSync(pidFile, { force: true });
    } finally {
      lock.close();
    }
  }
}

function run(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Prüfschritt fehlgeschlagen: ' + args[0])));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rootId = createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16);
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  try {
    await withPrecommitLock(async () => {
      await run('scripts/quality/freigabe-schutz.mjs');
      await run('scripts/quality/standard-pruefung.mjs');
      await run('scripts/quality/doppel-pruefung.mjs');
      await run(tsc, '--noEmit', '--incremental', '--tsBuildInfoFile', join(directory, rootId + '.tsbuildinfo'));
      await run(process.env.npm_execpath, 'run', 'lint:staged');
      await run('scripts/test-staged-related.mjs');
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
