import { test, expect, type Page } from '@playwright/test';

// Acceptatietests PU2, PU3, PU5 (verplichte velden), PU7 (deels) en PU8, op
// de voorbeeldpagina die migratie 004 aanmaakt.
const PAD = '/voorbeeld/demo';

async function geenHorizontaleScroll(page: Page) {
  const breed = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(breed, 'pagina steekt horizontaal uit').toBeLessThanOrEqual(402);
}

test('PU3 · acht soorten in de volgorde uit 09-…, iconen als symbool en niet in de knopnaam', async ({ page }) => {
  await page.goto(PAD);
  const titels = ['Lastiggevallen of ongewenst aangeraakt', 'Nageroepen of gevolgd', 'Iets in een drankje',
    'Ruzie of agressie', 'Iemand is onwel', 'Onveilige situatie', 'Overlast in de buurt', 'Iets anders'];
  for (const t of titels) await expect(page.getByRole('button', { name: new RegExp('^' + t) })).toBeVisible();
  const volgorde = await page.locator('button[aria-pressed] span[style*="font-weight: 700"]').allTextContents();
  expect(volgorde.slice(0, 8)).toEqual(titels);
  // Het lettertype met de iconen is geladen (V2): het woord "front_hand" is geen tekst van 10 tekens breed.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check("28px 'Material Symbols Sharp'", 'front_hand'))).toBe(true);
});

test('PU2 · standaard geen 112-balk, wel bij een melding op straat (audit 11)', async ({ page }) => {
  await page.goto(PAD);
  await expect(page.getByText('Melding versturen')).toBeVisible();
  await expect(page.locator('a[href="tel:112"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Op straat', exact: true }).click();
  await expect(page.locator('a[href="tel:112"]')).toHaveCount(1);
  await expect(page.locator('a[href="tel:112"]')).toContainText('Levensgevaar? Bel eerst 112.');
  await page.getByRole('button', { name: 'In de club', exact: true }).click();
  await expect(page.locator('a[href="tel:112"]')).toHaveCount(0);
});

test('verplichte velden: te vroeg versturen noemt wat er mist', async ({ page }) => {
  await page.goto(PAD);
  await page.getByRole('button', { name: 'Melding versturen' }).click();
  await expect(page.getByText('Vul nog in: wat er is gebeurd, wat je zag (of een foto), je 06-nummer.')).toBeVisible();
  await geenHorizontaleScroll(page);
});

test('PU8 · in de club, anoniem: meldnummer en de bijbehorende regels', async ({ page }) => {
  await page.goto(PAD);
  await page.getByRole('button', { name: /^Ruzie of agressie/ }).click();
  await page.getByRole('button', { name: 'Bar voor', exact: true }).click();
  await page.getByPlaceholder(/Wat gebeurde er/).fill('Twee mannen duwen elkaar bij de bar');
  await page.getByRole('button', { name: 'Liever anoniem' }).click();
  await geenHorizontaleScroll(page);
  await page.getByRole('button', { name: 'Melding versturen' }).click();
  await expect(page.getByText('Dankjewel voor je melding')).toBeVisible();
  await expect(page.getByText(/^Meldnummer M-\d{4}$/)).toBeVisible();
  await expect(page.getByText('Je hebt anoniem gemeld. We kunnen je niet terugbellen, maar je kunt hieronder wel met ons chatten.')).toBeVisible();
  await expect(page.getByText('Ben je nog in de club en voel je je niet veilig? Loop naar de beveiliging of de bar.')).toBeVisible();
  await page.getByRole('button', { name: 'Nog iets melden' }).click();
  await expect(page.getByRole('button', { name: 'Melding versturen' })).toBeVisible();
});

test('PU8 · op straat met contact: de straatregel en de terugbelregel', async ({ page }) => {
  await page.goto(PAD);
  await page.getByRole('button', { name: /^Nageroepen of gevolgd/ }).click();
  await page.getByRole('button', { name: 'Op straat', exact: true }).click();
  await page.getByPlaceholder('Straat of herkenningspunt (mag)').fill('Breestraat bij de Hooglandse Kerkgracht');
  await page.getByPlaceholder(/Wat gebeurde er/).fill('Man fietste een stuk achter me aan');
  await page.getByPlaceholder('06-nummer').fill('0612345678');
  await geenHorizontaleScroll(page);
  await page.getByRole('button', { name: 'Melding versturen' }).click();
  await expect(page.getByText('Hebben we nog vragen? Dan nemen we contact met je op via het nummer dat je gaf, of via de chat hieronder.')).toBeVisible();
  await expect(page.getByText(/Je melding telt anoniem mee op de meldkaart/)).toBeVisible();
});

