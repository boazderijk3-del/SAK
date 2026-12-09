"""Eén luisteraar voor alle stromen: 80 open stromen kosten één
databaseverbinding, niet 80, en elke stroom krijgt elke melding."""
import asyncio

import psycopg

from sak_api import meldkamer, omroep as omroep_mod
from sak_api.db import database_url
from sak_api.omroep import omroep, stroom


class Verzoek:
    def __init__(self):
        self.weg = False

    async def is_disconnected(self):
        return self.weg


async def _luisteraars(con) -> int:
    r = await (await con.execute("select count(*) from pg_stat_activity where application_name = 'sak-omroep'")).fetchone()
    return r[0]


def test_tachtig_stromen_een_verbinding_en_iedereen_krijgt_het(app_schoon, monkeypatch):
    monkeypatch.setattr(meldkamer, "HARTSLAG", 0.5)

    async def scenario():
        verzoeken = [Verzoek() for _ in range(80)]
        its = [stroom(v, ("melding", "bericht"), 0.5).__aiter__() for v in verzoeken]
        for it in its:
            assert "hallo" in await it.__anext__()
        assert omroep.aantal() == 80
        assert omroep.verbindingen == 1

        con = await psycopg.AsyncConnection.connect(database_url(), autocommit=True)
        assert await _luisteraars(con) == 1  # ook volgens Postgres zelf
        await con.execute("select pg_notify('melding', '{\"id\":\"proef\"}')")
        await con.execute("select pg_notify('opdracht', '{\"id\":\"niet-voor-de-meldkamer\"}')")

        async def tot_proef(it):
            while True:
                regel = await asyncio.wait_for(it.__anext__(), 3)
                assert "niet-voor-de-meldkamer" not in regel
                if "proef" in regel:
                    return True

        assert all(await asyncio.gather(*(tot_proef(it) for it in its)))
        for v in verzoeken:
            v.weg = True
        for it in its:
            await it.aclose()
        await con.close()
        assert omroep.aantal() == 0

    asyncio.run(scenario())


def test_valt_de_luisteraar_weg_dan_stopt_de_hartslag_en_komt_hallo_terug(app_schoon, monkeypatch):
    """Een storing ziet er nooit uit als leegte: zonder luisteraar geen
    hartslag, zodat het scherm 'verbinding kwijt' toont; daarna 'hallo' zodat
    het alles opnieuw ophaalt."""
    monkeypatch.setattr(omroep_mod, "CONTROLE", 0.2)

    async def scenario():
        v = Verzoek()
        it = stroom(v, ("melding",), 0.3).__aiter__()
        assert "hallo" in await it.__anext__()
        assert "hartslag" in await asyncio.wait_for(it.__anext__(), 2)

        # Verbreek de luisterverbinding van buitenaf, zoals een database-herstart.
        beheer = await psycopg.AsyncConnection.connect(database_url(), autocommit=True)
        await beheer.execute("select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'sak-omroep'")
        regels = []
        while True:
            regel = await asyncio.wait_for(it.__anext__(), 5)
            regels.append(regel.split("\n")[0])
            if "hallo" in regel:
                break
        # Tussen de breuk en het herstel hooguit één hartslag (die al onderweg was).
        assert regels.count("event: hartslag") <= 1, regels
        assert "hartslag" in await asyncio.wait_for(it.__anext__(), 2)
        v.weg = True
        await it.aclose()
        await beheer.close()

    asyncio.run(scenario())


def test_een_seintje_gaat_alleen_naar_wie_het_aangaat():
    """Belastingtest 09-12-2026: elke telefoon kreeg elk seintje en haalde dan
    vijf lijsten op. Nu filtert de stroom; bij twijfel gaat het seintje wél door."""
    import json
    from sak_api.opdrachten import voor_telefoon

    ik, ander, p, q, grp = "ik", "ander", "p1", "p2", "g1"
    plekken = [{"project_id": p, "rol": "Beveiliger", "groep_id": grp}]
    tl = [{"project_id": p, "rol": "Teamleider", "groep_id": grp}]

    def mag(kanaal, d, wie=plekken):
        return voor_telefoon(ik, wie, kanaal, json.dumps(d))

    # berichten
    assert mag("bericht", {"project": p, "aan": "iedereen", "van": ander})
    assert not mag("bericht", {"project": q, "aan": "iedereen", "van": ander})
    assert mag("bericht", {"project": p, "aan": "persoon", "aan_id": ik, "van": ander})
    assert not mag("bericht", {"project": p, "aan": "persoon", "aan_id": ander, "van": ander})
    assert mag("bericht", {"project": p, "aan": "groep", "aan_id": grp, "van": ander})
    assert not mag("bericht", {"project": p, "aan": "groep", "aan_id": "g2", "van": ander})
    assert not mag("bericht", {"project": p, "aan": "meldkamer", "van": ander})
    assert mag("bericht", {"project": p, "aan": "meldkamer", "van": ik})
    # opdrachten: ook wie hem kwijtraakt, en de teamleider
    assert mag("opdracht", {"id": "o", "project": p, "toegewezen": [ik], "was": None, "doorgezet_naar": None})
    assert mag("opdracht", {"id": "o", "project": p, "toegewezen": [ander], "was": [ik], "doorgezet_naar": None})
    assert mag("opdracht", {"id": "o", "project": p, "toegewezen": [ander], "was": None, "doorgezet_naar": ik})
    assert not mag("opdracht", {"id": "o", "project": p, "toegewezen": [ander], "was": [ander], "doorgezet_naar": None})
    assert mag("opdracht", {"id": "o", "project": p, "toegewezen": [ander], "was": None, "doorgezet_naar": None}, tl)
    # hulp, materiaal
    assert mag("opdracht", {"hulp": "h", "project": p, "door": ik})
    assert not mag("opdracht", {"hulp": "h", "project": p, "door": ander})
    assert mag("opdracht", {"hulp": "h", "project": p, "door": ander}, tl)
    assert mag("opdracht", {"materiaal": "m", "aan": ik})
    assert not mag("opdracht", {"materiaal": "m", "aan": ander})
    # onbekend of oud formaat: doorlaten
    assert mag("opdracht", {"uitvraag": "u", "project": p})
    assert mag("opdracht", {"id": "o", "melding": "m"})
    assert voor_telefoon(ik, plekken, "opdracht", "geen json")
