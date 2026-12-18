"""Opdrachtgevers en hun meldpagina, als bestanden in de repo.

Er is nog geen Beheer-scherm (SAK M1). Tot die tijd staat elke klant in
`services/api/klanten/<slug>/`: klant.json, en optioneel logo.png en
sfeerfoto.jpg. Bij het opstarten zet de API die in de database. Zo is een
nieuwe huisstijl een commit, en is terug te zien wie wat wanneer veranderde.

Komt Beheer er, dan stopt dit: Beheer wordt dan de bron, niet de repo.
"""
import hashlib
import json
import uuid
from pathlib import Path

from . import opslag
from .db import pool

MAP = Path(__file__).resolve().parent.parent / "klanten"
GERESERVEERD = {"api", "assets", "publiek-assets", "inloggen", "account", "wachtwoord-vergeten",
                "sak", "phylax", "ophanim", "inchecken", "klant", "app", "artikelen"}
SLEUTELS = {"naam", "kleur", "verloop", "kopKleur", "toon112", "plekken", "kaartMidden", "bewaartermijn"}
CATEGORIE_SLEUTELS = {"sleutel", "naam", "icoon", "type", "prioriteit"}
KLEUREN = {"primair", "inkt", "tekst2", "hulp", "vlak", "rand", "uit"}


