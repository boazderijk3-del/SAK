"""Geheugen in de WhatsApp-gesprekken en de gesprekken in het rapport (Boaz,
15-12-2026): "zolang een gesprek bewaard is of open staat, niet is verwijderd of
het evenement nog loopt moet het gesprek ook blijven bestaan. de whatsapp
gesprekken moeten ook in de rapportages komen."""
import os
import uuid

import pytest

from test_gesprek import _bericht, _webhook, wa  # noqa: F401  (fixture)
from test_opdrachten import _project, opzet  # noqa: F401  (fixture)

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="DATABASE_URL ontbreekt")


def _lijst(o, project=None):
    return o["mk"].get("/api/sak/gesprekken", params={"project": project or _project(o)}).json()["gesprekken"]


def _van(o, nummer):
    return [g for g in _lijst(o) if g["telefoon"] == "…" + nummer[-4:]]


def _status(pid, status):
    from sak_api.db import pool
    with pool().connection() as con:
        con.execute("update ssot.project set status = %s where id = %s", (status, pid))


def test_gesloten_gesprek_blijft_en_gaat_weer_open_met_de_oude_berichten(wa):
    app, mk, nr = wa["mk"].app, wa["mk"], wa["nummer"]
    _webhook(app, _bericht(nr, "Waar is de garderobe?"))
    gs = _van(wa, nr)[0]
    mk.post(f"/api/sak/gesprekken/{gs['id']}/indelen", json={"soort": "bericht"})
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/sluiten").json()["gesloten"]

    # Gesloten is niet weg: het staat nog in de lijst (onderaan), zolang het evenement loopt.
    na = _van(wa, nr)
    assert [g["id"] for g in na] == [gs["id"]] and na[0]["gesloten"]
    lijst = _lijst(wa)
    assert all(g["gesloten"] for g in lijst[lijst.index(na[0]):])        # gesloten onderaan

    # Dezelfde persoon schrijft weer: hetzelfde gesprek gaat open, met wat er al stond.
    _webhook(app, _bericht(nr, "En hoe laat sluit hij?"))
    weer = _van(wa, nr)
    assert [g["id"] for g in weer] == [gs["id"]] and weer[0]["gesloten"] is None and weer[0]["heropend"]
    teksten = [b["tekst"] for b in mk.get(f"/api/sak/gesprekken/{gs['id']}").json()["berichten"] if b["richting"] == "in"]
    assert teksten == ["Waar is de garderobe?", "En hoe laat sluit hij?"]

    # Met de hand weer openen kan ook (om terug te schrijven).
    mk.post(f"/api/sak/gesprekken/{gs['id']}/sluiten")
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "x"}).status_code == 409
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/heropenen").json()["gesloten"] is None
    assert mk.post(f"/api/sak/gesprekken/{gs['id']}/berichten", json={"id": str(uuid.uuid4()), "tekst": "Tot 03:00."}).status_code == 200


def test_verwijderd_is_weg_uit_de_meldkamer_maar_niet_uit_het_rapport(wa):
    app, mk, nr = wa["mk"].app, wa["mk"], wa["nummer"]
    _webhook(app, _bericht(nr, "spam spam"))
    gs = _van(wa, nr)[0]
    r = mk.post(f"/api/sak/gesprekken/{gs['id']}/verwijderen")
    assert r.status_code == 200 and r.json()["verwijderd"]
    assert _van(wa, nr) == []
    # Een nieuw bericht begint een nieuw, leeg gesprek.
    _webhook(app, _bericht(nr, "nieuwe vraag"))
    nieuw = _van(wa, nr)
    assert len(nieuw) == 1 and nieuw[0]["id"] != gs["id"]
    d = mk.get(f"/api/sak/gesprekken/{nieuw[0]['id']}").json()
    assert [b["tekst"] for b in d["berichten"] if b["richting"] == "in"] == ["nieuwe vraag"] and d["eerder"] == []
    # Het rapport is het verslag: daar staat het verwijderde gesprek wel, gemarkeerd.
    rap = mk.get(f"/api/sak/rapport/{_project(wa)}").json()
    oud = next(x for x in rap["gesprekken"] if x["id"] == gs["id"])
    assert oud["verwijderd"] and oud["verwijderdDoor"] and oud["berichten"][0]["tekst"] == "spam spam"

    # Een gesprek bij een melding hoort bij die melding: niet te verwijderen.
    _webhook(app, _bericht(nr, "er ligt iemand op de grond"))
    gid = _van(wa, nr)[0]["id"]
    mk.post(f"/api/sak/gesprekken/{gid}/indelen", json={"soort": "melding", "type": "Onwel", "prioriteit": "P1"})
    assert mk.post(f"/api/sak/gesprekken/{gid}/verwijderen").status_code == 409


