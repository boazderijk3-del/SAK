import { test, expect, type Page } from '@playwright/test';
import { inloggen, maakAccount, python, totp } from './helpers';

// Ruimtes en de superadmin (Boaz, 17-12-2026): "ik moet een super admin account
// hebben om ook andere ruimtes voor andere beheerders in te richten. en ik moet
// er in noodgevallen bij kunnen". De superadmin maakt een ruimte met haar eerste
// beheerder, stapt er met noodtoegang in, en die beheerder ziet dat.

const MAP = process.env.SCHERMEN_MAP;   // schermafdrukken voor Boaz, alleen als gevraagd

async function foto(page: Page, naam: string) {
  if (MAP) await page.screenshot({ path: `${MAP}/${naam}.png`, fullPage: true });
}

test('ruimtes · superadmin maakt een ruimte, stapt erin met noodtoegang, de beheerder ziet het', async ({ page, browser }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const sa = maakAccount('Boaz de Rijk', 'beheerder');
  python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    c.execute("update auth.gebruiker set superadmin = false where superadmin")
    c.execute("update auth.gebruiker set superadmin = true where id = %s", (sys.argv[1],))`, sa.id);

  await inloggen(page, sa, '/sak/beheer');
  await page.getByRole('link', { name: 'Ruimtes' }).click();
  await expect(page).toHaveURL(/\/sak\/ruimtes/);
  await expect(page.locator('[data-ruimte="Hoofdruimte"]')).toContainText('Hier zit je nu');

  // Een nieuwe ruimte met haar eerste beheerder.
  const naam = `Wachters ${Math.random().toString(36).slice(2, 7)}`;
  const email = `e2e-${Math.random().toString(36).slice(2, 10)}@voorbeeld.nl`;
  const form = page.getByRole('form', { name: 'Nieuwe ruimte' });
  await form.getByLabel('Naam van het bedrijf').fill(naam);
  await form.getByLabel('Naam van de beheerder').fill('Bea Wachter');
  await form.getByLabel('E-mailadres van de beheerder').fill(email);
  await form.getByLabel('Code uit je authenticator-app').fill(totp(sa.geheim));
  const [antwoord] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/sak/ruimtes') && r.request().method() === 'POST'),
    form.getByRole('button', { name: 'Maak ruimte' }).click(),
  ]);
  const nieuw = (await antwoord.json()).beheerder as { wachtwoord: string; otpauth: string };
  await expect(page.locator('[data-eenmalig]')).toContainText('Geef dit door aan Bea Wachter');
  await expect(page.locator('[data-wachtwoord]')).toHaveText(nieuw.wachtwoord);
  const kaart = page.locator(`[data-ruimte="${naam}"]`);
  await expect(kaart).toContainText('Nog geen opdrachtgevers');
  await expect(kaart).toContainText(email);
  await foto(page, 'ruimtes-nieuw');
  await page.getByRole('button', { name: 'Doorgegeven, sluit' }).click();

  // Noodtoegang: reden en code.
  await kaart.getByRole('button', { name: 'Noodtoegang' }).click();
  await kaart.getByLabel('Reden').fill('Bea kan niet inloggen, evenement begint zo');
  await kaart.getByLabel('Code uit je authenticator-app').fill(totp(sa.geheim));
  await kaart.getByRole('button', { name: 'Stap erin' }).click();
  await expect(page.locator('[data-noodtoegang]')).toContainText(`Je zit in ${naam}`);
  await expect(kaart).toContainText('Hier zit je nu');
  await foto(page, 'ruimtes-noodtoegang');

  // Op elk ander scherm: de balk. Beheer toont de (nog lege) ruimte B, niet Minerva.
  await page.goto('/sak/beheer');
  await expect(page.locator('[data-noodtoegang-balk]')).toContainText(`je werkt in ${naam}`);
  await expect(page.getByText('Er is nog geen actief evenement.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Systeem' })).toBeVisible();   // de superadmin houdt Systeem
  await foto(page, 'beheer-noodtoegang');

  // De beheerder van B logt in en ziet wie er binnen is.
  const b = await browser.newPage();
  b.on('pageerror', e => fouten.push(e.message));
  const geheim = new URL(nieuw.otpauth).searchParams.get('secret')!;
  await b.goto('/inloggen');
  await b.getByLabel('E-mailadres').fill(email);
  await b.getByLabel('Wachtwoord').fill(nieuw.wachtwoord);
  await b.getByRole('button', { name: 'Inloggen' }).click();
  await b.getByPlaceholder('000000').fill(totp(geheim));
  await b.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(b).not.toHaveURL(/\/inloggen/);
  await b.goto('/sak/beheer');
  await expect(b.getByRole('link', { name: 'Ruimte', exact: true })).toBeVisible();
  await expect(b.getByRole('link', { name: 'Systeem' })).toHaveCount(0);
  await expect(b.getByRole('link', { name: 'Website' })).toHaveCount(0);
  await b.getByRole('link', { name: 'Ruimte', exact: true }).click();
  await expect(b.getByRole('heading', { name: `Jouw ruimte: ${naam}` })).toBeVisible();
  await expect(b.locator('[data-toegang]').first()).toContainText('Nu binnen');
  await expect(b.locator('[data-toegang]').first()).toContainText('Bea kan niet inloggen, evenement begint zo');
  await foto(b, 'ruimte-beheerder');

  // Stoppen: terug in de eigen ruimte, de balk weg.
  await page.goto('/sak/ruimtes');
  await page.locator('[data-noodtoegang]').getByRole('button', { name: 'Stoppen' }).click();
  await expect(page.locator('[data-noodtoegang]')).toHaveCount(0);
  await expect(page.locator('[data-ruimte="Hoofdruimte"]')).toContainText('Hier zit je nu');
  await page.goto('/sak/beheer');
  await expect(page.locator('[data-noodtoegang-balk]')).toHaveCount(0);
  await b.reload();
  await expect(b.locator('[data-toegang]').first()).not.toContainText('Nu binnen');

  expect(fouten).toEqual([]);
  // Opruimen: geen superadmin achterlaten voor andere specs.
  python(`from sak_api.db import pool\nwith pool().connection() as c: c.execute("update auth.gebruiker set superadmin = false where superadmin")`);
});
