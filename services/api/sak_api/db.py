"""Verbinding met Postgres en het draaien van migraties.

Migraties zijn gewone .sql-bestanden in `migraties/`, op volgorde van naam.
Elk bestand draait één keer, in een transactie. Geen ORM: het datamodel uit
het pakket is in SQL geschreven en zo blijft het leesbaar naast de code.
"""
import os
from pathlib import Path

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

MIGRATIES = Path(__file__).parent / "migraties"

_pool: ConnectionPool | None = None


def database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL ontbreekt")
    return url


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(database_url(), min_size=1, max_size=10,
                               kwargs={"row_factory": dict_row}, open=True)
    return _pool


def sluit() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def migreer() -> list[str]:
    """Draai wat nog niet gedraaid is. Geeft de namen terug die nu draaiden."""
    gedraaid: list[str] = []
    with pool().connection() as con:
        con.execute("create table if not exists public.migratie ("
                    " naam text primary key, tijd timestamptz not null default now())")
        # Eén proces tegelijk: twee instanties die tegelijk opstarten mogen
        # niet allebei dezelfde migratie draaien.
        con.execute("select pg_advisory_xact_lock(424242)")
        al = {r["naam"] for r in con.execute("select naam from public.migratie")}
        for pad in sorted(MIGRATIES.glob("*.sql")):
            if pad.name in al:
                continue
            con.execute(pad.read_text())
            con.execute("insert into public.migratie (naam) values (%s)", (pad.name,))
            gedraaid.append(pad.name)
    return gedraaid
