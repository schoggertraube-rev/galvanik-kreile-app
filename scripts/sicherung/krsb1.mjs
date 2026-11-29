import {
  constants, createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey,
  KeyObject, privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';
import { mkdtemp, open, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const segment = 4 * 1024 * 1024;
const tagLaenge = 16;
const kopfGrenze = 2048;
const oaep = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

function ungueltig(cause) {
  throw new Error('KRSB1_UNGUELTIG', { cause });
}

function rsa3072(wert, privat) {
  const key = wert instanceof KeyObject ? wert : privat ? createPrivateKey(wert) : createPublicKey(wert);
  if (key.type !== (privat ? 'private' : 'public') || key.asymmetricKeyType !== 'rsa'
    || key.asymmetricKeyDetails?.modulusLength !== 3072) ungueltig();
  return key;
}

async function* segmente(eingabe, groesse) {
  let block = Buffer.allocUnsafe(groesse);
  let belegt = 0;
  for await (const stueck of eingabe) {
    if (!(stueck instanceof Uint8Array)) ungueltig();
    const bytes = Buffer.from(stueck.buffer, stueck.byteOffset, stueck.byteLength);
    for (let start = 0; start < bytes.length;) {
      if (belegt === groesse) {
        yield { bytes: block, letztes: false };
        block = Buffer.allocUnsafe(groesse);
        belegt = 0;
      }
      const anzahl = Math.min(groesse - belegt, bytes.length - start);
      bytes.copy(block, belegt, start, start + anzahl);
      belegt += anzahl;
      start += anzahl;
    }
  }
  yield { bytes: block.subarray(0, belegt), letztes: true };
}

function gcmParameter(kopfHash, praefix, index, letztes) {
  if (index > 0xffffffff) ungueltig();
  const zaehler = Buffer.alloc(4);
  zaehler.writeUInt32BE(index);
  return {
    nonce: Buffer.concat([praefix, zaehler]),
    aad: Buffer.concat([kopfHash, zaehler, Buffer.from([letztes ? 1 : 0])]),
  };
}

// Gemeinsamer Formatkern für die Produktfunktion und die festen TEST-Vektoren.
export async function* verschluessleKrsb1Segmente(eingabe, kopf, datenschluessel, noncePraefix) {
  const kopfHash = createHash('sha256').update(kopf).digest();
  let index = 0;
  for await (const { bytes, letztes } of segmente(eingabe, segment)) {
    const { nonce, aad } = gcmParameter(kopfHash, noncePraefix, index++, letztes);
    const cipher = createCipheriv('aes-256-gcm', datenschluessel, nonce);
    cipher.setAAD(aad);
    yield Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
  }
}

export async function* verschluessleKrsb1(eingabe, { schluesselId, oeffentlicherSchluessel }) {
  if (typeof schluesselId !== 'string' || !schluesselId.trim()) ungueltig();
  const key = rsa3072(oeffentlicherSchluessel, false);
  const datenschluessel = randomBytes(32);
  try {
    const noncePraefix = randomBytes(8);
    const kopf = Buffer.from(JSON.stringify({
      f: 'KRSB1', schluesselId, umschlag: publicEncrypt({ key, ...oaep }, datenschluessel).toString('base64'),
      noncePraefix: noncePraefix.toString('base64'), segment,
    }) + '\n');
    if (kopf.length > kopfGrenze) ungueltig();
    yield kopf;
    yield* verschluessleKrsb1Segmente(eingabe, kopf, datenschluessel, noncePraefix);
  } finally {
    datenschluessel.fill(0);
  }
}

function leseKopf(kopf, key) {
  const wert = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(kopf.subarray(0, -1)));
  if (!wert || wert.f !== 'KRSB1' || wert.segment !== segment || Object.keys(wert).length !== 5
    || typeof wert.schluesselId !== 'string' || !wert.schluesselId.trim()
    || typeof wert.noncePraefix !== 'string' || typeof wert.umschlag !== 'string') ungueltig();
  const noncePraefix = Buffer.from(wert.noncePraefix, 'base64');
  const umschlag = Buffer.from(wert.umschlag, 'base64');
  if (noncePraefix.length !== 8 || noncePraefix.toString('base64') !== wert.noncePraefix
    || umschlag.length !== 384 || umschlag.toString('base64') !== wert.umschlag) ungueltig();
  const datenschluessel = privateDecrypt({ key, ...oaep }, umschlag);
  if (datenschluessel.length !== 32) { datenschluessel.fill(0); ungueltig(); }
  return { noncePraefix, datenschluessel, hash: createHash('sha256').update(kopf).digest() };
}

async function* entschluesselteSegmente(eingabe, privaterSchluessel) {
  let kopf;
  const kopfBytes = Buffer.alloc(kopfGrenze);
  let belegt = 0;
  async function* chiffrat() {
    for await (const stueck of eingabe) {
      if (!(stueck instanceof Uint8Array)) ungueltig();
      if (kopf) { yield stueck; continue; }
      const platz = kopfGrenze - belegt;
      const zeilenende = stueck.subarray(0, platz).indexOf(10);
      if (zeilenende < 0 && stueck.length >= platz) ungueltig();
      const anzahl = zeilenende < 0 ? stueck.length : zeilenende + 1;
      kopfBytes.set(stueck.subarray(0, anzahl), belegt);
      belegt += anzahl;
      if (zeilenende >= 0) {
        kopf = leseKopf(kopfBytes.subarray(0, belegt), rsa3072(privaterSchluessel, true));
        yield stueck.subarray(anzahl);
      }
    }
    if (!kopf) ungueltig();
  }
  try {
    let index = 0;
    for await (const { bytes, letztes } of segmente(chiffrat(), segment + tagLaenge)) {
      if (bytes.length < tagLaenge || (bytes.length === tagLaenge && index !== 0)) ungueltig();
      const { nonce, aad } = gcmParameter(kopf.hash, kopf.noncePraefix, index++, letztes);
      const decipher = createDecipheriv('aes-256-gcm', kopf.datenschluessel, nonce, { authTagLength: tagLaenge });
      decipher.setAAD(aad);
      decipher.setAuthTag(bytes.subarray(-tagLaenge));
      const klartext = decipher.update(bytes.subarray(0, -tagLaenge));
      decipher.final();
      yield klartext;
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'KRSB1_UNGUELTIG') throw error;
    ungueltig(error);
  } finally {
    kopf?.datenschluessel.fill(0);
  }
}

/** Gibt die Zieldatei erst nach dem authentifizierten letzten Segment frei. */
export async function entschluessleKrsb1(eingabe, ziel, privaterSchluessel) {
  const ordner = await mkdtemp(join(dirname(ziel), '.krsb1-'));
  const vorlaeufig = join(ordner, 'klartext');
  try {
    const datei = await open(vorlaeufig, 'wx', 0o600);
    try {
      for await (const klartext of entschluesselteSegmente(eingabe, privaterSchluessel)) await datei.writeFile(klartext);
    } finally {
      await datei.close();
    }
    await rename(vorlaeufig, ziel);
  } finally {
    try { await unlink(vorlaeufig); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
    await rmdir(ordner);
  }
}
