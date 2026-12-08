"""Generale repetitie: het oefenscenario (pilot, 08-12-2026)."""
import os

import pytest

from test_opdrachten import _project, opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_oefening_stuurt_op_tijd_meldingen_en_nooit_dubbel(opzet):
    from sak_api import oefening
    from sak_api.db import pool
    mk, pid = opzet["mk"], _project(opzet)
    mk.post(f"/api/sak/beheer/{pid}/oefening/stoppen")
    assert opzet["jan"].post(f"/api/sak/beheer/{pid}/oefening", json={"duur": 10}).status_code == 403
    r = mk.post(f"/api/sak/beheer/{pid}/oefening", json={"duur": 10})
    assert r.status_code == 200, r.text
    o = r.json()["oefening"]
    assert o["loopt"] and len(o["stappen"]) == 7 and all(s["verstuurd"] is None for s in o["stappen"])
    # Twee keer dezelfde plek voor de onveilige situatie: dat wordt een terugkerend knelpunt.
    onv = [s["locatie"] for s in o["stappen"] if s["soort"] == "Onveilige situatie"]
    assert len(onv) == 2 and onv[0] == onv[1]
    assert mk.post(f"/api/sak/beheer/{pid}/oefening", json={"duur": 10}).status_code == 409
    # De eerste drie zijn aan de beurt.
    with pool().connection() as con:
        con.execute("update sak.oefen_stap set tijd = now() - interval '1 second'"
                    " where id in (select id from sak.oefen_stap where oefening_id = %s order by tijd limit 3)", (o["id"],))
    assert oefening.versturen() == 3
    assert oefening.versturen() == 0          # nooit dubbel
    lijst = mk.get(f"/api/sak/meldingen?project={pid}").json()["meldingen"]
    oefen = [m for m in lijst if "OEFENING" in m["tekst"]]
    assert len(oefen) >= 3 and all(m["bron"] == "publiek" for m in oefen)
    st = mk.get(f"/api/sak/beheer/{pid}/oefening").json()["oefening"]
    assert sum(1 for s in st["stappen"] if s["melding"]) == 3
    # Stoppen: de rest komt niet meer.
    assert mk.post(f"/api/sak/beheer/{pid}/oefening/stoppen").json()["oefening"]["loopt"] is False
    with pool().connection() as con:
        con.execute("update sak.oefen_stap set tijd = now() - interval '1 second' where oefening_id = %s", (o["id"],))
    assert oefening.versturen() == 0
