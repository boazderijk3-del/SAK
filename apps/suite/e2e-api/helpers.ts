import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';

export const py = process.env.SAK_PYTHON ?? '.venv/bin/python';
export const WACHTWOORD = 'een-lang-wachtwoord-voor-e2e';

/** Python in services/api, met de argumenten als sys.argv[1:]. */
export function python(code: string, ...args: string[]): string {
  // Pool netjes sluiten, anders wacht Python bij afsluiten 5 s per thread.
  const metSluiten = `try:\n${code.split('\n').map(l => '    ' + l).join('\n')}\nfinally:\n    from sak_api import db as _db; _db.sluit()`;
  return execFileSync(py, ['-c', metSluiten, ...args], { cwd: '../../services/api', env: process.env }).toString().trim();
}

export function maakAccount(naam: string, rol: string): { email: string; geheim: string; id: string } {
  const email = `e2e-${randomUUID().slice(0, 8)}@voorbeeld.nl`;
  const [id, uri] = python(`
import sys
from sak_api import auth
gid, uri = auth.nieuw_account(sys.argv[1], sys.argv[2], sys.argv[3], {"sak": sys.argv[4]})
print(gid); print(uri)`, naam, email, WACHTWOORD, rol).split('\n');
  return { email, geheim: new URL(uri).searchParams.get('secret')!, id };
}

export function totp(geheim: string, stap = Math.floor(Date.now() / 30000)): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of geheim.replace(/=+$/, '')) bits += abc.indexOf(c).toString(2).padStart(5, '0');
  const sleutel = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const teller = Buffer.alloc(8); teller.writeBigUInt64BE(BigInt(stap));
  const h = createHmac('sha1', sleutel).update(teller).digest();
  const o = h[h.length - 1] & 15;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

export async function inloggen(page: Page, a: { email: string; geheim: string }, naar: string) {
  // "/" zonder sessie is de voorpagina, geen doorsturing naar Inloggen (PR 38).
  // Na het inloggen komt iemand vanzelf op "/" terecht.
  await page.goto(naar === '/' ? '/inloggen' : naar);
  await expect(page).toHaveURL(/\/inloggen/);
  await page.getByLabel('E-mailadres').fill(a.email);
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await page.getByPlaceholder('000000').fill(totp(a.geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
}

/** Het id van Sine Regno. Kies het altijd zelf: de API-tests laten andere
 *  opdrachtgevers in dezelfde database achter, en "de eerste" is dan niet Minerva. */
export async function sineRegno(page: Page): Promise<string> {
  const d = await (await page.request.get('/api/sak/projecten')).json();
  return d.opdrachtgevers.flatMap((o: { projecten: { id: string; naam: string }[] }) => o.projecten)
    .find((p: { naam: string }) => p.naam === 'Sine Regno').id;
}

/** Elke test een eigen afzender, zodat de meldlimiet van de meldpagina
 *  (een handvol per adres per paar minuten) niet over tests heen telt. */
export function eigenAfzender(): Record<string, string> {
  return { 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
}

/** Beheer is ingedeeld in tabbladen (15-12-2026): kies er een, zoals een mens het doet. */
export async function beheerTab(page: Page, naam: string) {
  await page.getByRole('tab', { name: naam }).click();
  await expect(page.getByRole('tab', { name: naam })).toHaveAttribute('aria-selected', 'true');
}

/** Een melding heeft tabbladen (stap 2 herindeling, 25-12-2026): Sturen, Gesprek, Beeld, Porto, Verloop. */
export async function meldingTab(page: Page, naam: 'Sturen' | 'Gesprek' | 'Beeld' | 'Porto' | 'Verloop') {
  const tab = page.getByRole('tablist', { name: 'Bij deze melding' }).getByRole('tab', { name: new RegExp(`^${naam}`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** Het menu in de kop van de meldkamer (stap 3 herindeling, 26-12-2026): eerst de groep open. */
export async function mkMenu(page: Page, groep: 'Live' | 'Afhandelen' | 'Dienst' | 'Instellen') {
  const knop = page.locator(`[data-menu="${groep}"]`);
  if (await knop.getAttribute('aria-expanded') !== 'true') await knop.click();
  return page.getByRole('navigation', { name: 'Meldkamer', exact: true }).getByRole('region', { name: groep });
}

/** De vaste kolom Communicatie: Team (berichten) of Melders (gesprekken). */
export async function communicatie(page: Page, naam: 'Team' | 'Melders') {
  const tab = page.getByRole('tablist', { name: 'Communicatie' }).getByRole('tab', { name: new RegExp(`^${naam}`) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}