def test_na_het_evenement_alleen_bewaarde_gesprekken_en_die_zijn_het_geheugen(wa):
    from sak_api.db import pool
    app, mk, bh, nr, pid = wa["mk"].app, wa["mk"], wa["bh"], wa["nummer"], _project(wa)
    _webhook(app, _bericht(nr, "Ik ben mijn jas kwijt, zwart met bontkraag"))
    bewaard = _van(wa, nr)[0]
    nr2 = nr[:-1] + ("1" if nr[-1] != "1" else "2")
    _webhook(app, _bericht(nr2, "dank jullie"))
    los = _van(wa, nr2)[0]
    assert mk.post(f"/api/sak/gesprekken/{bewaard['id']}/bewaren", json={"aan": True}).json()["bewaard"]
    for g in (bewaard, los):
        mk.post(f"/api/sak/gesprekken/{g['id']}/indelen", json={"soort": "bericht"})
        mk.post(f"/api/sak/gesprekken/{g['id']}/sluiten")

    # Een tweede evenement neemt het WhatsApp-nummer over; het eerste is voorbij.
    nieuw_pid = uuid.uuid4()
    with pool().connection() as con:
        con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) select %s, opdrachtgever_id, %s, 'Volgende avond'"
                    " from ssot.project where id = %s", (nieuw_pid, "volgende-" + uuid.uuid4().hex[:8], pid))
    try:
        assert bh.put("/api/sak/whatsapp", json={"project": str(nieuw_pid)}).status_code == 200
        _status(pid, "Afgerond")
        ids = [g["id"] for g in _lijst(wa, pid)]
        assert bewaard["id"] in ids and los["id"] not in ids          # gesloten + voorbij = weg, bewaard blijft

        # Dezelfde persoon appt op de volgende avond: een nieuw gesprek, met het vorige erbij.
        _webhook(app, _bericht(nr, "Is mijn jas gevonden?"))
        nu = [g for g in _lijst(wa, str(nieuw_pid)) if g["telefoon"] == "…" + nr[-4:]]
        assert len(nu) == 1 and nu[0]["id"] != bewaard["id"]
        d = mk.get(f"/api/sak/gesprekken/{nu[0]['id']}").json()
        assert [e["id"] for e in d["eerder"]] == [bewaard["id"]] and d["eerder"][0]["bewaard"]
        assert "bontkraag" in d["eerder"][0]["berichten"][0]["tekst"]

        # Niet meer bewaren: dan is het (evenement voorbij, gesloten) weg.
        mk.post(f"/api/sak/gesprekken/{bewaard['id']}/bewaren", json={"aan": False})
        assert bewaard["id"] not in [g["id"] for g in _lijst(wa, pid)]
    finally:
        _status(pid, "Actief")
        bh.put("/api/sak/whatsapp", json={"project": pid})


