import os

import psycopg
import pytest
from fastapi.testclient import TestClient


def schoon():
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as c:
        c.execute("drop schema if exists sak cascade; drop schema if exists ssot cascade;"
                  " drop schema if exists auth cascade; drop schema if exists audit cascade;"
                  " drop table if exists public.migratie")


@pytest.fixture(scope="session")
def app_schoon():
    """Eén schone database per testrun, migraties opnieuw."""
    if not os.environ.get("DATABASE_URL"):
        pytest.skip("DATABASE_URL ontbreekt")
    schoon()
    from sak_api import db
    db.sluit()
    from sak_api.main import app
    with TestClient(app):
        yield app
