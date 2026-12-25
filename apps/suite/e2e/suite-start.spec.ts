import { test, expect, type Page } from '@playwright/test';

// Acceptatietests S1 t/m S7 uit docs/handoff/phylax/07-acceptatietests.md.
// Letterlijk overgenomen in de testnamen, zodat je ze naast de spec kunt leggen.

/** Het hele inlogpad in een keer: wachtwoord, versturen, code, bevestigen.
 *  De tests die OVER iets anders gaan hoeven dat pad dan niet te herhalen. */
/** De programmakeuze staat uit zolang alleen SAK beschikbaar is (suite.ts,
 *  beslissingen.md #39). Deze tweak (alleen tijdens ontwikkelen) zet hem aan. */
async function metSuite(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tweak-programmas', 'phylax,sak,ophanim'));
}

/** Na het inloggen: de SAK-startpagina, niet de programmakeuze. */
async function opSakStart(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: /^Goede(morgen|middag|navond|nacht)/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Meldkamer' })).toBeVisible();
}

async function logIn(page: Page, { code = '123456' } = {}) {
  await page.locator('input[type=password]').fill('geheim123');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(page.getByPlaceholder('000000')).toBeVisible();
  await page.getByPlaceholder('000000').fill(code);
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.locator('.initialen')).toBeVisible();
}

test('S1 · niet ingelogd op een willekeurige URL → inloggen, daarna terug op die URL', async ({ page }) => {
  await page.goto('/account');
  await expect(page).toHaveURL(/\/inloggen$/);
  await logIn(page);
  // de bestemming is bewaard en we komen er alsnog
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('heading', { name: 'Account en beveiliging' })).toBeVisible();
});

test('S2 · leeg wachtwoord → foutvak, velden blijven gevuld', async ({ page }) => {
  await page.goto('/inloggen');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Vul je e-mailadres en wachtwoord in.');
  // "blijven de velden gevuld" -- het e-mailadres mag niet gewist zijn
  await expect(page.getByPlaceholder('naam@organisatie.nl')).toHaveValue('m.devries@voorbeeld.nl');
});

test('S3 · codescherm: letters kunnen niet, 6 cijfers + Enter → startpagina', async ({ page }) => {
  await page.goto('/inloggen');
  await page.locator('input[type=password]').fill('geheim123');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  const veld = page.getByPlaceholder('000000');
  await expect(veld).toBeVisible();

  // DE FOUT DIE HIER ZAT: met alleen een filter in onChange plus maxLength
  // verdwenen er cijfers. "a1b2c3d4e5f6" gaf "123" in plaats van "123456" --
  // stil, in het veld waar iemand niet kan inloggen en niet weet waarom.
  await veld.pressSequentially('a1b2c3d4e5f6');
  await expect(veld).toHaveValue('123456');

  await veld.press('Enter');
  await opSakStart(page);
});

test('S3b · een te korte code wordt geweigerd met de tekst uit de spec', async ({ page }) => {
  await page.goto('/inloggen');
  await page.locator('input[type=password]').fill('geheim123');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await page.getByPlaceholder('000000').fill('123');
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.getByRole('alert')).toHaveText('De code bestaat uit 6 cijfers.');
});

test('S5 · opdrachtgever kiezen zet hem in de URL én in de programmalinks', async ({ page }) => {
  await metSuite(page);
  await page.goto('/inloggen');
  await logIn(page);
  await page.getByLabel('OPDRACHTGEVER').selectOption('K-ODY');
  await expect(page).toHaveURL(/\?opdrachtgever=K-ODY/);
  // de gekozen opdrachtgever gaat MEE naar het programma dat je opent
  await expect(page.getByRole('link', { name: /Open Phylax/ })).toHaveAttribute('href', '/phylax?opdrachtgever=K-ODY');
  await expect(page.getByRole('link', { name: /Meldkamer/ })).toHaveAttribute('href', '/sak/meldkamer?opdrachtgever=K-ODY');
});

