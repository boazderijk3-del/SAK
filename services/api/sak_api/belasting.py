"""Belastingtest: zoveel telefoons tegelijk als op een drukke avond.

    DATABASE_URL=... python -m sak_api.belasting --url http://localhost:8000 --telefoons 80 --duur 60

Alleen voor een test- of oefenomgeving: de test maakt een eigen opdrachtgever
"Belastingtest" met een eigen project, en zet daar de telefoons in. Hij heeft
de database nodig om die rollen te geven (dat doet anders de centralist).

Elke telefoon doet wat de app doet: meldt zich aan met de dienstcode, houdt
de live stroom open, haalt bij een seintje op wat de app ophaalt, bevestigt
elke opdracht die binnenkomt, drukt één keer op de groene hulpknop en stuurt
twee berichten. De meldkamer zet elke 2 s een opdracht uit of stuurt een
bericht aan iedereen, en er komen publieke meldingen binnen. Aan het eind:
  - hoeveel verzoeken mislukten (moet 0 zijn),
  - de langste stilte op een stroom (moet onder de 25 s van de app blijven),
  - hoe snel verzoeken waren (mediaan en 95e percentiel),
  - of elke uitgezette opdracht op de goede telefoon aankwam,
  - hoeveel databaseverbindingen er hoogstens open stonden.
GOED betekent: geen fouten, alles aangekomen, 95% van de verzoeken binnen 2 s.
"""
import argparse
import asyncio
import json
import random
import secrets
import statistics
import time
import uuid

import httpx
import psycopg

from .db import database_url

PAD = {"stand": "/api/mobiel/opdrachten", "materiaal": "/api/mobiel/materiaal", "hulp": "/api/mobiel/hulp",
       "uitvragen": "/api/mobiel/uitvragen", "berichten": "/api/mobiel/berichten"}
OPHALEN_BIJ_OPDRACHT = ["/api/mobiel/opdrachten", "/api/mobiel/materiaal", "/api/mobiel/hulp",
                        "/api/mobiel/uitvragen", "/api/mobiel/berichten"]


class Meting:
    def __init__(self):
        self.tijden: list[float] = []
        self.fouten: dict[str, int] = {}
        self.stiltes: list[float] = []
        self.seintjes = 0
        self.uitgezet: dict[str, float] = {}   # opdracht -> moment van uitzetten
        self.ontvangen: list[float] = []
        self.per_pad: dict[str, list[float]] = {}

    def fout(self, wat: str):
        self.fouten[wat] = self.fouten.get(wat, 0) + 1


def _klaarzetten(n: int) -> tuple[str, str]:
    """Opdrachtgever, project en open dienstcode; geeft (project_id, code)."""
    with psycopg.connect(database_url(), autocommit=True) as con:
        oid = con.execute("select id from ssot.opdrachtgever where naam = 'Belastingtest'").fetchone()
        if oid is None:
            oid = con.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Belastingtest', %s, 'beheer')"
                              " returning id", (uuid.uuid4(), "belasting-" + secrets.token_hex(3))).fetchone()
        pid = con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s) returning id",
                          (uuid.uuid4(), oid[0], "b-" + secrets.token_hex(4), "Belasting " + time.strftime("%H:%M:%S"))).fetchone()[0]
        code = secrets.token_hex(3).upper()
        con.execute("insert into sak.toegang (project_id, code, open) values (%s, %s, true)", (pid, code))
    return str(pid), code


def _rollen_geven(pid: str) -> None:
    with psycopg.connect(database_url(), autocommit=True) as con:
        con.execute("update sak.personeel set rol = 'Beveiliger' where project_id = %s and rol is null", (pid,))


def _verbindingen() -> int:
    with psycopg.connect(database_url(), autocommit=True) as con:
        return con.execute("select count(*) from pg_stat_activity where datname = current_database()").fetchone()[0]


async def _vraag(c: httpx.AsyncClient, m: Meting, methode: str, pad: str, **kw):
    t = time.monotonic()
    try:
        try:
            r = await c.request(methode, pad, **kw)
        except httpx.RemoteProtocolError:
            # De server sloot een keep-alive-verbinding net toen hij hergebruikt
            # werd; een browser probeert een GET dan vanzelf opnieuw. Wij ook.
            if methode != "GET":
                raise
            r = await c.request(methode, pad, **kw)
        verstreken = time.monotonic() - t
        m.tijden.append(verstreken)
        m.per_pad.setdefault(f"{methode} {pad.split('?')[0]}", []).append(verstreken)
        if r.status_code >= 400:
            m.fout(f"{methode} {pad.split('?')[0]} {r.status_code}")
        return r
    except httpx.HTTPError as e:
        m.fout(f"{methode} {pad.split('?')[0]} {type(e).__name__}")
        return None


