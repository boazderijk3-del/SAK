import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

// GPS bij elke hulpknop en de Bluetooth-noodknop (Boaz, 13-12-2026; docs/noodknop.md).
// Chrome: echte geolocatie van Playwright. De app: een nep-brug die NoodknopDienst
// en Plek nadoet (Android draait hier niet; BtHomeTest test het ontsleutelen).

const PLEK = { latitude: 52.15812, longitude: 4.48536, accuracy: 14 };
const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

function persoon(naam: string, post: string) {
  const a = maakAccount(naam, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", sys.argv[2]))`, a.email, post);
  return a;
}

async function toestel(browser: Browser, a: { email: string; geheim: string }, plek: boolean, init?: () => void) {
  const ctx = await browser.newContext({
    viewport: { width: 402, height: 874 },
    ...(plek ? { permissions: ['geolocation'], geolocation: PLEK } : {}),
  });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

async function spoed(tel: Page) {
  await tel.locator('[data-knop="rood"]').click();
  await tel.getByRole('dialog', { name: 'Spoed' }).getByRole('button', { name: 'Versturen' }).click();
  await expect(tel.locator('[data-hulpvraag="rood"]')).toContainText('wacht tot de meldkamer');
}

async function meldkamer(page: Page) {
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);
  // Verdieping uit: GPS moet er ook zonder zijn.
  python(`
import sys
from sak_api.db import pool
with pool().connection() as con:
    con.execute("update sak.verdieping_instelling set aan = false where project_id = %s", (sys.argv[1],))`, pid);
  // Open hulpvragen van eerdere tests dicht, anders valt de balk van deze test buiten beeld.
  python(`
from sak_api.db import pool
with pool().connection() as con:
    con.execute("update sak.melding set status = 'Opgelost' where soort like 'hulp-%' and status in ('Nieuw', 'In behandeling')")`);
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await page.waitForTimeout(400);
  return pid;
}

test('Chrome: de meldkamer ziet de GPS-plek bij Spoed, of waarom die er niet is', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Plek ${k}`, EVA = `Eva Zonder ${k}`;
  const bas = persoon(BAS, 'Hoofdingang'), eva = persoon(EVA, 'Garderobe');
  await meldkamer(page);

  // ---- met toestemming: geen balk, alleen een groen regeltje op Taken
  const tel = await toestel(browser, bas, true);
  await expect(tel.locator('[data-locatie="aan"]')).toContainText('Locatie bij de hulpknop staat aan');
  await spoed(tel);
  const balk = page.locator('[data-nood]', { hasText: BAS });
  await expect(balk).toContainText('GPS ±14 m');
  await balk.click();
  const gps = page.locator('[data-gps]');
  await expect(gps).toContainText('GPS ±14 m');
  await expect(gps).toContainText('52.15812, 4.48536');
  await expect(gps).toContainText('via browser');
  await expect(gps.getByRole('link')).toHaveAttribute('href', /openstreetmap\.org\/\?mlat=52\.15812&mlon=4\.48536/);
  await shot(page, 'meldkamer-gps');

  // ---- zonder toestemming: een gouden balk, en bij Spoed vraagt hij NIET (geen popup in nood)
  const tel2 = await toestel(browser, eva, false);
  const vraag = tel2.getByRole('region', { name: 'Locatie bij de hulpknop' });
  await expect(vraag).toContainText('Zet locatie aan');
  await expect(vraag.getByRole('button', { name: 'Locatie aanzetten' })).toBeVisible();
  await shot(tel2, 'mobiel-locatie-aanzetten');
  await spoed(tel2);
  await page.locator('[data-nood]', { hasText: EVA }).click();
  await expect(page.locator('[data-gps]')).toContainText('Geen GPS: locatie staat op de telefoon niet aan voor SAK');
});

test('app: noodknop koppelen, proef, en een druk komt als noodknop binnen', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  const NIA = `Nia Noodknop ${k}`;
  const nia = persoon(NIA, 'Podium');
  await meldkamer(page);

  // Nep-brug: antwoordt zoals SensorenPlugin.java + Noodknop.java.
  const tel = await toestel(browser, nia, false, () => {
    const w = window as unknown as Record<string, unknown>;
    const s = {
      gekoppeld: false, adres: null as string | null, versleuteld: false, aan: false, draait: false, bluetoothAan: true,
      batterij: -1, gehoord: 0, laatst: null as string | null, proefTot: 0,
      rechten: { bluetooth: false, locatie: false, meldingen: false, accu: false },
    };
    const luisteraars: ((e: { data: string }) => void)[] = [];
    const zeg = (o: object) => setTimeout(() => luisteraars.forEach(f => f({ data: JSON.stringify(o) })), 30);
    w.SAKSensoren = {
      postMessage(t: string) {
        const q = JSON.parse(t);
        const id = q.id;
        switch (q.vraag) {
          case 'luchtdruk': return zeg({ id, fout: 'geen-barometer' });
          case 'locatie': return zeg({ id, gps: { lat: 52.1601, lng: 4.4970, nauwkeurigheid: 48, tijd: new Date().toISOString() } });
          case 'locatie-stand': return zeg({ id, stand: s.rechten.locatie ? 'granted' : 'prompt' });
          case 'locatie-vraag': s.rechten.locatie = true; return zeg({ id, stand: 'granted' });
          case 'noodknop-stand': return zeg({ id, ...s });
          case 'noodknop-rechten': s.rechten = { bluetooth: true, locatie: true, meldingen: true, accu: false }; return zeg({ id, ...s });
          case 'noodknop-zoek': return setTimeout(() => zeg({ id, adres: 'C8:F0:9E:12:34:56', versleuteld: true, knop: 1, batterij: 100 }), 400);
          case 'noodknop-koppel':
            Object.assign(s, { gekoppeld: true, adres: q.adres, versleuteld: !!q.sleutel, aan: true, draait: true, gehoord: Date.now(), batterij: 100 });
            return zeg({ id, ...s });
          case 'noodknop-proef':
            s.proefTot = q.seconden ? Date.now() + q.seconden * 1000 : 0;
            if (q.seconden) s.laatst = JSON.stringify({ knop: 'oranje', naam: 'Assistentie', tijd: Date.now(), stand: 'proef', tekst: 'Proef: Assistentie gehoord, niets verstuurd' });
            return zeg({ id, ...s });
          default: return zeg({ id });
        }
      },
      addEventListener(_: string, f: (e: { data: string }) => void) { luisteraars.push(f); },
    };
  });

  // ---- koppelen
  await tel.locator('[data-noodknop="los"]').getByRole('button', { name: 'Koppelen' }).click();
  const paneel = tel.getByRole('region', { name: 'Bluetooth-noodknop' });
  await expect(paneel).toContainText('1 Spoed · 2 Assistentie · 3 Hulp · 4 EHBO');
  await paneel.getByRole('button', { name: 'Toestemming geven' }).click();
  await expect(paneel.getByRole('button', { name: 'Toestemming geven' })).toHaveCount(0);
  // Het sleutelveld laat alleen hex door (CLAUDE.md: een gefilterd veld trekt de DOM meteen gelijk).
  const veld = paneel.getByLabel(/Sleutel/);
  await veld.pressSequentially('231d39c1-d7cc-1ab1-aee2-24cd096db932xyz');
  await expect(veld).toHaveValue('231d39c1d7cc1ab1aee224cd096db932');
  await paneel.getByRole('button', { name: 'Zoek mijn knop' }).click();
  await expect(paneel.locator('[data-gevonden]')).toContainText('C8:F0:9E:12:34:56, knop 1 gehoord, versleuteld, batterij 100%');
  await shot(tel, 'mobiel-noodknop-gevonden');
  await paneel.getByRole('button', { name: 'Koppelen' }).click();
  await expect(paneel.locator('[data-noodknop-stand]')).toContainText('Luistert · gehoord');
  await expect(paneel.locator('[data-noodknop-stand]')).toContainText('versleuteld');

  // ---- proef: verstuurt niets
  await paneel.getByRole('button', { name: /^Proef/ }).click();
  await expect(paneel.locator('[data-laatst]')).toContainText('Proef: Assistentie gehoord, niets verstuurd');
  await shot(tel, 'mobiel-noodknop-proef');
  await paneel.getByRole('button', { name: 'Sluiten' }).click();
  await expect(tel.locator('[data-noodknop="aan"]')).toContainText('Noodknop luistert');

  // ---- een druk: NoodknopDienst stuurt hem zelf (zelfde sessie), en de plek erachteraan
  const id = randomUUID();
  const getikt = new Date().toISOString();
  const r = await tel.request.post('/api/mobiel/hulp', { data: { id, knop: 'oranje', via: 'noodknop' }, headers: { 'X-Getikt': getikt, 'X-Verstuurd': getikt } });
  expect(r.ok()).toBeTruthy();
  const p = await tel.request.post(`/api/mobiel/hulp/${id}/positie`, {
    data: { gps: { lat: 52.1601, lng: 4.497, nauwkeurigheid: 48, tijd: getikt }, gpsFout: null, bron: 'noodknop' } });
  expect(p.ok()).toBeTruthy();
  await page.goto(page.url().replace(/&m=[^&]*/, '') + `&m=${id}`);
  const gps = page.locator('[data-gps]');
  await expect(gps).toContainText('GPS ±48 m');
  await expect(gps).toContainText('ruim: binnen is GPS onnauwkeurig');
  await expect(gps).toContainText('via noodknop');
  await expect(page.getByText('via noodknop (bluetooth)').first()).toBeVisible();
  await shot(page, 'meldkamer-noodknop');
});
