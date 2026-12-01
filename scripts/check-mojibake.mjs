import { execFileSync } from 'node:child_process';

const [base, head] = process.argv.slice(2);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const mergeBase = git('merge-base', base, head).trim();
const patch = git('diff', '--no-ext-diff', '--no-color', '--unified=0', mergeBase, head);
// UTF-8 sequences for German letters and common punctuation misread as Windows-1252 or Latin-1.
const characters = '\u00c4\u00d6\u00dc\u00e4\u00f6\u00fc\u00df\u00a0\u00b7\u00a7\u2013\u2014\u2018\u2019\u201a\u201c\u201d\u201e\u2022\u2026\u20ac\u2192\u2713';
const windows = new TextDecoder('windows-1252');
const broken = new Set([...characters].flatMap(character => {
  const bytes = Buffer.from(character);
  return [windows.decode(bytes), bytes.toString('latin1')];
}));

let file;
let line;
for (const entry of patch.split('\n')) {
  if (entry.startsWith('diff --git ')) {
    file = undefined;
    line = undefined;
  } else if (line === undefined && entry.startsWith('+++ ')) {
    file = entry.slice(4);
  } else if (entry.startsWith('@@ ')) {
    line = Number(entry.match(/\+(\d+)/)[1]);
  } else if (file && line !== undefined && entry.startsWith('+')) {
    const added = entry.slice(1);
    if (added.includes('\uFFFD') || [...broken].some(sequence => added.includes(sequence))) {
      console.error(`Mojibake: ${file}:${line}`);
      process.exitCode = 1;
    }
    line++;
  }
}