async def telefoon(i: int, url: str, code: str, klaar: asyncio.Event, eind: float, m: Meting, aangemeld: list):
    async with httpx.AsyncClient(base_url=url, timeout=30, headers={"x-forwarded-for": f"10.7.{i // 250}.{i % 250}"}) as c:
        r = await _vraag(c, m, "POST", f"/api/inchecken/{code}/aanmelden",
                         json={"naam": f"Belasting {i:03d} {secrets.token_hex(2)}", "pincode": "13579"})
        if r is None or r.status_code != 200:
            return
        aangemeld.append(i)
        await klaar.wait()

        bezig = asyncio.Event()

        # Zoals de app (Mobiel.tsx): seintjes 300 ms bundelen, alleen ophalen wat veranderde.
        wachtend: set[str] = set()
        gezien: set[str] = set()
        bundel: list = [None, False]

        def wat_bij(soort: str, data: str) -> str:
            try:
                d = json.loads(data)
            except ValueError:
                d = {}
            if soort == "bericht":
                return "berichten"
            if soort != "opdracht" or not isinstance(d, dict):
                return "alles"
            for sleutel, wat in (("hulp", "hulp"), ("materiaal", "materiaal"), ("uitvraag", "uitvragen"), ("toegewezen", "stand")):
                if sleutel in d:
                    return wat
            return "alles"

        async def ophalen(wacht: float):
            await asyncio.sleep(wacht)
            w = set(wachtend)
            wachtend.clear()
            bundel[0] = None
            paden = OPHALEN_BIJ_OPDRACHT if "alles" in w else [PAD[x] for x in w]
            antwoorden = await asyncio.gather(*(_vraag(c, m, "GET", p) for p in paden))
            for pad, r in zip(paden, antwoorden):
                if pad == "/api/mobiel/opdrachten" and r is not None and r.status_code == 200:
                    for o in r.json().get("opdrachten", []):
                        if o.get("status") == "Uitgezet" and o["id"] not in gezien:
                            gezien.add(o["id"])
                            m.ontvangen.append(time.monotonic())
                            await _vraag(c, m, "POST", f"/api/mobiel/opdrachten/{o['id']}/status", json={"status": "Ontvangen"})

        async def luister():
            laatst = time.monotonic()
            try:
                async with c.stream("GET", "/api/mobiel/stroom", timeout=httpx.Timeout(30, read=40)) as s:
                    soort = None
                    async for regel in s.aiter_lines():
                        nu = time.monotonic()
                        if regel.startswith("event: "):
                            m.stiltes.append(nu - laatst)
                            laatst = nu
                            soort = regel[7:]
                        elif regel.startswith("data: ") and soort in ("opdracht", "bericht", "hallo"):
                            m.seintjes += 1
                            wachtend.add(wat_bij(soort, regel[6:]))
                            if bundel[0] is None:
                                # zoals de app: na OPNIEUW verbinden een willekeurig stukje van 2 s
                                opnieuw = soort == "hallo" and bundel[1]
                                bundel[1] = bundel[1] or soort == "hallo"
                                bundel[0] = asyncio.create_task(ophalen(0.3 + (random.random() * 2 if opnieuw else 0)))
                        if nu > eind:
                            break
            except httpx.HTTPError as e:
                if time.monotonic() < eind:
                    m.fout(f"stroom {type(e).__name__}")
            bezig.set()

        luisteraar = asyncio.create_task(luister())
        # Elke telefoon één keer de groene knop en twee berichten, verspreid.
        duur = eind - time.monotonic()
        acties = sorted(random.uniform(1, duur * 0.8) for _ in range(3))
        start = time.monotonic()
        for k, t in enumerate(acties):
            await asyncio.sleep(max(0, start + t - time.monotonic()))
            if k == 0:
                await _vraag(c, m, "POST", "/api/mobiel/hulp",
                             json={"id": str(uuid.uuid4()), "knop": "groen", "reden": None, "tekst": "belastingtest"})
            else:
                await _vraag(c, m, "POST", "/api/mobiel/berichten",
                             json={"id": str(uuid.uuid4()), "tekst": f"belasting {i} {k}", "antwoordOp": None, "media": []})
        await bezig.wait()
        luisteraar.cancel()


def _meldkamer_actie(pid: str, k: int) -> str | None:
    """Doet wat de centralist doet, rechtstreeks in de database (de triggers
    sturen dezelfde seintjes als via de API). Geeft het opdracht-id terug."""
    with psycopg.connect(database_url(), autocommit=True) as con:
        oid_ = con.execute("select opdrachtgever_id from ssot.project where id = %s", (pid,)).fetchone()[0]
        centralist = con.execute("select id from auth.gebruiker where rollen->>'sak' in ('beheerder', 'centralist')"
                                 " order by aangemaakt limit 1").fetchone()
        if centralist is None:
            centralist = con.execute(
                "insert into auth.gebruiker (id, naam, email, wachtwoord_hash, rollen) values (%s, 'Belasting centralist', %s,"
                " '!', '{\"sak\": \"centralist\"}') returning id",
                (uuid.uuid4(), f"belasting-{secrets.token_hex(4)}@voorbeeld.invalid")).fetchone()
        if k % 4 == 3:
            con.execute("insert into sak.bericht (id, project_id, van, van_meldkamer, aan, tekst)"
                        " values (%s, %s, %s, true, 'iedereen', %s)", (uuid.uuid4(), pid, centralist[0], f"belasting omroep {k}"))
            return None
        wie = con.execute("select gebruiker_id from sak.personeel where project_id = %s and rol is not null"
                          " order by random() limit 1", (pid,)).fetchone()
        if wie is None:
            return None
        mid, opd = uuid.uuid4(), uuid.uuid4()
        con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, type, prioriteit, locatie, tekst)"
                    " values (%s, %s, %s, now(), 'medewerker', 'Taak', 'P3', 'Belasting', 'BELASTINGTEST')", (mid, oid_, pid))
        con.execute("insert into sak.opdracht (id, melding_id, project_id, titel, toegewezen, uitgezet_door)"
                    " values (%s, %s, %s, %s, %s, %s)", (opd, mid, pid, f"Belasting {k}", [wie[0]], centralist[0]))
        return str(opd)


