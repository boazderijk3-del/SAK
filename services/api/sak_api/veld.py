"""Meldkamer vanuit het veld (Boaz, 13-12-2026).

Bij een kleine ploeg is er geen centralist: dan moet een teamleider de
meldkamer kunnen zijn. En de hoofd beveiliging kan het altijd, en mag in
Beheer zijn personeel indelen en intrekken.

Wie hier binnenkomt is GEEN centralist. Daarom een witte lijst: alleen de
routes hieronder, en alleen voor de eigen evenementen. Elke andere route van
de meldkamer weigert (403). Een nieuwe route staat dus pas open als iemand
hem hier bewust bijzet.

- Teamleider: alleen als Beheer het voor dat evenement aanzet (sak.veldmeldkamer).
- Hoofd beveiliging: altijd, voor de evenementen waar hij die rol heeft.

Eén plek; de schermen volgen wat /api/mobiel/ik en /api/sak/projecten zeggen.
"""
import uuid

from fastapi import HTTPException, Request

from .db import pool

HOOFD = "Hoofd beveiliging"
# Leiding in het veld: wie een team aanstuurt. De hoofd beveiliging over het hele evenement.
LEIDING = ("Teamleider", HOOFD)
LEIDING_SQL = "('Teamleider', 'Hoofd beveiliging')"

