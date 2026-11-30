import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { pathToFileURL } from 'node:url';

export function inspectFailedLog(log) {
  const tests = new Set();
  const errors = [];
  let flake = false;
  for (const rawLine of log.split(/\r?\n/)) {
    const plain = stripVTControlCharacters(rawLine.replaceAll('^[[', '\x1b['));
    const line = plain.split('\t').slice(2).join('\t') || plain;
    const message = line.replace(/^\d{4}-\d\d-\d\dT\S+\s*/, '').trim();
    if (message.startsWith('EXPECTED_RED ')) continue;
    const test = message.match(/^FAIL\s+(.+?\s+>\s+.+)$/)?.[1]
      ?? message.match(/^\d+\)\s+((?:\[[^\]]+\]\s+›\s+)?\S+:\d+:\d+\s+›\s+.+)$/)?.[1];
    if (test) tests.add(test.trim());
    if (/address already in use|failed to start docker container/i.test(message)) flake = true;
    if (errors.length < 50 && /##\[error\]|^FAIL\s|AssertionError|Error:|address already in use|failed to start docker container/i.test(message)) {
      errors.push(message.slice(0, 400));
    }
  }
  return { flake, tests: [...tests], errors };
}

function gh(...args) {
  const result = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'GitHub-Abfrage fehlgeschlagen.');
  return result.stdout;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const runId = process.argv[2];
    if (process.argv.length !== 3 || !/^\d+$/.test(runId ?? '')) throw new Error('Aufruf: node scripts/roter-schritt.mjs <Run-ID>');
    const run = JSON.parse(gh('run', 'view', runId, '--json', 'attempt,conclusion,jobs,status'));
    if (run.status !== 'completed' || run.conclusion !== 'failure') throw new Error('Der Lauf ist nicht abgeschlossen und fehlgeschlagen.');
    const failed = run.jobs.filter(entry => entry.conclusion === 'failure');
    const logArgs = ['run', 'view', runId, '--attempt', String(run.attempt), '--log-failed'];
    let log;
    try {
      log = gh(...logArgs);
    } catch (error) {
      if (failed.length === 0) throw error;
    }
    if (!log?.trim()) log = failed.map(entry => gh(...logArgs, '--job', String(entry.databaseId))).join('\n');
    if (!log.trim()) throw new Error('GitHub lieferte keine Fehlerzeilen für den Lauf.');
    const { flake, tests, errors } = inspectFailedLog(log);
    const job = failed[0];
    const step = job?.steps?.find(entry => entry.conclusion === 'failure');
    const firstFailure = [job?.name, step?.name].filter(Boolean).join(' · ');
    console.log(flake ? 'FLAKE' : 'ECHT ' + (tests[0] ?? (firstFailure || 'Fehlerstelle unbekannt')));
    if (firstFailure) console.log(firstFailure);
    for (const name of tests.slice(flake ? 0 : 1, 3)) console.log(name);
    for (const error of errors) console.log(error);
    if (flake && run.attempt === 1) {
      gh('run', 'rerun', runId, '--failed');
      console.log('Fehlgeschlagene Jobs einmal neu gestartet.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
