import { test, expect } from '@playwright/test';
import { inloggen, maakAccount } from './helpers';

// Beheer → Website (09-12-2026): veilige havens invoeren en contactberichten
// lezen. Een haven met openingstijden die nu lopen staat meteen op de
// openbare kaart; uitvinken haalt hem eraf.

test('website · haven toevoegen staat open op de kaart, contactbericht lezen', async ({ page, request }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const naam = `Haven ${Date.now()}`;
  const email = `contact-${Date.now()}@voorbeeld.nl`;
  expect((await request.post('/api/contact', {
    data: { naam: 'Jan de Wit', organisatie: 'Café De Burcht', rol: 'Ondernemer', email, telefoon: '', bericht: 'Wij willen veilige haven worden.' },
    headers: { 'x-forwarded-for': `10.77.${Date.now() % 250}.1` },
  })).ok()).toBeTruthy();

  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/website');
  await expect(page).toHaveURL(/\/sak\/website/);

  const form = page.getByRole('form', { name: 'Haven toevoegen' });
  await form.getByLabel('Naam').fill(naam);
  await form.getByLabel('Adres').fill('Burgsteeg 14, Leiden');
  await form.getByLabel('Coördinaten').fill('52.1580, 4.4935');
  for (const d of ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo']) {
    await form.getByLabel(`${d} open`).fill('00:00');
    await form.getByLabel(`${d} dicht`).fill('00:00');
  }
  await form.getByRole('button', { name: 'Toevoegen' }).click();
  const rij = page.locator(`[data-haven="${naam}"]`);
  await expect(rij).toContainText('Nu op de kaart');
  await expect.poll(async () => (await (await request.get('/api/kaart/havens')).json()).havens.map((h: { naam: string }) => h.naam))
    .toContain(naam);

  const bericht = page.locator(`[data-bericht="${email}"]`);
  await expect(bericht).toContainText('Wij willen veilige haven worden.');
  await bericht.getByRole('button', { name: 'Gelezen' }).click();
  await expect(bericht).toContainText('Gelezen door Boaz Beheer');
  await page.screenshot({ path: 'test-results/website-beheer.png', fullPage: true });

  await rij.getByRole('button', { name: 'Wijzig' }).click();
  await page.getByLabel(/^Aangesloten/).uncheck();
  await page.getByRole('button', { name: 'Opslaan' }).click();
  await expect(rij).toContainText('Uitgezet');
  expect(fouten).toEqual([]);
});
