// @vitest-environment node
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { entschluessleKrsb1, verschluessleKrsb1, verschluessleKrsb1Segmente } from './krsb1.mjs';

const testdaten = JSON.parse(await readFile(new URL('./testvektoren/krsb1.json', import.meta.url), 'utf8'));
const kopf = Buffer.from(testdaten.kopf);
const privat = createPrivateKey({ key: Buffer.from(testdaten.testSchluesselPkcs8Der, 'base64'), format: 'der', type: 'pkcs8' });
const segment = 4194304;

function klartext(bytes) {
  const text = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) text[i] = (17 * i + 3) % 256;
  return text;
}

async function datei(teile) {
  const bytes = [];
  for await (const teil of teile) bytes.push(teil);
  return Buffer.concat(bytes);
}

async function mitZiel(pruefung) {
  const ordner = await mkdtemp(join(tmpdir(), 'kreile-krsb1-test-'));
  const ziel = join(ordner, 'auszug');
  try {
    await pruefung(ziel, ordner);
  } finally {
    try { await unlink(ziel); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
    await rmdir(ordner);
  }
}

it.each(testdaten.vektoren)('ergibt denselben KRSB1-Beleg · $fall', async ({ bytes, sha256 }) => {
  const original = klartext(bytes);
  const chiffrat = await datei(verschluessleKrsb1Segmente([original.subarray(0, 17), original.subarray(17)],
    kopf, Buffer.from(testdaten.datenSchluessel, 'hex'), Buffer.from(testdaten.noncePraefix, 'hex')));
  expect(createHash('sha256').update(kopf).update(chiffrat).digest('hex')).toBe(sha256);
  await mitZiel(async (ziel) => {
    await entschluessleKrsb1([kopf.subarray(0, 4), kopf.subarray(4), chiffrat], ziel, privat);
    expect((await readFile(ziel)).equals(original)).toBe(true);
  });
});

it('verschlüsselt denselben Strom mit neuen Schlüsseln und behält bei beschädigten Dateien das alte Ziel', async () => {
  const original = klartext(2 * segment + 19);
  const schluessel = { schluesselId: 'TEST-AUSZUG', oeffentlicherSchluessel: createPublicKey(privat) };
  const chiffrat = await datei(verschluessleKrsb1([original], schluessel));
  const zweites = await datei(verschluessleKrsb1([original], schluessel));
  const zeilenende = chiffrat.indexOf(10) + 1;
  const kopf1 = JSON.parse(chiffrat.subarray(0, zeilenende));
  const kopf2 = JSON.parse(zweites.subarray(0, zweites.indexOf(10) + 1));
  expect(kopf1.umschlag).not.toBe(kopf2.umschlag);
  expect(kopf1.noncePraefix).not.toBe(kopf2.noncePraefix);
  const falsch = generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey;
  const kaputt = Buffer.from(chiffrat);
  kaputt[kaputt.length - 1] ^= 1;
  const ersterBlock = zeilenende + segment + 16;
  const zweiterBlock = ersterBlock + segment + 16;
  const vertauscht = [chiffrat.subarray(0, zeilenende), chiffrat.subarray(ersterBlock, zweiterBlock),
    chiffrat.subarray(zeilenende, ersterBlock), chiffrat.subarray(zweiterBlock)];
  await mitZiel(async (ziel, ordner) => {
    await entschluessleKrsb1([chiffrat], ziel, privat);
    expect((await readFile(ziel)).equals(original)).toBe(true);
    await writeFile(ziel, 'bestehend');
    for (const [teile, key] of [[[chiffrat], falsch], [[kaputt], privat],
      [[chiffrat.subarray(0, zweiterBlock)], privat], [vertauscht, privat]]) {
      await expect(entschluessleKrsb1(teile, ziel, key)).rejects.toThrow('KRSB1_UNGUELTIG');
      expect(await readFile(ziel, 'utf8')).toBe('bestehend');
      expect(await readdir(ordner)).toEqual(['auszug']);
    }
  });
});