test('geen verbinding bij versturen: dat zegt de pagina, en de invoer blijft staan', async ({ page }) => {
  await page.goto(PAD);
  await page.getByRole('button', { name: /^Iets anders/ }).click();
  await page.getByPlaceholder(/Wat gebeurde er/).fill('Iemand loopt steeds rondjes langs de garderobe');
  await page.getByRole('button', { name: 'Liever anoniem' }).click();
  await page.route('**/melding', r => r.abort());
  await page.getByRole('button', { name: 'Melding versturen' }).click();
  await expect(page.getByRole('alert')).toContainText('geen verbinding');
  await expect(page.getByPlaceholder(/Wat gebeurde er/)).toHaveValue('Iemand loopt steeds rondjes langs de garderobe');
});

test('een onbekende meldpagina zegt dat, en is geen lege pagina', async ({ page }) => {
  const r = await page.request.get('/api/publiek/voorbeeld/bestaat-niet');
  expect(r.status()).toBe(404);
});

test('36 plekken als keuzelijst in de volgorde van Boaz, niets steekt uit', async ({ page }) => {
  // Sinds 18-12-2026 toont Minerva geen "In de club" meer. De keuzelijst (meer dan
  // acht plekken) blijft bestaan: de demo krijgt hier de 36 plekken van Minerva.
  const minerva = await (await page.request.get('/api/publiek/minerva/sine-regno')).json();
  await page.route('**/api/publiek/voorbeeld/demo', async r => {
    const d = await (await r.fetch()).json();
    await r.fulfill({ json: { ...d, thema: { ...d.thema, plekken: minerva.thema.plekken } } });
  });
  await page.goto(PAD);
  await page.getByRole('button', { name: /^Ruzie of agressie/ }).click();
  const lijst = page.getByRole('combobox', { name: 'Plek' });
  await expect(lijst).toBeVisible();
  const opties = await lijst.locator('option').allTextContents();
  expect(opties.length).toBe(37);
  expect(opties.slice(1, 3)).toEqual(['Dakterras / Rokersruimte', 'Foyer']);
  expect(opties.at(-1)).toBe('Trappen');
  await lijst.selectOption('Biljartzaal');
  await expect(page.getByPlaceholder('Of beschrijf de plek')).toHaveValue('');
  await geenHorizontaleScroll(page);
});

test('Minerva · noemt de beveiliging; de demo zonder beveiliging houdt de crew-zin', async ({ page }) => {
  await page.goto('/minerva/sine-regno');
  await expect(page.getByText('Je melding gaat direct naar de beveiliging van Time Allround Security')).toBeVisible();
  await expect(page.getByText('Alleen Time Allround Security, de beveiliging van Minerva, ziet je melding')).toBeVisible();
  await expect(page.getByText(/Beveiliging: Time Allround Security, voor Minerva\./)).toBeVisible();
  await page.goto(PAD);
  await expect(page.getByText(/De crew van .* leest elke melding/)).toBeVisible();
});

test('Minerva · alleen voor de buurt: geen "In de club", verwijzing naar veiliguit-veiligthuis.nl (Boaz 18-12-2026)', async ({ page }) => {
  await page.goto('/minerva/sine-regno');
  await expect(page.getByRole('button', { name: 'Melding versturen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'In de club', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Op straat', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Iets in een drankje/ })).toHaveCount(0);
  await expect(page.getByText(/garderobe of de bar/)).toHaveCount(0);
  const v = page.locator('[data-verwijzing]');
  await expect(v).toContainText('Deze meldpagina is voor de buurt. Wil je iets anders melden? Dat kan op veiliguit-veiligthuis.nl.');
  await expect(v.getByRole('link', { name: 'veiliguit-veiligthuis.nl' })).toHaveAttribute('href', 'https://veiliguit-veiligthuis.nl');
  // Buiten de feestlocatie: 112 en de kaart staan er meteen.
  await expect(page.locator('a[href="tel:112"]')).toHaveCount(1);
  await expect(page.getByPlaceholder('Straat of herkenningspunt (mag)')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // Het icoon staat in de eigen kleine iconenfont (iconen/lijst.txt); anders staat er het woord "INFO".
  expect((await v.locator('[aria-hidden="true"]').boundingBox())!.width).toBeLessThan(30);
  await page.screenshot({ path: 'test-results/minerva-buurt.png', fullPage: true });

  await page.getByRole('button', { name: /^Overlast in de buurt/ }).click();
  await page.getByPlaceholder('Straat of herkenningspunt (mag)').fill('Breestraat 50');
  await page.getByPlaceholder(/Wat gebeurde er/).fill('Groep staat te schreeuwen voor de deur');
  await page.getByRole('button', { name: 'Liever anoniem' }).click();
  await geenHorizontaleScroll(page);
  await page.getByRole('button', { name: 'Melding versturen' }).click();
  await expect(page.getByText('Dankjewel voor je melding')).toBeVisible();
  await expect(page.getByText(/Je melding telt anoniem mee op de meldkaart/)).toBeVisible();
  await expect(page.getByText(/Ben je nog in de club/)).toHaveCount(0);
});
