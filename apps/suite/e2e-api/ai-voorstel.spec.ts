import { test, expect } from '@playwright/test';
import { inloggen, maakAccount, python } from './helpers';

// Boaz 17-12-2026: "ik wil dat de ai nu al meldingen voorstelt". Per evenement aan
// (Systeem > AI-agent > Inleren), goud in Gesprekken, de centralist neemt het over.

test('meldkamer · AI-voorstel bij een WhatsApp-gesprek: aanzetten, overnemen, melding met naam en nummer', async ({ page, browser }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const naam = `Voorstelfeest ${Date.now()}`;
  const [pid, gid] = python(`
import sys, uuid
from sak_api.db import pool
oid, pid, gid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Voorstelclub', %s, 'beheer')", (oid, 'v-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, laatst_in) values (%s, %s, 'whatsapp', %s, 'Lotte', now())", (gid, pid, '3167' + str(gid.int)[:7]))
    c.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status, tijd) values (%s, %s, 'in', 'yo er gaat hier een chick bad op het dak terras', 'ontvangen', now() - interval '10 seconds')", (uuid.uuid4(), gid))
print(pid); print(gid)`, naam).split('\n');

  // De beheerder zet het aan voor dit evenement.
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/systeem');
  const leren = page.locator('[data-ai-leren]');
  await leren.getByLabel('Project').selectOption({ label: `Voorstelclub · ${naam}` });
  const aan = leren.locator('[data-ai-voorstellen]');
  await expect(aan.getByRole('checkbox')).not.toBeChecked();
  await aan.getByRole('checkbox').check();
  await expect(aan).toContainText('0 voorstellen');
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('zette AI-voorstellen in de meldkamer aan of uit');

  // De lus maakt het voorstel (hier met een nep-model; live het model van de Systeempagina).
  python(`
from sak_api import ai_voorstel, taalmodel as tm
class Nep:
    naam = "claude-haiku-5-5"
    def vraag(self, s, i, schema):
        return tm.Antwoord({"indeling": "melding", "soort": "p-Onwel", "plek": "onbekend", "plek_detail": "dakterras", "prioriteit": "P1",
            "samenvatting": "Iemand onwel op het dakterras", "ontbreekt": ["of ze aanspreekbaar is"], "vervolgvraag": "Is ze aanspreekbaar en ademt ze?",
            "dubbel": "geen", "dubbel_reden": "", "citaten": {"soort": "gaat bad", "plek": "dak terras", "prioriteit": "gaat bad"}}, seconden=1.1)
# De lus van de server kan hem al gepakt hebben met het echte (hier niet ingestelde) model: dan opnieuw.
import sys
from sak_api.db import pool
for _ in range(5):
    with pool().connection() as c:
        r = c.execute("select gs.id, gs.project_id, gs.naam, (select max(tijd) from sak.gesprek_bericht b where b.gesprek_id = gs.id) as tot"
                      " from sak.gesprek gs where gs.id = %s", (sys.argv[1],)).fetchone()
        c.execute("delete from sak.ai_voorstel where gesprek_id = %s and stand <> 'klaar'", (sys.argv[1],))
    if ai_voorstel.maak_voorstel(r, maker=lambda: Nep()) == "klaar":
        break`, gid);

  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const m = await ctx.newPage();
  m.on('pageerror', e => fouten.push(e.message));
  const c = maakAccount('Cees Centralist', 'centralist');
  await inloggen(m, c, `/sak/meldkamer?project=${pid}`);
  await m.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = m.getByRole('complementary', { name: 'Gesprekken' });
  const rij = paneel.locator(`[data-gesprek-rij="${gid}"]`);
  await expect(rij.locator('[data-ai-kort]')).toContainText('AI: Iemand is onwel · P1');
  await rij.getByRole('button').first().click();
  const kaart = rij.locator('[data-ai-voorstel="klaar"]');
  await expect(kaart).toContainText('Iemand is onwel');
  await expect(kaart).toContainText('dakterras');
  await expect(kaart).toContainText('gaat bad');
  await expect(kaart.getByLabel('Vervolgvraag')).toHaveValue('Is ze aanspreekbaar en ademt ze?');
  await m.screenshot({ path: 'test-results/meldkamer-ai-voorstel.png' });
  await kaart.getByRole('button', { name: 'Neem over' }).click();
  await expect(rij).toContainText('ingevuld met het AI-voorstel');
  await expect(rij.getByLabel('Soort melding')).toHaveValue('p-Onwel');
  await expect(rij.getByLabel('Locatie')).toHaveValue('dakterras');
  await expect(rij.getByRole('button', { name: 'P1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await rij.getByLabel('Locatie').fill('Dakterras');
  await rij.getByRole('button', { name: 'Maak melding' }).click();
  // De melding staat open, met naam en nummer van wie appte.
  await expect(m.getByText(/Melder: Lotte · \+3167/)).toBeVisible({ timeout: 10_000 });
  const afwijking = python(`
import sys, json
from sak_api.db import pool
with pool().connection() as c:
    r = c.execute("select gebruikt is not null as g, afwijking from sak.ai_voorstel where gesprek_id = %s", (sys.argv[1],)).fetchone()
print(json.dumps([r["g"], r["afwijking"]]))`, gid);
  expect(JSON.parse(afwijking)).toEqual([true, { plek: { voorstel: 'onbekend', gekozen: 'Dakterras' } }]);
  python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    c.execute("update sak.ai_project set voorstellen = false where project_id = %s", (sys.argv[1],))`, pid);
  expect(fouten).toEqual([]);
});