# Wat de meldkamer vanuit het veld mag: (methode, route) -> hoe het evenement te vinden.
#   None        geen evenement in de route (de uitkomst wordt zelf gefilterd, of het endpoint controleert)
#   "q"         ?project= is verplicht
#   "melding"   {mid} is een melding
#   "opdracht"  {oid} is een opdracht
#   "pid"       {pid} is het evenement
#   "bericht"   {bid} is een bericht
#   "taak"      {tid} is een standaardtaak
MELDKAMER = {
    ("GET", "/api/sak/projecten"): None,
    ("GET", "/api/sak/afloop"): None,
    ("GET", "/api/sak/stroom"): None,
    ("GET", "/api/sak/meldingen"): "q",
    ("GET", "/api/sak/meldingen/{mid}"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/behandelen"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/oplossen"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/heropenen"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/afwijzen"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/notities"): "melding",
    ("GET", "/api/sak/meldingen/{mid}/fotos/{fid}"): "melding",
    ("GET", "/api/sak/meldingen/{mid}/soorten"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/soort"): "melding",
    ("GET", "/api/sak/meldingen/{mid}/herkomst"): "melding",
    ("GET", "/api/sak/meldingen/{mid}/dubbel"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/samenvoegen"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/losmaken"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/sanitair"): "melding",
    ("POST", "/api/sak/meldingen/{mid}/opdrachten"): "melding",
    ("POST", "/api/sak/opdrachten/{oid}/status"): "opdracht",
    ("POST", "/api/sak/opdrachten/{oid}/toewijzen"): "opdracht",
    ("POST", "/api/sak/opdrachten/{oid}/intrekken"): "opdracht",
    ("POST", "/api/sak/opdrachten/{oid}/verzoek/afwijzen"): "opdracht",
    ("GET", "/api/sak/personeel"): "q",
    ("GET", "/api/sak/dashboard/{pid}"): "pid",
    ("POST", "/api/sak/registraties"): None,          # endpoint controleert body.project
    ("GET", "/api/sak/berichten"): "q",
    ("POST", "/api/sak/berichten"): None,             # endpoint controleert body.project
    ("GET", "/api/sak/berichten/{bid}/media/{mid}"): "bericht",
    ("GET", "/api/sak/standaardtaken"): "q",
    ("POST", "/api/sak/standaardtaken"): None,        # endpoint controleert body.project
    ("PUT", "/api/sak/standaardtaken/{tid}"): "taak",
    ("DELETE", "/api/sak/standaardtaken/{tid}"): "taak",
    ("POST", "/api/sak/standaardtaken/{tid}/zetten"): "taak",
    ("POST", "/api/sak/standaardtaken/{tid}/herhalen"): "taak",
}

# Alleen de hoofd beveiliging: personeel indelen en intrekken (Boaz 13-12-2026,
# beslissingskaart "Ook Beheer erbij"). Geen centralisten of beheerders maken:
# dat weigert personeelsbeheer.vast_account al voor iedereen behalve de beheerder.
BEHEER_VOORVOEGSEL = "/api/sak/beheer/{pid}"
BEHEER_SHIFTS = {("POST", "/api/sak/shifts/{sid}/einde"): "shift", ("POST", "/api/sak/shifts/{sid}/correctie"): "shift"}

# Service medewerker (Boaz 13-12-2026): personeel in- en uitchecken en spullen
# uitgeven en innemen. De hoofd beveiliging mag dit ook.
SERVICE = "Service medewerker"
SERVICE_ROUTES = {
    ("GET", "/api/sak/projecten"): None,
    ("GET", "/api/sak/beheer/{pid}"): "pid",
    ("GET", "/api/sak/beheer/{pid}/qr.svg"): "pid",
    ("GET", "/api/sak/beheer/{pid}/shifts"): "pid",
    ("POST", "/api/sak/beheer/{pid}/shifts"): "pid",
    ("POST", "/api/sak/shifts/{sid}/einde"): "shift",
    ("GET", "/api/sak/personeel"): "q",
    ("GET", "/api/sak/materiaal"): "q",
    ("POST", "/api/sak/materiaal/{mid}/uitgeven"): None,   # endpoint controleert body.project
    ("POST", "/api/sak/materiaal/{mid}/innemen"): "uitgifte",
    ("POST", "/api/sak/materiaal/{mid}/kapot"): None,      # kapot melden mag iedereen die het ding heeft
}


def projecten(gid) -> dict[uuid.UUID, str]:
    """Evenementen waar deze persoon meer mag dan de app: {project: 'hoofd' | 'teamleider' | 'service'}."""
    with pool().connection() as con:
        rijen = con.execute(
            "select p.project_id, p.rol from sak.personeel p join auth.gebruiker g on g.id = p.gebruiker_id"
            " left join sak.veldmeldkamer v on v.project_id = p.project_id"
            " where p.gebruiker_id = %s and p.actief and g.ingetrokken is null"
            "   and (p.rol in ('Hoofd beveiliging', 'Service medewerker')"
            "        or (p.rol = 'Teamleider' and coalesce(v.teamleiders, false)))",
            (gid,)).fetchall()
    return {r["project_id"]: {HOOFD: "hoofd", SERVICE: "service"}.get(r["rol"], "teamleider") for r in rijen}


def _project_van(con, soort: str, request: Request):
    pp = request.path_params
    try:
        if soort == "q":
            return uuid.UUID(request.query_params.get("project") or "")
        if soort == "pid":
            return uuid.UUID(str(pp["pid"]))
        tabel, sleutel = {"melding": ("sak.melding", "mid"), "opdracht": ("sak.opdracht", "oid"),
                          "bericht": ("sak.bericht", "bid"), "taak": ("sak.standaardtaak", "tid"),
                          "shift": ("sak.shift", "sid")}.get(soort, (None, None))
        if soort == "uitgifte":
            r = con.execute("select project_id from sak.uitgifte where materiaal_id = %s and ingenomen_op is null",
                            (uuid.UUID(str(pp["mid"])),)).fetchone()
            return r["project_id"] if r else None
        r = con.execute(f"select project_id from {tabel} where id = %s", (uuid.UUID(str(pp[sleutel])),)).fetchone()
        return r["project_id"] if r else None
    except (ValueError, KeyError):
        return None


def _wat(methode: str, pad: str, mag: dict) -> tuple[str | None, set]:
    """Hoe het evenement te vinden, en welke evenementen hier mogen. ("geen", ...) = niet op de lijst."""
    def met(*rollen):
        return {p for p, r in mag.items() if r in rollen}
    sleutel = (methode, pad)
    kandidaten = []
    if sleutel in MELDKAMER:
        kandidaten.append((MELDKAMER[sleutel], met("hoofd", "teamleider")))
    if sleutel in SERVICE_ROUTES:
        kandidaten.append((SERVICE_ROUTES[sleutel], met("hoofd", "service")))
    if pad == BEHEER_VOORVOEGSEL or pad.startswith(BEHEER_VOORVOEGSEL + "/"):
        kandidaten.append(("pid", met("hoofd")))
    if sleutel in BEHEER_SHIFTS:
        kandidaten.append((BEHEER_SHIFTS[sleutel], met("hoofd")))
    kandidaten = [k for k in kandidaten if k[1]]
    if not kandidaten:
        return "geen", set()
    soort = kandidaten[0][0]
    return soort, set().union(*(k[1] for k in kandidaten))


def toegang(request: Request, mag: dict[uuid.UUID, str]) -> set:
    """Weigert (403) alles buiten de witte lijsten of buiten de eigen evenementen.
    Geeft de evenementen waarvoor deze route open is."""
    route = request.scope.get("route")
    soort, open_voor = _wat(request.method, getattr(route, "path", ""), mag)
    if soort == "geen":
        raise HTTPException(403, {"fout": "Dit deel is alleen voor de centralist."})
    if soort is None:
        return open_voor
    with pool().connection() as con:
        project = _project_van(con, soort, request)
    if project is None and soort == "q":
        raise HTTPException(403, {"fout": "Kies je eigen evenement."})
    if project is None:
        raise HTTPException(404, {"fout": "Dit bestaat niet."})
    if project not in open_voor:
        raise HTTPException(403, {"fout": "Dit is niet jouw evenement."})
    return open_voor


def binnen(g: dict, project) -> None:
    """Voor endpoints met het evenement in de body: een centralist mag alles."""
    mag = g.get("routeProjecten")
    if mag is not None and project not in mag:
        if g.get("ruimte") is not None:
            # Een evenement van een andere ruimte bestaat voor jou niet (ruimte.py).
            raise HTTPException(404, {"fout": "Dit evenement bestaat niet."})
        raise HTTPException(403, {"fout": "Dit is niet jouw evenement."})
