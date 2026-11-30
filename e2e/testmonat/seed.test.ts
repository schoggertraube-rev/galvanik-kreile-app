import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { seedTestmonat, testmonatReplay } from './seed';

it('prüft alle unveränderten Eingabedateien gegen die Prüfsummenliste', async () => {
  const ordner = new URL('./fixtures/', import.meta.url);
  const checksums = (await readFile(new URL('SHA256SUMS', ordner), 'utf8')).trimEnd().split('\n');
  const dateien = checksums.map(zeile => zeile.slice(66));
  expect(dateien.toSorted()).toEqual((await readdir(ordner))
    .filter(name => name !== 'SHA256SUMS' && name !== '.gitattributes').toSorted());
  for (const [index, datei] of dateien.entries()) {
    const bytes = await readFile(new URL(datei, ordner));
    expect(`${createHash('sha256').update(bytes).digest('hex')}  ${datei}`).toBe(checksums[index]);
  }
});

it('legt die zwei TEST-Mandanten auch bei Wiederholung nur einmal an', async () => {
  const sql = testmonatReplay();
  const ruecksetzen = new Error('TEST-Anlage zurückrollen');
  try {
    await expect(sql.begin(async tx => {
      const stand = await seedTestmonat(tx);
      const lesen = () => tx`
        SELECT
          (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.customers k
            WHERE k.tenant_id IN (${stand.mandantA}, ${stand.mandantB})) AS partner,
          (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.app_users a
            WHERE a.tenant_id IN (${stand.mandantA}, ${stand.mandantB})) AS personen,
          (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.user_id, r.bereich) FROM public.app_user_rights r
            WHERE r.tenant_id IN (${stand.mandantA}, ${stand.mandantB})) AS rechte
      `;
      const [vorher] = await lesen();
      expect(vorher.partner).toHaveLength(5);
      expect(vorher.personen).toHaveLength(3);
      expect(vorher.partner.every((row: { tenant_id: string }) => row.tenant_id === stand.mandantA)).toBe(true);
      expect(vorher.personen).toContainEqual(expect.objectContaining({
        id: stand.bueroB, tenant_id: stand.mandantB,
      }));
      expect(vorher.rechte.filter((row: { user_id: string }) => row.user_id === stand.werkstatt)
        .map((row: { bereich: string }) => row.bereich)).toEqual(['auftraege', 'eingang']);
      expect(stand.quellen).toBe('Baustein fehlt: I07a-1');
      expect(await seedTestmonat(tx)).toEqual(stand);
      expect(await lesen()).toEqual([vorher]);
      throw ruecksetzen;
    })).rejects.toBe(ruecksetzen);
  } finally {
    await sql.end();
  }
});
