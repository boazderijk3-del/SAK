import { test, expect } from '@playwright/test';
import { inloggen, maakAccount, python, totp } from './helpers';

// Systeem (13-12-2026): sleutels van externe diensten invullen. Een geheim gaat
// erin en komt er nooit meer uit; wijzigen vraagt de code uit de authenticator-app.

const TOKEN = '0123456789abcdef0123456789abe2e9';

test.afterEach(() => { python(`from sak_api.db import pool\nwith pool().connection() as c: c.execute("delete from sak.sleutel")`); });

test('systeem · Twilio-sleutel invullen, alleen de laatste tekens terug, wissen', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/beheer');
  await page.getByRole('link', { name: 'Systeem' }).click();
  await expect(page).toHaveURL(/\/sak\/systeem/);

  const rij = page.locator('[data-veld="TWILIO_AUTH_TOKEN"]');
  await expect(rij.locator('[data-bron]')).toHaveText('Leeg');
  await expect(page.locator('[data-dienst="twilio"]')).toContainText('Nog nodig: Account SID, Auth token, WhatsApp-nummer');
  // Op slot: invullen kan nog niet.
  await expect(rij.getByRole('button', { name: 'Vul in: Auth token' })).toBeDisabled();
  await page.getByLabel('Code uit je authenticator-app').fill('000000');
  await page.getByRole('button', { name: 'Ontgrendel' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Deze code klopt niet' })).toBeVisible();
  // Letters in het veld vallen weg zonder cijfers te verliezen (CLAUDE.md, 2FA-veld).
  const code = totp(b.geheim);
  await page.getByLabel('Code uit je authenticator-app').fill(code.split('').join('x'));
  await expect(page.getByLabel('Code uit je authenticator-app')).toHaveValue(code);
  await page.getByRole('button', { name: 'Ontgrendel' }).click();
  await expect(page.locator('[data-ontgrendeld]')).toContainText('Wijzigen staat open');

  await rij.getByRole('button', { name: 'Vul in: Auth token' }).click();
  const veld = rij.getByLabel('Auth token', { exact: true });
  await expect(veld).toHaveAttribute('type', 'password');
  await veld.fill(TOKEN);
  await rij.getByRole('button', { name: 'Opslaan' }).click();
  await expect(rij.locator('[data-bron]')).toContainText('Hier ingevuld');
  await expect(rij.locator('[data-toon]')).toHaveText('••••e2e9');
  await expect(rij).toContainText('Boaz Beheer');
  expect(await page.content()).not.toContain(TOKEN);
  await expect(page.locator('[data-dienst="twilio"]')).toContainText('Nog nodig: Account SID, WhatsApp-nummer');
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('vulde in TWILIO_AUTH_TOKEN');
  await page.screenshot({ path: 'test-results/systeem.png', fullPage: true });

  // Telefoonbreedte: niets steekt horizontaal uit.
  await page.setViewportSize({ width: 402, height: 874 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  await page.screenshot({ path: 'test-results/systeem-telefoon.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  await rij.getByRole('button', { name: 'Wis: Auth token' }).click();
  await expect(rij.locator('[data-bron]')).toHaveText('Leeg');
  await expect(rij).toContainText('Gewist');
  expect(fouten).toEqual([]);
});

test('systeem · alleen de beheerder', async ({ page }) => {
  const c = maakAccount('Sam Centralist', 'centralist');
  await inloggen(page, c, '/sak/beheer');
  await expect(page.getByRole('link', { name: 'Opdrachten' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Systeem' })).toHaveCount(0);
  await page.goto('/sak/systeem');
  await expect(page.getByRole('alert')).toContainText('Alleen de beheerder');
});
