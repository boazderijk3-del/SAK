import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, eigenAfzender } from './helpers';

// Evenementendashboard: telling doorgeven, registreren met categorie, en een
// publieke melding die live bij "Laatste meldingen" en "via de website" verschijnt.
test('dashboard · telling, registreren, live melding', async ({ page, request }) => {
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = (await (await page.request.get('/api/sak/projecten')).json()).opdrachtgevers
    .flatMap((o: { projecten: { id: string; naam: string }[] }) => o.projecten).find((p: { naam: string }) => p.naam === 'Sine Regno').id;
  const voor = await (await page.request.get(`/api/sak/dashboard/${pid}`)).json();
  const aantal = (d: typeof voor, k: string) => d.statistiek.perCategorie.find((c: { sleutel: string }) => c.sleutel === k).aantal;

  await page.goto(`/sak/dashboard?project=${pid}`);
  await expect(page.getByRole('heading', { name: 'Sine Regno' })).toBeVisible();
  await expect(page.getByText('Breestraat 50, Leiden')).toBeVisible();
  for (const c of ['EHBO', 'Lichaamssappen / te dronken', 'Roken', 'Vechten', 'Baldadigheid / slopen', 'Ongewenst gedrag', 'Meldingen via de website'])
    await expect(page.getByLabel('Statistiek').getByText(c, { exact: true })).toBeVisible();
  await page.waitForTimeout(400);   // stroom open

  // Telling: totaal in en uit, binnen = in - uit, met wie en wanneer
  // Hier invoeren is de algemene teller; binnen = alle tellers samen (ook die van de deurtelefoons).
  type Teller = { ingang: string; in: number; uit: number; binnen: number };
  const alg: Teller | undefined = voor.telling?.ingangen?.find((x: Teller) => x.ingang === '');
  const tIn = (alg?.in ?? 0) + 250, tUit = (alg?.uit ?? 0) + 30;
  await page.getByLabel('Totaal in').fill(String(tIn));
  await page.getByLabel('Totaal uit').fill(String(tUit));
  await page.getByRole('button', { name: 'Telling doorgeven' }).click();
  await expect(page.getByTestId('binnen')).toHaveText(String((voor.telling?.binnen ?? 0) - (alg?.binnen ?? 0) + tIn - tUit));
  const anderen = (voor.telling?.ingangen ?? []).filter((x: Teller) => x.ingang !== '').length;
  if (anderen) await expect(page.locator('[data-ingang="Algemeen"]')).toContainText('Sam Centralist');
  else await expect(page.getByText(/Doorgegeven om \d\d:\d\d door Sam Centralist/)).toBeVisible();
  // Lager dan de vorige stand: geweigerd, met de vorige stand erbij
  await page.getByLabel('Totaal in').fill('1');
  await page.getByLabel('Totaal uit').fill('0');
  await page.getByRole('button', { name: 'Telling doorgeven' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Lager dan de vorige telling' })).toBeVisible();

  // Registreren: roken binnen, al afgehandeld
  await page.getByRole('button', { name: '+ Melding' }).click();
  const form = page.getByRole('group', { name: 'Nieuwe melding' });
  await form.getByRole('button', { name: /Roken/ }).click();
  await form.getByLabel('Plek').selectOption('Toneelzaal');
  await form.getByRole('button', { name: /Alleen registreren/ }).click();
  await expect(page.getByText('Geregistreerd als afgehandeld.')).toBeVisible();
  await expect(page.getByLabel('Laatste meldingen').getByText('[Roken]').first()).toBeVisible();

  // Publieke melding: live, zonder verversen
  const kenmerk = 'e2e ' + randomUUID().slice(0, 6);
  const r = await request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: randomUUID(), sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Foyer', tekst: kenmerk, contact: { anon: true } } });
  expect(r.ok(), await r.text()).toBe(true);
  await expect(page.getByLabel('Laatste meldingen').getByText(new RegExp(kenmerk))).toBeVisible({ timeout: 4000 });

  const na = await (await page.request.get(`/api/sak/dashboard/${pid}`)).json();
  expect(aantal(na, 'roken')).toBe(aantal(voor, 'roken') + 1);
  expect(aantal(na, 'website')).toBe(aantal(voor, 'website') + 1);
  const breed = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(breed).toBeLessThanOrEqual(1440);
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/dashboard.png', fullPage: true });
});
