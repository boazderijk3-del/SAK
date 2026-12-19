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

// Boaz 18-12-2026: "zodat ik kan laten zien dat er voorstelmeldingen worden gedaan vanuit
// whatsapp", en ook bij de meldingen van de meldpagina's. Goud bovenaan de meldingenlijst.
test('meldkamer · AI-voorstellen bovenaan de lijst: WhatsApp met één klik een melding, meldpagina overnemen', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const naam = `Strookfeest ${Date.now()}`;
  const [pid, gid, mid] = python(`
import sys, uuid, json
from sak_api.db import pool
oid, pid, gid, mid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Strookclub', %s, 'beheer')", (oid, 's-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.ai_project (project_id, voorstellen) values (%s, true)", (pid,))
    c.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, laatst_in) values (%s, %s, 'whatsapp', %s, 'Noor', now())", (gid, pid, '3166' + str(gid.int)[:7]))
    c.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status, tijd) values (%s, %s, 'in', 'gast valt flauw bij de garderobe', 'ontvangen', now() - interval '10 seconds')", (uuid.uuid4(), gid))
    c.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit, locatie, tekst, contact, verifieerbaar, kanaal)"
              " values (%s, %s, %s, now(), 'publiek', 'anders', 'Overig', 'P3', 'ergens binnen', '[Iets anders] jongen ligt op de grond bij de bar', %s, true, 'website')",
              (mid, oid, pid, json.dumps({"anon": False, "naam": "Sem", "telefoon": "0611112222"})))
print(pid); print(gid); print(mid)`, naam).split('\n');

  const c = maakAccount('Cora Centralist', 'centralist');
  await inloggen(page, c, `/sak/meldkamer?project=${pid}`);
  const strook = page.locator('[data-ai-strook="aan"]');
  await expect(strook).toBeVisible();

  // De lus maakt de voorstellen (hier met een nep-model).
  python(`
import sys
from sak_api import ai_voorstel, taalmodel as tm
from sak_api.db import pool
def nep(soort, plek, prio, tekst):
    class Nep:
        naam = "claude-haiku-5-5"
        def vraag(self, s, i, schema):
            return tm.Antwoord({"indeling": "melding", "soort": soort, "plek": "onbekend", "plek_detail": plek, "prioriteit": prio,
                "samenvatting": tekst, "ontbreekt": [], "vervolgvraag": "", "dubbel": "geen", "dubbel_reden": "",
                "citaten": {"soort": "flauw", "plek": plek, "prioriteit": "flauw"}}, seconden=0.8)
    return Nep()
gid, mid = sys.argv[1], sys.argv[2]
for _ in range(5):
    with pool().connection() as c:
        c.execute("delete from sak.ai_voorstel where (gesprek_id = %s or melding_id = %s) and stand <> 'klaar'", (gid, mid))
        r = c.execute("select gs.id, gs.project_id, gs.naam, gs.ingedeeld, (select max(tijd) from sak.gesprek_bericht b where b.gesprek_id = gs.id) as tot"
                      " from sak.gesprek gs where gs.id = %s", (gid,)).fetchone()
        m = c.execute("select id, project_id, tijd, tekst, locatie, plaats, contact from sak.melding where id = %s", (mid,)).fetchone()
        klaar = {x["bron"] for x in c.execute("select bron from sak.ai_voorstel where stand = 'klaar' and (gesprek_id = %s or melding_id = %s)", (gid, mid)).fetchall()}
    if "whatsapp" not in klaar:
        ai_voorstel.maak_voorstel(r, maker=lambda: nep("p-Onwel", "garderobe", "P1", "Gast flauwgevallen bij de garderobe"))
    if "meldpagina" not in klaar:
        ai_voorstel.maak_voorstel_melding(m, maker=lambda: nep("p-Onwel", "bij de bar", "P1", "Jongen ligt op de grond bij de bar"))
    if len(klaar) == 2:
        break`, gid, mid);

  const wa = strook.locator('[data-ai-bron="whatsapp"]');
  const mp = strook.locator('[data-ai-bron="meldpagina"]');
  await expect(wa).toContainText('WhatsApp · Noor', { timeout: 10_000 });
  await expect(wa).toContainText('Iemand is onwel');
  await expect(wa).toContainText('garderobe');
  await expect(mp).toContainText('Meldpagina · M-');
  await expect(mp).toContainText('Jongen ligt op de grond bij de bar');
  await page.screenshot({ path: 'test-results/meldkamer-ai-strook.png' });

  // WhatsApp: één klik, en de melding staat open met naam en nummer.
  await wa.getByRole('button', { name: 'Maak melding' }).click();
  await expect(page.getByText(/Melder: Noor · \+3166/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Melding gedaan')).toBeVisible();
  await expect(wa).toHaveCount(0);

  // Meldpagina: in het detail staat het voorstel; overnemen zet soort, plek en prioriteit.
  await mp.getByRole('button', { name: 'Bekijk melding' }).click();
  const kaart = page.locator('[data-ai-voorstel="klaar"]');
  await expect(kaart).toContainText('Iemand is onwel');
  // Ter plekke aanpassen (Boaz 18-12-2026): P2 in plaats van P1, en een eigen plek.
  await kaart.getByRole('button', { name: 'Pas aan' }).click();
  await expect(kaart.getByLabel('Soort')).toHaveValue('p-Onwel');
  await kaart.getByRole('group', { name: 'Prioriteit' }).getByRole('button', { name: 'P2' }).click();
  await kaart.getByLabel('Plek').fill('Bar beneden');
  await page.screenshot({ path: 'test-results/meldkamer-ai-aanpassen.png' });
  await kaart.getByRole('button', { name: 'Neem over' }).click();
  await expect(kaart).toContainText('overgenomen');
  await expect(page.getByText('Prioriteit P3 → P2')).toBeVisible();
  await expect(page.getByText('Plek gewijzigd')).toBeVisible();
  await expect(page.getByText(/uit het AI-voorstel/).first()).toBeVisible();
  await expect(strook).toContainText('geen open voorstellen');

  python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    c.execute("update sak.ai_project set voorstellen = false where project_id = %s", (sys.argv[1],))`, pid);
  expect(fouten).toEqual([]);
});

// Boaz 18-12-2026: "die voorstel-meldingen moeten natuurlijk dan ook in de mobiele meldkamer terecht komen."
test('mobiele meldkamer · AI-voorstel bovenaan, met één tik een melding, en valse melding', async ({ browser }) => {
  const fouten: string[] = [];
  const naam = `Mobielfeest ${Date.now()}`;
  const [pid, g1, g2] = python(`
import sys, uuid
from sak_api.db import pool
from sak_api import ai_voorstel, taalmodel as tm
oid, pid, g1, g2 = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Mobielclub', %s, 'beheer')", (oid, 'm-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.ai_project (project_id, voorstellen) values (%s, true)", (pid,))
    for g, wie, tekst in ((g1, 'Ilse', 'iemand onwel bij de kassa'), (g2, 'Grapjas', 'er staat een olifant op het podium')):
        c.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, naam, laatst_in) values (%s, %s, 'whatsapp', %s, %s, now())", (g, pid, '3165' + str(g.int)[:7], wie))
        c.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status, tijd) values (%s, %s, 'in', %s, 'ontvangen', now() - interval '10 seconds')", (uuid.uuid4(), g, tekst))
class Nep:
    naam = "claude-haiku-5-5"
    def vraag(self, s, i, schema):
        if "olifant" in i:      # de AI ziet geen melding: ook dat staat in de strook (Boaz 19-12)
            return tm.Antwoord({"indeling": "bericht", "soort": "geen", "plek": "onbekend", "plek_detail": "", "prioriteit": "P3",
                "samenvatting": "Grap over een olifant", "ontbreekt": [], "vervolgvraag": "", "dubbel": "geen", "dubbel_reden": "",
                "citaten": {"soort": "", "plek": "", "prioriteit": ""}}, seconden=0.5)
        return tm.Antwoord({"indeling": "melding", "soort": "p-Onwel", "plek": "onbekend", "plek_detail": "kassa", "prioriteit": "P1",
            "samenvatting": "Iemand onwel bij de kassa", "ontbreekt": [], "vervolgvraag": "", "dubbel": "geen", "dubbel_reden": "",
            "citaten": {"soort": "onwel", "plek": "kassa", "prioriteit": "onwel"}}, seconden=0.5)
for g in (g1, g2):
    for _ in range(5):
        with pool().connection() as c:
            c.execute("delete from sak.ai_voorstel where gesprek_id = %s and stand <> 'klaar'", (g,))
            r = c.execute("select gs.id, gs.project_id, gs.naam, gs.ingedeeld, (select max(tijd) from sak.gesprek_bericht b where b.gesprek_id = gs.id) as tot"
                          " from sak.gesprek gs where gs.id = %s", (g,)).fetchone()
            klaar = c.execute("select 1 from sak.ai_voorstel where gesprek_id = %s and stand = 'klaar'", (g,)).fetchone()
        if klaar or ai_voorstel.maak_voorstel(r, maker=lambda: Nep()) == "klaar":
            break
print(pid); print(g1); print(g2)`, naam).split('\n');

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => fouten.push(e.message));
  const c = maakAccount('Mo Centralist', 'centralist');
  await inloggen(page, c, `/sak/meldkamer/mobiel?project=${pid}`);
  const strook = page.locator('[data-ai-strook="aan"]');
  const grap = strook.locator(`[data-ai-open]`, { hasText: 'Grapjas' });
  await expect(grap).toBeVisible({ timeout: 10_000 });
  await expect(grap).toContainText('geen melding');
  await expect(grap.getByRole('button', { name: 'Toch melding' })).toBeVisible();
  await page.screenshot({ path: 'test-results/mobiel-ai-geen-melding.png' });
  await grap.getByRole('button', { name: 'Valse melding' }).click();
  await expect(grap).toHaveCount(0);
  const echt = strook.locator(`[data-ai-open]`, { hasText: 'Ilse' });
  await expect(echt).toContainText('Iemand is onwel');
  await page.screenshot({ path: 'test-results/mobiel-ai-voorstel.png' });
  await echt.getByRole('button', { name: 'Maak melding' }).click();
  await expect(page.getByText(/Melder: Ilse/)).toBeVisible({ timeout: 10_000 });
  const reden = python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    print(c.execute("select genegeerd_reden from sak.ai_voorstel where gesprek_id = %s", (sys.argv[1],)).fetchone()["genegeerd_reden"])
    c.execute("update sak.ai_project set voorstellen = false where project_id = %s", (sys.argv[2],))`, g2, pid);
  expect(reden).toBe('vals');
  expect(fouten).toEqual([]);
});