def test_rapport_bevat_de_gesprekken_woord_voor_woord_ook_in_de_tijdlijn_en_als_bestand(wa):
    app, mk, nr, pid = wa["mk"].app, wa["mk"], wa["nummer"], _project(wa)
    k = uuid.uuid4().hex[:6]
    _webhook(app, _bericht(nr, f"vechtpartij bij de bar {k}", naam="Lotte"))
    gid = _van(wa, nr)[0]["id"]
    m = mk.post(f"/api/sak/gesprekken/{gid}/indelen", json={"soort": "melding", "type": "Vechtpartij", "prioriteit": "P1"}).json()["melding"]
    mk.post(f"/api/sak/gesprekken/{gid}/berichten", json={"id": str(uuid.uuid4()), "tekst": f"we komen eraan {k}"})

    d = mk.get(f"/api/sak/rapport/{pid}").json()
    gs = next(x for x in d["gesprekken"] if x["id"] == gid)
    assert (gs["kanaal"], gs["melding"], gs["naam"], gs["telefoon"]) == ("whatsapp", m["nummer"], "Lotte", "…" + nr[-4:])
    assert [(b["richting"], b["tekst"]) for b in gs["berichten"] if not b["automatisch"]] == [("in", f"vechtpartij bij de bar {k}"), ("uit", f"we komen eraan {k}")]
    assert nr not in str(d["gesprekken"])                               # alleen de laatste cijfers
    wat = [t["wat"] for t in d["tijdlijn"]]
    assert f"WhatsApp ({m['nummer']}): vechtpartij bij de bar {k}" in wat
    assert f"WhatsApp aan Lotte …{nr[-4:]} ({m['nummer']}): we komen eraan {k}" in wat

    csv = mk.get(f"/api/sak/rapport/{pid}/gesprekken.csv")
    assert csv.status_code == 200 and f"vechtpartij bij de bar {k}" in csv.text and m["nummer"] in csv.text
    assert wa["jan"].get(f"/api/sak/rapport/{pid}/gesprekken.csv").status_code == 403

    # Dienstrapport: alleen wat binnen de dienst viel.
    from datetime import datetime, timedelta, timezone
    from sak_api.db import pool
    from sak_api.rapport import bouw
    with pool().connection() as con:
        later = bouw(con, uuid.UUID(pid), {"naam": "test"}, van=datetime.now(timezone.utc) + timedelta(minutes=1))
        eerder = bouw(con, uuid.UUID(pid), {"naam": "test"}, van=datetime.now(timezone.utc) - timedelta(minutes=5))
    assert all(x["id"] != gid for x in later["gesprekken"]) and any(x["id"] == gid for x in eerder["gesprekken"])


def test_vastgelegd_dienstrapport_houdt_het_gesprek_ook_na_anonimiseren(wa):
    """Besluit 18: rapporten nooit anonimiseren. De termijn geldt voor het gesprek in de
    meldkamer (live), niet voor het dienstrapport dat bij het sluiten is vastgelegd."""
    app, mk, nr, pid = wa["mk"].app, wa["mk"], wa["nummer"], _project(wa)
    for d in mk.get(f"/api/sak/beheer/{pid}/diensten").json()["diensten"]:
        if d["gesloten"] is None:
            mk.post(f"/api/sak/diensten/{d['id']}/sluiten", json={"openLaten": True, "reden": "vorige test"})
    did = str(uuid.uuid4())
    mk.post(f"/api/sak/beheer/{pid}/diensten", json={"id": did, "naam": "Zaterdag"})
    k = uuid.uuid4().hex[:6]
    _webhook(app, _bericht(nr, f"Mijn naam is Lotte de Boer, mijn tas is gestolen {k}", naam="Lotte de Boer"))
    gid = _van(wa, nr)[0]["id"]
    mk.post(f"/api/sak/gesprekken/{gid}/indelen", json={"soort": "bericht"})
    assert mk.post(f"/api/sak/diensten/{did}/sluiten", json={"openLaten": True, "reden": "test"}).status_code == 200

    from datetime import datetime, timedelta, timezone
    from sak_api import anonimiseren
    from sak_api.db import pool
    with pool().connection() as con:        # termijn verstreken voor dit gesprek
        con.execute("update sak.gesprek set gemaakt = now() - interval '2 years' where id = %s", (gid,))
    anonimiseren.draai(datetime.now(timezone.utc) + timedelta(days=1))

    live = mk.get(f"/api/sak/gesprekken/{gid}").json()       # meldkamer: verlopen
    assert live["telefoon"] is None and all("Lotte de Boer" not in b["tekst"] for b in live["berichten"])
    vast = mk.get(f"/api/sak/diensten/{did}/rapport").json()   # vastgelegd rapport: woord voor woord
    gs = next(x for x in vast["gesprekken"] if x["id"] == gid)
    assert gs["berichten"][0]["tekst"] == f"Mijn naam is Lotte de Boer, mijn tas is gestolen {k}" and gs["naam"] == "Lotte de Boer"