test('S6 · wachtwoord vergeten geeft bij elk adres dezelfde bevestiging', async ({ page }) => {
  await page.goto('/inloggen');
  await page.getByRole('button', { name: 'Wachtwoord vergeten?' }).click();
  const tekst = 'Als dit adres bij ons bekend is, staat de link nu in je inbox.';

  await page.getByPlaceholder('naam@organisatie.nl').fill('bestaat.echt@voorbeeld.nl');
  await page.getByRole('button', { name: 'Stuur herstellink' }).click();
  await expect(page.getByText(tekst)).toBeVisible();

  await page.getByPlaceholder('naam@organisatie.nl').fill('bestaat-niet-xyz@voorbeeld.nl');
  await page.getByRole('button', { name: 'Stuur herstellink' }).click();
  // zelfde tekst: dit scherm mag niet verklappen wie een account heeft
  await expect(page.getByText(tekst)).toBeVisible();
});

test('S7 · uitloggen maakt de sessie ongeldig; terug in de browser geeft geen toegang', async ({ page }) => {
  await page.goto('/inloggen');
  await logIn(page);
  await page.getByRole('button', { name: /M\. de Vries/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/inloggen$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/inloggen$/);
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible();
});

// Boaz 25-12-2026: "een vinkje waarmee je je accountnaam kan onthouden en misschien
// je wachtwoord, dan hoef je alleen nog de authenticator erbij te pakken".
test('onthoud mij · standaard uit; aangevinkt daarna alleen de code, en weer te vergeten', async ({ page }) => {
  await page.goto('/inloggen');
  const vinkje = page.getByRole('checkbox', { name: /Onthoud mij op dit apparaat/ });
  await expect(vinkje).not.toBeChecked();
  await expect(page.getByText('Niet aanvinken op een gedeelde computer.', { exact: false })).toBeVisible();
  // De wachtwoordkluis van de browser herkent de velden.
  await expect(page.getByLabel('E-mailadres')).toHaveAttribute('autocomplete', 'username');
  await expect(page.getByLabel('Wachtwoord')).toHaveAttribute('autocomplete', 'current-password');

  await vinkje.check();
  await logIn(page);
  await page.getByRole('button', { name: /M\. de Vries/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();

  // Terug op Inloggen: meteen het codescherm, zonder e-mail of wachtwoord.
  await expect(page).toHaveURL(/\/inloggen\/code$/);
  await expect(page.getByText('Welkom terug, M. de Vries.', { exact: false })).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await page.getByPlaceholder('000000').fill('123456');
  await page.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.locator('.initialen')).toBeVisible();

  // Op Account staat het, en daar is het te vergeten. (Binnen de app: de
  // nepsessie overleeft geen herladen.)
  await page.getByRole('button', { name: /M\. de Vries/ }).click();
  await page.getByRole('button', { name: 'Account en beveiliging' }).click();
  const lijst = page.getByRole('region', { name: 'Onthouden apparaten' });
  await expect(lijst.getByText('Deze browser')).toBeVisible();
  await lijst.getByRole('button', { name: 'Vergeten' }).click();
  await expect(lijst.getByText('Geen apparaat onthouden.', { exact: false })).toBeVisible();
});

test('onthoud mij · "Dit apparaat vergeten" op het codescherm geeft weer het gewone inloggen', async ({ page }) => {
  await page.goto('/inloggen');
  await page.getByRole('checkbox', { name: /Onthoud mij/ }).check();
  await logIn(page);
  await page.getByRole('button', { name: /M\. de Vries/ }).click();
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/inloggen\/code$/);
  // "Ander account" gaat naar het gewone formulier en springt niet terug.
  await page.getByRole('button', { name: '← Ander account' }).click();
  await expect(page.locator('input[type=password]')).toBeVisible();
  // Een volgende keer (hier: een beveiligde pagina openen) weer het codescherm.
  await page.goto('/account');
  await expect(page).toHaveURL(/\/inloggen\/code$/);
  await page.getByRole('button', { name: 'Dit apparaat vergeten' }).click();
  await expect(page).toHaveURL(/\/inloggen$/);
  await page.reload();
  await expect(page.locator('input[type=password]')).toBeVisible();
});

test('de initialen komen uit de naam, niet uit het e-mailadres', async ({ page }) => {
  await page.goto('/inloggen');
  await logIn(page);
  // "M. de Vries" -> MV. Uit het adres afgeleid gaf dit "MD": het
  // tussenvoegsel hoort er niet in.
  await expect(page.locator('.initialen')).toHaveText('MV');
});

test('S4 · alleen een SAK-rol → geen Phylax-kaart en geen Phylax in de wisselaar', async ({ page }) => {
  // Ook met alle programma's beschikbaar: wie alleen een SAK-rol heeft, krijgt
  // geen keuze uit één, maar de startpagina van SAK.
  await metSuite(page);
  await page.goto('/inloggen?tweak-rollen=sak');
  await logIn(page);

  // SAK staat er wel ...
  await opSakStart(page);
  // ... en Phylax staat er NIET. Hem tonen en dan bij de klik weigeren is een
  // belofte die je daarna breekt.
  await expect(page.getByRole('link', { name: /Open Phylax/ })).toHaveCount(0);
  await expect(page.getByText('Phylax')).toHaveCount(0);
});

test('S4b · twee programma\'s → de programmakeuze, met Ophanim als "later"', async ({ page }) => {
  await metSuite(page);
  await page.goto('/inloggen');
  await logIn(page);
  await expect(page.getByRole('heading', { name: 'Waar ga je aan werken?' })).toBeVisible();
  await expect(page.getByText('Phylax · SAK · Ophanim')).toBeVisible();
  // Ophanim is er voor iedereen nog niet, en dat is iets anders dan "jij mag er niet bij".
  await expect(page.getByText('Nog niet beschikbaar.')).toBeVisible();
});

// Boaz 24-12-2026: "voor de mensen die met sak gaan werken wil ik dat alles strak
// loopt en gebrand is en niet alle namen door elkaar".
const PROJECTEN = {
  opdrachtgevers: [{ id: 'o1', naam: 'Voorbeeld Events', projecten: [{ id: 'p1', naam: 'Zomerfeest', pad: 'voorbeeld/zomerfeest' }] }],
  ruimte: { naam: 'Hoofdruimte', hoofd: true, superadmin: false, systeem: true, noodtoegang: null },
};

test('SAK-start · één merk, ingangen per rol, evenement gaat mee', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  await page.route('**/api/sak/projecten', r => r.fulfill({ json: PROJECTEN }));
  await page.goto('/inloggen');
  await logIn(page);
  await opSakStart(page);

  // gebrand: SAK met de volledige naam in kop en tabblad, geen andere programma's
  await expect(page.getByRole('banner').getByText('Security Assistance Kit')).toBeVisible();
  await expect(page).toHaveTitle('SAK Security Assistance Kit');
  await expect(page.getByText(/Phylax|Ophanim/)).toHaveCount(0);
  await expect.poll(() => page.locator('.start-merk img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  // de ingangen die er wel zijn, maar eerst ontbraken
  for (const naam of ['Beeld', 'Portoverkeer', 'Systeem', 'Dashboard', 'Incidenten']) {
    await expect(page.getByRole('link', { name: new RegExp('^' + naam + ' ') })).toBeVisible();
  }
  // de oude tegel "Kaart" wees naar een route die niet bestaat
  await expect(page.locator('a[href^="/sak/kaart"]')).toHaveCount(0);

  // Rapport vraagt een evenement: zonder keuze geen link die op een foutmelding uitkomt
  await expect(page.locator('a[href^="/sak/rapport"]')).toHaveCount(0);
  await page.getByLabel('EVENEMENT').selectOption('p1');
  await expect(page).toHaveURL(/\?project=p1/);
  await expect(page.getByRole('link', { name: /^Meldkamer / })).toHaveAttribute('href', '/sak/meldkamer?project=p1');
  await expect(page.getByRole('link', { name: /^Rapport / })).toHaveAttribute('href', '/sak/rapport?project=p1');
  expect(fouten).toEqual([]);
});

test('SAK-start · zonder Systeem-recht geen Systeem, en een storing is geen lege lijst', async ({ page }) => {
  await page.route('**/api/sak/projecten', r => r.fulfill({ status: 500, json: { detail: { fout: 'Database weg' } } }));
  await page.goto('/inloggen');
  await logIn(page);
  await opSakStart(page);
  await expect(page.getByRole('alert')).toContainText('Evenementen konden niet worden geladen (Database weg)');
  await expect(page.getByRole('link', { name: /^Systeem / })).toHaveCount(0);
  // de ingangen zelf blijven bruikbaar
  await expect(page.getByRole('link', { name: /^Meldkamer / })).toHaveAttribute('href', '/sak/meldkamer');
});

test('SAK-start · past op een telefoon zonder horizontaal te schuiven', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.route('**/api/sak/projecten', r => r.fulfill({ json: PROJECTEN }));
  await page.goto('/inloggen');
  await logIn(page);
  await opSakStart(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
});

// Voorpagina (Boaz, 15-12-2026): "/" zonder sessie toont wat SAK is, met de
// naam die Meta naast de WhatsApp-weergavenaam legt, en twee wegen naar binnen.
test('voorpagina · niet ingelogd op / → SAK-voorpagina met beide inlogwegen', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  await expect(page).toHaveTitle('SAK Security Assistance Kit');
  await expect(page.getByText('SAK · Security Assistance Kit')).toBeVisible();
  // een kapot plaatje is ook "zichtbaar" (CLAUDE.md): het logo moet echt geladen zijn
  await expect.poll(() => page.locator('.vp-merk img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Van reactief blussen naar proactief sturen.' })).toBeVisible();
  // bovenin één knop; pas na de klik de keuze tussen tijdelijk en vast
  await expect(page.getByRole('link', { name: 'Inloggen met e-mail' })).toBeHidden();
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  const keuze = page.getByRole('dialog', { name: 'Inloggen' });
  await expect(keuze.getByRole('heading', { name: 'Ik werk een dienst mee' })).toBeVisible();
  await keuze.getByRole('link', { name: 'Inloggen met e-mail' }).click();
  await expect(page).toHaveURL(/\/inloggen$/);
  await logIn(page);
  // na het inloggen is "/" de startpagina van SAK
  await opSakStart(page);
  expect(fouten).toEqual([]);
});