async def meldkamer_lus(pid: str, eind: float, elke: float, m: Meting):
    k = 0
    while time.monotonic() < eind - 5:
        opd = await asyncio.to_thread(_meldkamer_actie, pid, k)
        if opd:
            m.uitgezet[opd] = time.monotonic()
        k += 1
        await asyncio.sleep(elke)


async def publiek(url: str, aantal: int, eind: float, m: Meting):
    """Bezoekers die via de meldpagina van Minerva melden (gaat naar de meldkamer)."""
    async with httpx.AsyncClient(base_url=url, timeout=30) as c:
        for k in range(aantal):
            await asyncio.sleep(max(0.1, (eind - time.monotonic()) / (aantal - k + 1)))
            await _vraag(c, m, "POST", "/api/publiek/minerva/sine-regno/melding",
                         headers={"x-forwarded-for": f"10.8.{k // 250}.{k % 250}"},
                         json={"id": str(uuid.uuid4()), "sub": "Onwel", "plaats": "club", "locatie": "Belasting",
                               "tekst": "BELASTINGTEST", "contact": {"anon": True}})


async def hoofd(url: str, n: int, duur: int, meldingen: int, elke: float) -> int:
    pid, code = _klaarzetten(n)
    m = Meting()
    klaar = asyncio.Event()
    aangemeld: list = []
    eind = time.monotonic() + 15 + duur
    taken = [asyncio.create_task(telefoon(i, url, code, klaar, eind, m, aangemeld)) for i in range(n)]
    while len(aangemeld) + sum(1 for t in taken if t.done()) < n and time.monotonic() < eind - duur:
        await asyncio.sleep(0.2)
    _rollen_geven(pid)
    print(f"{len(aangemeld)} van {n} telefoons aangemeld; {duur} s belasting", flush=True)
    m.tijden.clear()
    m.per_pad.clear()
    klaar.set()

    hoogste = 0

    async def tel():
        nonlocal hoogste
        while time.monotonic() < eind:
            hoogste = max(hoogste, await asyncio.to_thread(_verbindingen))
            await asyncio.sleep(1)

    await asyncio.gather(*taken, publiek(url, meldingen, eind, m), meldkamer_lus(pid, eind, elke, m), tel())

    tijden = sorted(m.tijden)
    p95 = tijden[int(len(tijden) * 0.95)] if tijden else 0
    print(f"verzoeken:   {len(tijden)}  mediaan {statistics.median(tijden) * 1000:.0f} ms  "
          f"p95 {p95 * 1000:.0f} ms  langste {tijden[-1] * 1000 if tijden else 0:.0f} ms")
    for pad, t in sorted(m.per_pad.items(), key=lambda x: -statistics.median(x[1]))[:6]:
        t = sorted(t)
        print(f"   {pad:<44} {len(t):>5}x  mediaan {statistics.median(t) * 1000:.0f} ms  p95 {t[int(len(t) * 0.95)] * 1000:.0f} ms")
    print(f"seintjes:    {m.seintjes} via de stromen")
    print(f"opdrachten:  {len(m.uitgezet)} uitgezet, {len(m.ontvangen)} op een telefoon aangekomen en bevestigd")
    print(f"stilte:      langste {max(m.stiltes, default=0):.1f} s tussen twee berichten op een stroom (grens 25 s)")
    print(f"database:    hoogstens {hoogste} verbindingen tegelijk")
    print(f"fouten:      {sum(m.fouten.values())}  {m.fouten or ''}")
    goed = (not m.fouten and max(m.stiltes, default=0) < 25 and len(aangemeld) == n
            and m.uitgezet and len(m.ontvangen) == len(m.uitgezet) and p95 < 2)
    print("UITSLAG:", "GOED" if goed else "NIET GOED")
    return 0 if goed else 1


def main(argv=None) -> int:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--url", default="http://localhost:8000")
    a.add_argument("--telefoons", type=int, default=80)
    a.add_argument("--duur", type=int, default=60, help="seconden belasting na het aanmelden")
    a.add_argument("--meldingen", type=int, default=20, help="publieke meldingen tijdens de test")
    a.add_argument("--elke", type=float, default=2, help="elke zoveel seconden zet de meldkamer iets uit")
    args = a.parse_args(argv)
    return asyncio.run(hoofd(args.url, args.telefoons, args.duur, args.meldingen, args.elke))


if __name__ == "__main__":
    raise SystemExit(main())