def _lum(hexkleur: str) -> float:
    c = [int(hexkleur[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def contrast_met_wit(hexkleur: str) -> float:
    return 1.05 / (_lum(hexkleur) + 0.05)


def controleer(k: dict) -> None:
    """Weiger een thema dat de pagina breekt of onleesbaar maakt (PU9)."""
    if k["slug"] in GERESERVEERD:
        raise ValueError(f"slug '{k['slug']}' is van de suite zelf")
    t = k["thema"]
    if missend := SLEUTELS - t.keys():
        raise ValueError(f"thema mist {sorted(missend)}")
    if missend := KLEUREN - t["kleur"].keys():
        raise ValueError(f"kleur mist {sorted(missend)}")
    for c in k.get("categorieen", []):
        if not CATEGORIE_SLEUTELS <= c.keys():
            raise ValueError(f"categorie mist {sorted(CATEGORIE_SLEUTELS - c.keys())}")
        if c["prioriteit"] not in ("P1", "P2", "P3"):
            raise ValueError(f"categorie {c['sleutel']}: prioriteit {c['prioriteit']}")
        # Welke knoppen van de meldpagina onder deze soort vallen (audit punt 4, soorten.py).
        from .publiek import SOORTEN
        if onbekend := set(c.get("publiek") or []) - SOORTEN.keys():
            raise ValueError(f"categorie {c['sleutel']}: onbekende knoppen {sorted(onbekend)}")
    sleutels = [c["sleutel"] for c in k.get("categorieen", [])]
    if (len(set(sleutels)) != len(sleutels) or {"website", "assistentie"} & set(sleutels)
            or any(s.startswith("p-") for s in sleutels)):
        raise ValueError("categorie-sleutels moeten uniek zijn ('website', 'assistentie' en 'p-…' zijn gereserveerd)")
    knoppen = [s for c in k.get("categorieen", []) for s in (c.get("publiek") or [])]
    if len(set(knoppen)) != len(knoppen):
        raise ValueError("een knop van de meldpagina hoort bij hooguit één categorie")
    # Optioneel (Minerva 18-12-2026): alleen de buurt, een deel van de soorten, een verwijzing.
    if "plaatsen" in t and (not t["plaatsen"] or set(t["plaatsen"]) - {"club", "onderweg"}):
        raise ValueError(f"thema.plaatsen moet 'club' en/of 'onderweg' zijn, niet {t['plaatsen']}")
    if "soorten" in t:
        from .publiek import SOORTEN
        onbekend = set(t["soorten"] or []) - SOORTEN.keys()
        if not t["soorten"] or onbekend:
            raise ValueError(f"thema.soorten: leeg of onbekend {sorted(onbekend)}")
    if "verwijzing" in t and not (isinstance(t["verwijzing"], dict) and t["verwijzing"].get("tekst")
                                  and str(t["verwijzing"].get("url", "")).startswith("https://")):
        raise ValueError("thema.verwijzing vraagt een tekst en een https-adres")
    for naam in ("primair", "inkt"):
        c = contrast_met_wit(t["kleur"][naam])
        if c < 4.5:
            raise ValueError(f"witte tekst op kleur.{naam} heeft contrast {c:.2f}:1, minimaal 4,5:1")


def _id(*delen: str) -> uuid.UUID:
    # Vast id uit de slug: dezelfde klant krijgt bij elke start hetzelfde id.
    return uuid.uuid5(uuid.NAMESPACE_URL, "sak:" + "/".join(delen))


def _media(con, pad: Path, huidig: uuid.UUID | None) -> uuid.UUID | None:
    if not pad.is_file():
        return None
    data = pad.read_bytes()
    if huidig:
        r = con.execute("select data from sak.media where id = %s", (huidig,)).fetchone()
        if r and hashlib.sha256(bytes(r["data"])).digest() == hashlib.sha256(data).digest():
            return huidig
    return opslag.bewaar(con, data, publiek=True)


def synchroniseer(map_: Path = MAP) -> list[str]:
    gedaan = []
    if not map_.is_dir():
        return gedaan
    for klantmap in sorted(p for p in map_.iterdir() if (p / "klant.json").is_file()):
        k = json.loads((klantmap / "klant.json").read_text())
        controleer(k)
        oid = _id(k["slug"])
        with pool().connection() as con:
            # In Beheer aangemaakt met hetzelfde adres: Beheer is daar de bron.
            if con.execute("select 1 from ssot.opdrachtgever where slug = %s and bron = 'beheer'", (k["slug"],)).fetchone():
                continue
            con.execute("insert into ssot.opdrachtgever (id, slug, naam, soort) values (%s, %s, %s, %s)"
                        " on conflict (id) do update set naam = excluded.naam, soort = excluded.soort",
                        (oid, k["slug"], k["naam"], k.get("soort", "")))
            for p in k.get("projecten", []):
                con.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam, type, status, info)"
                            " values (%s, %s, %s, %s, %s, %s, %s)"
                            " on conflict (id) do update set naam = excluded.naam, type = excluded.type,"
                            " status = excluded.status,"
                            # Wat in de meldkamer is ingevuld wint: klant.json vult alleen lege velden.
                            " info = excluded.info || coalesce((select jsonb_object_agg(e.key, e.value)"
                            "   from jsonb_each(ssot.project.info) e where e.value <> '\"\"'::jsonb), '{}'::jsonb)",
                            (_id(k["slug"], p["slug"]), oid, p["slug"], p["naam"], p.get("type", ""),
                             p.get("status", "Actief"), json.dumps(p.get("info", {}))))
            con.execute("insert into sak.instelling (opdrachtgever_id, categorieen) values (%s, %s)"
                        " on conflict (opdrachtgever_id) do update set categorieen = excluded.categorieen",
                        (oid, json.dumps(k.get("categorieen", []))))
            oud = con.execute("select logo_id, sfeerfoto_id from sak.thema where opdrachtgever_id = %s",
                              (oid,)).fetchone() or {"logo_id": None, "sfeerfoto_id": None}
            logo = _media(con, klantmap / "logo.png", oud["logo_id"])
            foto = _media(con, klantmap / "sfeerfoto.jpg", oud["sfeerfoto_id"])
            con.execute("insert into sak.thema (opdrachtgever_id, waarden, logo_id, sfeerfoto_id)"
                        " values (%s, %s, %s, %s) on conflict (opdrachtgever_id) do update set"
                        " waarden = excluded.waarden, logo_id = excluded.logo_id, sfeerfoto_id = excluded.sfeerfoto_id",
                        (oid, json.dumps(k["thema"]), logo, foto))
        gedaan.append(k["slug"])
    return gedaan