test('voorpagina · zonder onthouden dienst → dienstcode invullen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await page.getByRole('link', { name: 'Dienstcode invullen' }).click();
  await expect(page).toHaveURL(/\/inchecken$/);
});

test('voorpagina · onthouden dienst → meteen naar naam en pincode van die dienst', async ({ page }) => {
  await page.route('**/api/inchecken/ABC123', r => r.fulfill({ json: { project: 'Sine Regno', opdrachtgever: 'L.S.V. Minerva', open: true } }));
  await page.addInitScript(() => localStorage.setItem('sak.dienstcode', 'ABC123'));
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await page.getByRole('link', { name: 'Verder bij Sine Regno' }).click();
  await expect(page).toHaveURL(/\/inchecken\/ABC123$/);
  await expect(page.getByText('Je naam')).toBeVisible();
});

test('voorpagina · vervallen dienstcode wordt vergeten', async ({ page }) => {
  await page.route('**/api/inchecken/OUD999', r => r.fulfill({ status: 404, json: { detail: { fout: 'Onbekende dienstcode.' } } }));
  await page.addInitScript(() => { if (!sessionStorage.getItem('gezet')) { localStorage.setItem('sak.dienstcode', 'OUD999'); sessionStorage.setItem('gezet', '1'); } });
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByRole('link', { name: 'Dienstcode invullen' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('sak.dienstcode'))).toBeNull();
});

