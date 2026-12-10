"""Audit 22: hashketen over de logboeken van meldingen en incidenten."""
import os

import psycopg
import pytest

from sak_api import hashketen
from sak_api.db import pool
from test_opdrachten import opzet  # noqa: F401  (fixture)


def test_keten_klopt_en_ziet_een_wijziging_en_een_gat(opzet):
    mid = opzet["mid"]
    mk = opzet["mk"]
    for t in ("eerste", "tweede", "derde"):
        assert mk.post(f"/api/sak/meldingen/{mid}/notities", json={"tekst": t, "via": "Mondeling"}).status_code == 200
    h = mk.get(f"/api/sak/meldingen/{mid}/herkomst").json()["keten"]
    assert h["ok"] and h["lengte"] >= 4 and len(h["kop"]) == 64

    # Een regel aanpassen kan niet: het logboek is alleen-toevoegen.
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        with pytest.raises(psycopg.errors.RaiseException):   # audit.weiger_wijziging
            c.execute("update sak.melding_log set actie = 'x' where melding_id = %s", (mid,))
    # Wie de bescherming omzeilt, breekt de keten.
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("alter table sak.melding_log disable trigger melding_log_append_only")
        try:
            c.execute("update sak.melding_log set details = '{\"tekst\": \"anders\"}' where melding_id = %s"
                      " and details->>'tekst' = 'tweede'", (mid,))
        finally:
            c.execute("alter table sak.melding_log enable trigger melding_log_append_only")
    with pool().connection() as con:
        k = hashketen.controleer(con, "melding", mid)
    assert not k["ok"] and k["fouten"][0]["fout"] == "inhoud veranderd"

    # Een regel weghalen: gat in de keten.
    with psycopg.connect(os.environ["DATABASE_URL"]) as c:
        c.execute("alter table sak.melding_log disable trigger melding_log_append_only")
        try:
            c.execute("delete from sak.melding_log where melding_id = %s and details->>'tekst' = 'anders'", (mid,))
        finally:
            c.execute("alter table sak.melding_log enable trigger melding_log_append_only")
    with pool().connection() as con:
        k = hashketen.controleer(con, "melding", mid)
    assert not k["ok"] and any(f["fout"] == "regel ervoor ontbreekt of is veranderd" for f in k["fouten"])
