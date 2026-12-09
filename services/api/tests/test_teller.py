"""Tellingen vanaf de telefoon van het deurteam (Boaz, 09-12-2026): in en uit op
één telefoon, of gesplitst (de een telt in, de ander uit)."""
import os

import pytest

from test_opdrachten import opzet, _project  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def test_tellers_samen_maken_binnen_en_splitsen_kan(opzet):
    from sak_api.db import pool
    pid = _project(opzet)
    with pool().connection() as con:   # eigen project-stand: oude tellingen van andere tests weg uit de som
        con.execute("alter table sak.telling disable trigger telling_append_only")
        con.execute("delete from sak.telling where project_id = %s", (pid,))
        con.execute("alter table sak.telling enable trigger telling_append_only")
    jan, eva, tl = opzet["jan"], opzet["eva"], opzet["tl"]
    # Jan telt aan de hoofdingang in én uit op één telefoon.
    r = jan.post("/api/mobiel/telling", json={"teller": "Hoofdingang", "totaalIn": 40, "totaalUit": 5})
    assert r.status_code == 200, r.text
    assert r.json()["telling"]["binnen"] == 35
    # Achteringang gesplitst: Eva telt alleen in, Sanne alleen uit.
    eva.post("/api/mobiel/telling", json={"teller": "Achter (in)", "totaalIn": 20, "totaalUit": 0})
    t = tl.post("/api/mobiel/telling", json={"teller": "Achter (uit)", "totaalIn": 0, "totaalUit": 8}).json()["telling"]
    assert (t["in"], t["uit"], t["binnen"]) == (60, 13, 47)
    assert {x["ingang"]: (x["in"], x["uit"]) for x in t["ingangen"]} == {
        "Hoofdingang": (40, 5), "Achter (in)": (20, 0), "Achter (uit)": (0, 8)}
    # Het dashboard van de meldkamer ziet hetzelfde, meteen.
    d = opzet["mk"].get(f"/api/sak/dashboard/{pid}").json()["telling"]
    assert d["binnen"] == 47 and len(d["ingangen"]) == 3
    # Een teller telt op: lager wordt geweigerd, per teller (niet over tellers heen).
    r = jan.post("/api/mobiel/telling", json={"teller": "Hoofdingang", "totaalIn": 39, "totaalUit": 5})
    assert r.status_code == 409 and "Hoofdingang" in r.json()["detail"]["fout"]
    assert jan.post("/api/mobiel/telling", json={"teller": "Hoofdingang", "totaalIn": 45, "totaalUit": 6}).status_code == 200
    # Dezelfde stand nog eens (wachtrij die opnieuw verstuurt): geen extra regel.
    jan.post("/api/mobiel/telling", json={"teller": "Hoofdingang", "totaalIn": 45, "totaalUit": 6})
    with pool().connection() as con:
        n = con.execute("select count(*) as n from sak.telling where project_id = %s and ingang = 'Hoofdingang'", (pid,)).fetchone()["n"]
    assert n == 2
    # Het rapport en het klantrapport rekenen binnen over alle tellers samen.
    rap = opzet["mk"].get(f"/api/sak/rapport/{pid}").json()["tellingen"]
    assert rap[-1]["binnen"] == 51 and rap[-1]["teller"] == "Hoofdingang"
    assert opzet["mk"].get(f"/api/sak/klantrapport/{pid}").json()["samenvatting"]["piekBinnen"]["aantal"] == 55   # na "Achter (in)", vóór "Achter (uit)"
    # De telefoon haalt de stand op; zonder naam geen telling; de meldkamer-route bestaat nog.
    assert jan.get("/api/mobiel/telling").json()["telling"]["binnen"] == 51
    assert jan.post("/api/mobiel/telling", json={"teller": " ", "totaalIn": 1, "totaalUit": 0}).status_code == 422
    assert opzet["mk"].post("/api/sak/telling", json={"project": pid, "totaalIn": 10, "totaalUit": 0}).json()["binnen"] == 61
