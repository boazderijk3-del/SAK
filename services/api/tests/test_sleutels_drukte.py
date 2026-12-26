"""Tien verzoeken tegelijk mogen elkaar niet vastzetten.

Een scherm houdt een verbinding uit de pool vast en vraagt onderweg een sleutel op
(gesprek._uit -> whatsapp.venster -> sleutels.waarde). Is de cache dan verlopen, dan
haalde die een TWEEDE verbinding uit dezelfde pool, onder een slot. Met tien tegelijk
was de pool leeg en stond de hele meldkamer stil (gezien in de e2e, 25-12-2026)."""
import threading
import time

from sak_api import sleutels
from sak_api.db import pool


def test_volle_pool_en_verlopen_cache_staan_niet_stil(app_schoon):
    n = pool().max_size
    samen = threading.Barrier(n)
    klaar, fouten = [], []

    def verzoek():
        try:
            with pool().connection() as con:
                con.execute("select 1")
                samen.wait(timeout=20)          # nu houden ze samen de hele pool vast
                sleutels.waarde("WHATSAPP_TOKEN")
            klaar.append(1)
        except Exception as e:                  # noqa: BLE001 - de test meldt hem hieronder
            fouten.append(repr(e))

    sleutels.vergeet()
    begin = time.monotonic()
    draden = [threading.Thread(target=verzoek, daemon=True) for _ in range(n)]
    for d in draden:
        d.start()
    for d in draden:
        d.join(timeout=max(0.1, begin + 10 - time.monotonic()))
    assert not fouten, fouten
    assert len(klaar) == n, f"na 10 s waren er {len(klaar)} van de {n} klaar: de pool staat vast"