test('voorpagina · de inlogkeuze sluit met Escape en met het kruisje', async ({ page }) => {
  await page.goto('/');
  const keuze = page.getByRole('dialog', { name: 'Inloggen' });
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await expect(keuze).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(keuze).toBeHidden();
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await keuze.getByRole('button', { name: 'Sluiten' }).click();
  await expect(keuze).toBeHidden();
});

// Verkoopsite (Boaz, 17-12-2026). De demo's draaien in de browser met vaste
// demodata: ze mogen NOOIT de API, een websocket of de database raken.
function apiVerkeer(page: import('@playwright/test').Page) {
  const verzoeken: string[] = [];
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/')) verzoeken.push(r.url()); });
  // de websocket van de Vite-ontwikkelserver (herladen) telt niet mee
  page.on('websocket', w => { if (!/[?&]token=/.test(w.url())) verzoeken.push(w.url()); });
  return verzoeken;
}

test('voorpagina · hero-demo: bodycam → versterking → app → onderweg met hashregel, zonder API', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const verzoeken = apiVerkeer(page);
  await page.goto('/');
  const demo = page.locator('[data-demo=hero]');
  await expect(demo.getByText('Interactieve demo — klik om te testen')).toBeVisible();
  await demo.getByRole('button', { name: 'Test Bodycam-trigger' }).click();
  await expect(demo.getByText('LIVE · REC')).toBeVisible();
  await expect(demo.locator('[data-timer]')).not.toHaveText('00:00', { timeout: 3000 });
  await demo.getByRole('button', { name: 'Stuur direct versterking →' }).click();
  const app = demo.getByRole('region', { name: 'SAK-app van een beveiliger (demo)' });
  await expect(app.getByRole('button', { name: 'Alleen ontvangen, ik kan nog niet weg' })).toBeVisible();
  await app.getByRole('button', { name: 'Ontvangen, ik ga' }).click();
  await expect(demo.locator('[data-status]')).toHaveText('Onderweg');
  // een echte SHA-256: 64 hextekens, en elke regel een andere
  const hashes = await demo.locator('.vp-log-hash').evaluateAll(els => els.map(e => e.getAttribute('title')));
  expect(hashes).toHaveLength(3);
  for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/);
  expect(new Set(hashes).size).toBe(3);
  await demo.getByRole('button', { name: 'Demo opnieuw beginnen' }).click();
  await expect(demo.getByText('Logboek: nog niets vastgelegd.')).toBeVisible();
  await expect(demo.getByRole('button', { name: 'Test Bodycam-trigger' })).toBeEnabled();
  expect(verzoeken).toEqual([]);
  expect(fouten).toEqual([]);
});

