import { test, expect } from '@playwright/test';
import { maakAccount, python, totp, WACHTWOORD } from './helpers';

// Boaz 25-12-2026: "een vinkje waarmee je je accountnaam kan onthouden en misschien
// je wachtwoord, dan hoef je alleen nog de Google Authenticator erbij te pakken".
// Het wachtwoord bewaart SAK niet: het apparaat krijgt een eigen token (auth.py).

test('onthoud mij · tegen de echte API: daarna alleen de code, koekje HttpOnly, en vergeten op Account', async ({ page, context }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const a = maakAccount('Boaz de Rijk', 'beheerder');

  await page.goto('/inloggen');
  // Op de echte server geen voorbeeldadres in het veld.
  await expect(page.getByLabel('E-mailadres')).toHaveValue('');
  await page.getByLabel('E-mailadres').fill(a.email);
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD);
  await page.getByRole('checkbox', { name: /Onthoud mij op dit apparaat/ }).check();
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await page.getByPlaceholder('000000').fill(totp(a.geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.locator('.initialen')).toBeVisible();

  // Het koekje: niet leesbaar voor JavaScript, alleen naar /api/auth, en geen wachtwoord erin.
  const koekje = (await context.cookies()).find(c => c.name === 'sak_vertrouwd');
  expect(koekje?.httpOnly).toBe(true);
  expect(koekje?.path).toBe('/api/auth');
  expect(koekje?.sameSite).toBe('Strict');
  expect(koekje?.value).not.toContain(WACHTWOORD);
  expect(await page.evaluate(() => document.cookie)).not.toContain('sak_vertrouwd');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(WACHTWOORD);

  // Uitloggen en terug: alleen de code.
  await page.getByRole('button', { name: /Boaz de Rijk/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/inloggen\/code$/);
  await expect(page.getByText('Welkom terug, Boaz de Rijk.', { exact: false })).toBeVisible();
  await expect(page.getByText(a.email)).toBeVisible();
  await page.getByPlaceholder('000000').fill('000000');
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.getByRole('alert')).toContainText('Deze code klopt niet');
  await page.getByPlaceholder('000000').fill(totp(a.geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.locator('.initialen')).toBeVisible();
  // In het logboek: een gelukte login op een onthouden apparaat.
  expect(python(`import sys
from sak_api.db import pool
with pool().connection() as c:
    print(c.execute("select count(*) as n from audit.log where gebruiker_id = %s and actie = 'inloggen.gelukt'"
                    " and details->>'vertrouwd' = 'true'", (sys.argv[1],)).fetchone()["n"])`, a.id)).toBe('1');

  // Account: het apparaat staat erbij, en vergeten werkt meteen.
  await page.goto('/account');
  const lijst = page.getByRole('region', { name: 'Onthouden apparaten' });
  await expect(lijst.getByText(/dit apparaat .* nog (29|30) dagen/)).toBeVisible();
  await lijst.getByRole('button', { name: 'Vergeten' }).click();
  await expect(lijst.getByText('Geen apparaat onthouden.', { exact: false })).toBeVisible();
  expect((await context.cookies()).find(c => c.name === 'sak_vertrouwd')).toBeUndefined();

  await page.getByRole('button', { name: /Boaz de Rijk/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/inloggen$/);
  await expect(page.getByLabel('Wachtwoord')).toBeVisible();
  expect(fouten).toEqual([]);
});

test('onthoud mij · na een wachtwoordwijziging vraagt het apparaat weer het wachtwoord', async ({ page }) => {
  const a = maakAccount('Sam Centralist', 'centralist');
  await page.goto('/inloggen');
  await page.getByLabel('E-mailadres').fill(a.email);
  await page.getByLabel('Wachtwoord').fill(WACHTWOORD);
  await page.getByRole('checkbox', { name: /Onthoud mij/ }).check();
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await page.getByPlaceholder('000000').fill(totp(a.geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.locator('.initialen')).toBeVisible();
  await page.getByRole('button', { name: /Sam Centralist/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/inloggen\/code$/);

  // Het wachtwoord wordt ergens anders gewijzigd terwijl dit scherm openstaat.
  python(`import sys
from sak_api.db import pool
with pool().connection() as c:
    c.execute("update auth.gebruiker set wachtwoord_gewijzigd = now() + interval '1 second' where id = %s", (sys.argv[1],))`, a.id);
  await page.getByPlaceholder('000000').fill(totp(a.geheim));
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page).toHaveURL(/\/inloggen$/);
  await expect(page.getByRole('status')).toHaveText('Dit apparaat wordt niet meer onthouden. Log in met je wachtwoord.');
  await expect(page.getByLabel('E-mailadres')).toHaveValue(a.email);
  await expect(page.getByLabel('Wachtwoord')).toBeVisible();
});
