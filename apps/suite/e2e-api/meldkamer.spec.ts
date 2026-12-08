import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';

// Meldkamer M1: een publieke melding komt live binnen, wordt aangenomen en
// afgesloten, en een dode verbinding ziet er NIET uit als een lege lijst.
const py = process.env.SAK_PYTHON ?? '.venv/bin/python';
const WACHTWOORD = 'een-lang-wachtwoord-voor-e2e';

function maakAccount(email: string): string {
  const uit = execFileSync(py, ['-c', `
import sys
from sak_api import auth
_, uri = auth.nieuw_account("Sam Centralist", sys.argv[1], sys.argv[2], {"sak": "Centralist"})
print(uri)`, email, WACHTWOORD], { cwd: '../../services/api', env: process.env }).toString().trim();
  return new URL(uit).searchParams.get('secret')!;
}

function totp(geheim: string, stap = Math.floor(Date.now() / 30000)): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of geheim.replace(/=+$/, '')) bits += abc.indexOf(c).toString(2).padStart(5, '0');
  const sleutel = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const teller = Buffer.alloc(8); teller.writeBigUInt64BE(BigInt(stap));
  const h = createHmac('sha1', sleutel).update(teller).digest();
  const o = h[h.length - 1] & 15;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

async function inloggen(page: Page) {
  const email = `e2e-${randomUUID().slice(0, 8)}@voorbeeld.nl`;
  const geheim = maakAccount(email);
  await page.goto('/sak/meldkamer');
  await expect(page).toHaveURL(/\/inloggen/);
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD);
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await page.getByPlaceholder('000000').fill(totp(geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
}

test('M1 · publieke melding live binnen, aannemen, afsluiten; dode stroom is geen leegte', async ({ page, request }) => {
  await inloggen(page);
  await expect(page.getByRole('link', { name: 'SAK Meldkamer' })).toBeVisible();
  await page.waitForTimeout(500);   // de stroom is open ("hallo") voor de melding verstuurd wordt

  const kenmerk = 'e2e ' + randomUUID().slice(0, 6);
  const r = await request.post('/api/publiek/voorbeeld/demo/melding', { data: {
    id: randomUUID(), sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Bar voor', wanneer: 'nu',
    tekst: kenmerk, contact: { anon: true },
  } });
  expect(r.ok(), await r.text()).toBe(true);

  // Binnen 2 s in de lijst, zonder verversen, gemarkeerd als publiek.
  const rij = page.getByRole('button', { name: new RegExp(kenmerk) }).first();
  await expect(rij).toBeVisible({ timeout: 2000 });
  await rij.click();
  await expect(page.getByText('Anonieme melding: melder is niet te bereiken')).toBeVisible();

  await page.getByRole('button', { name: 'In behandeling nemen' }).click();
  await expect(page.getByText('In behandeling').first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Afhandeling' }).fill('Ter plaatse gesproken, rustig.');
  await page.getByRole('button', { name: /Afsluiten: opgelost/ }).click();
  await expect(page.getByText('Ter plaatse gesproken, rustig.').first()).toBeVisible();
  if (process.env.SCHERMAFDRUK) await page.screenshot({ path: process.env.SCHERMAFDRUK });

  // Stroom dood: de banner, niet een lege lijst.
  await page.route('**/api/sak/stroom', route => route.abort());
  await page.route('**/api/sak/meldingen**', route => route.abort());
  await page.reload();
  await expect(page.getByText(/Verbinding kwijt/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Dit is geen lege lijst/)).toBeVisible();

  const breed = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(breed).toBeLessThanOrEqual(1440);
});