test('voorpagina · systeem-tour: vijf tabbladen, elk met een werkende demo, zonder API', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const verzoeken = apiVerkeer(page);
  await page.goto('/');
  const tabs = page.getByRole('tablist', { name: 'Onderdelen van SAK' });
  await expect(tabs.getByRole('tab')).toHaveCount(5);
  const paneel = page.getByRole('tabpanel');

  await paneel.getByRole('button', { name: 'Zet uit bij team' }).click();
  await expect(paneel.getByText('Uitgezet aan Team Noord')).toBeVisible();
  await paneel.getByRole('button', { name: 'Stuur statusupdate: onderweg' }).click();
  await expect(paneel.getByText('Er is een beveiliger onderweg.')).toBeVisible();

  // pijltje naar rechts gaat naar het volgende tabblad (ARIA-patroon)
  await tabs.getByRole('tab', { selected: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Live beeld & drone' })).toHaveAttribute('aria-selected', 'true');
  await paneel.getByRole('button', { name: 'Drone Periferie (Noordzijde)' }).click();
  await expect(paneel.getByText('LIVE · IN DE LUCHT')).toBeVisible();

  await tabs.getByRole('tab', { name: 'Noodknop met 4 knoppen' }).click();
  // dezelfde namen en volgorde als de knoppen in de app (MobielNoodknop.tsx)
  await expect(paneel.locator('.vp-fysiek strong')).toHaveText(['Spoed', 'Assistentie', 'Hulp', 'EHBO']);
  await paneel.getByRole('button', { name: /^EHBO/ }).click();
  await expect(paneel.getByText('EHBO · noodknop')).toBeVisible();

  await tabs.getByRole('tab', { name: 'Poort, tickets & ontzeggingen' }).click();
  await expect(paneel.getByText('Al gescand om 21:14')).toBeVisible();
  await paneel.getByRole('button', { name: 'Bekijk historie' }).click();
  await expect(paneel.getByText('Opnieuw aangeboden bij Ingang West')).toBeVisible();
  await paneel.getByRole('button', { name: 'Los op & laat door' }).click();
  await expect(paneel.getByText('Doorgelaten na controle')).toBeVisible();
  await paneel.getByRole('button', { name: 'Ontzeggingen' }).click();
  await expect(paneel.getByText('M. v. D.')).toBeVisible();
  await paneel.getByRole('button', { name: 'Spoel door naar na het evenement' }).click();
  await expect(paneel.getByText('automatisch van de lijst gehaald')).toBeVisible();

  await tabs.getByRole('tab', { name: 'App & apparatuur' }).click();
  await paneel.getByRole('button', { name: 'Kelder' }).click();
  await expect(paneel.locator('.vp-baro-uitkomst dd')).toHaveText('Kelder');
  // geen verbinding is een melding, geen lege lijst (architectuur, regel 2)
  await paneel.getByText('Simuleer wegvallend bereik').click();
  await expect(paneel.getByRole('status').filter({ hasText: 'Geen verbinding.' })).toBeVisible();
  await paneel.getByRole('button', { name: 'Afvinken' }).first().click();
  await expect(paneel.getByText('1 wacht op verbinding')).toBeVisible();
  await expect(paneel.getByRole('listitem').filter({ hasText: 'Controle garderobe' })).toBeVisible();
  await paneel.getByText('Simuleer wegvallend bereik').click();
  await expect(paneel.getByText('Verbonden · 1 verstuurd')).toBeVisible();

  expect(verzoeken).toEqual([]);
  expect(fouten).toEqual([]);
});

test('voorpagina · pakket kiezen vult het formulier, en de aanvraag gaat naar /api/contact', async ({ page }) => {
  let ontvangen: Record<string, string> | null = null;
  await page.route('**/api/contact', async r => { ontvangen = r.request().postDataJSON(); await r.fulfill({ json: { ok: true } }); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Kies dit pakket: Pakket 2, SAK + Centralisten' }).click();
  const form = page.locator('#contact');
  await expect(form.getByRole('radio', { name: 'Pakket 2: + Centralisten' })).toBeChecked();
  await expect(form.getByRole('heading', { name: 'Klaar om je volgende evenement strakker te draaien?' })).toBeInViewport();

  // leeg versturen: duidelijke fouten, de cursor in het eerste foute veld
  await form.getByRole('button', { name: 'Aanvraag versturen' }).click();
  await expect(form.getByText('Vul je naam in.')).toBeVisible();
  await expect(form.getByText('Vul je e-mailadres in.')).toBeVisible();
  await expect(form.getByLabel('Naam')).toBeFocused();
  expect(ontvangen).toBeNull();

  await form.getByLabel('Naam').fill('Test Organisator');
  await form.getByLabel('Organisatie / evenement').fill('Stadsfestival (test)');
  await form.getByLabel('E-mailadres').fill('test@voorbeeld.nl');
  await form.getByRole('radio', { name: 'Eigen apparatuur' }).check();
  await form.getByRole('checkbox', { name: 'Stuur mij ook een geanonimiseerd voorbeeld-eindrapport' }).check();
  await form.getByLabel(/Korte toelichting/).fill('Drie dagen, 5.000 bezoekers.');
  await form.getByRole('button', { name: 'Aanvraag versturen' }).click();
  await expect(form.getByText('Je aanvraag is verstuurd')).toBeVisible();
  expect(ontvangen!.naam).toBe('Test Organisator');
  expect(ontvangen!.organisatie).toBe('Stadsfestival (test)');
  expect(ontvangen!.rol).toBe('');
  expect(ontvangen!.bericht).toContain('Interesse: Pakket 2: + Centralisten');
  expect(ontvangen!.bericht).toContain('Apparatuur: Eigen apparatuur');
  expect(ontvangen!.bericht).toContain('Voorbeeld-eindrapport: ja');
  expect(ontvangen!.bericht).toContain('Drie dagen, 5.000 bezoekers.');
});

test('voorpagina · een mislukte aanvraag zegt dat, en de gegevens blijven staan', async ({ page }) => {
  await page.route('**/api/contact', r => r.fulfill({ status: 429, json: { detail: { fout: 'Je hebt net al een paar berichten gestuurd. Probeer het later opnieuw.' } } }));
  await page.goto('/#contact');
  const form = page.locator('#contact');
  await form.getByLabel('Naam').fill('Test');
  await form.getByLabel('E-mailadres').fill('test@voorbeeld.nl');
  await form.getByRole('button', { name: 'Aanvraag versturen' }).click();
  await expect(form.getByRole('alert')).toContainText('Je hebt net al een paar berichten gestuurd.');
  await expect(form.getByLabel('Naam')).toHaveValue('Test');
});

test('voorpagina · voorbeeld-eindrapport opent, en "eigen PDF" vinkt het formulier aan', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Bekijk voorbeeld-eindrapport' }).click();
  const rapport = page.getByRole('dialog', { name: 'Voorbeeld-eindrapport' });
  await expect(rapport.getByRole('heading', { name: 'Terugkerende knelpunten' })).toBeVisible();
  await expect(rapport.getByText(/Controlegetal van dit voorbeeld: [0-9a-f]{10}…/)).toBeVisible();
  await rapport.getByRole('button', { name: 'Vraag een eigen PDF-voorbeeld aan' }).click();
  await expect(rapport).toBeHidden();
  await expect(page.getByRole('checkbox', { name: 'Stuur mij ook een geanonimiseerd voorbeeld-eindrapport' })).toBeChecked();
});

test('voorpagina · artikelen hebben een eigen adres, met inloggen in de kop', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#artikelen').getByRole('link')).toHaveCount(6);
  await page.getByRole('link', { name: /Nooit meer een melding missen door ruis op de portofoon/ }).click();
  await expect(page).toHaveURL(/\/artikelen\/nooit-meer-een-melding-missen$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nooit meer een melding missen door ruis op de portofoon');
  await expect(page).toHaveTitle(/^Nooit meer een melding missen/);
  // ook hier werkt de inlogkeuze
  await page.getByRole('banner').getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByRole('dialog', { name: 'Inloggen' }).getByRole('link', { name: 'Dienstcode invullen' })).toBeVisible();
  // een onbekend artikel gaat terug naar de voorpagina
  await page.goto('/artikelen/bestaat-niet');
  await expect(page).toHaveURL(/\/#artikelen$/);
});

test('voorpagina · onderaan: inloggen met dienstcode of account', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('button', { name: 'Werk je al met SAK? Inloggen met dienstcode of account →' }).click();
  await expect(page.getByRole('dialog', { name: 'Inloggen' })).toBeVisible();
});

for (const breedte of [320, 390, 768]) {
  test(`voorpagina · op ${breedte} breed steekt niets uit, ook niet met elke demo open`, async ({ page }) => {
    await page.setViewportSize({ width: breedte, height: 844 });
    await page.goto('/');
    const breed = () => page.evaluate(() => document.documentElement.scrollWidth);
    expect(await breed()).toBeLessThanOrEqual(breedte);
    await page.getByRole('button', { name: 'Test Bodycam-trigger' }).click();
    await page.getByRole('button', { name: 'Stuur direct versterking →' }).click();
    await page.getByRole('button', { name: 'Ontvangen, ik ga' }).click();
    expect(await breed()).toBeLessThanOrEqual(breedte);
    for (const tab of ['Live beeld & drone', 'Noodknop met 4 knoppen', 'Poort, tickets & ontzeggingen', 'App & apparatuur']) {
      await page.getByRole('tab', { name: tab }).click();
      expect(await breed(), tab).toBeLessThanOrEqual(breedte);
    }
    // de tabbladen mogen zelf horizontaal scrollen, maar de pagina niet
    await page.getByRole('button', { name: 'Bekijk voorbeeld-eindrapport' }).click();
    expect(await breed()).toBeLessThanOrEqual(breedte);
  });
}
