"""Werkplekken: wie er naast beveiliging op een evenement werkt (Boaz, 13-12-2026).

Een werkplek is een bundel rollen met vaste rechten. Iedereen met een rol
krijgt taken van de meldkamer, berichten en de hulpknoppen. Wat daarbuiten
persoonsgegevens raakt, gaat alleen naar wie het voor zijn werk nodig heeft:

- deur: de deurlijst (sancties, foto's van mensen die niet binnen mogen).
- gevonden: de hele lost & found zien en vastleggen aan wie iets is meegegeven
  (met legitimatie). Alleen beveiliging en zorg.
- gevonden_toevoegen: een gevonden voorwerp registreren. Schoonmaak vindt het
  meest, dus alle facilitaire teams mogen dit (Boaz: "toevoegen uit de lijst,
  weggeven is niet nodig").
- onveilig: de open onveilige situaties zien en afvinken als hij is opgelost (Boaz 15-12-2026; specs/SAK Mobiel "Onveilige situaties
  · afvinken"). Ook de facilitaire teams: schoonmaak ziet het glas, site crew de kabel.
  Extern niet: dat is geen werk voor politie of handhaving. MELDEN mag iedereen met een
  plek in het project, ook extern en zonder rol (Boaz 17-12-2026; onveilig.py).
- iedereen: krijgt berichten aan "iedereen". Extern niet: politie of
  handhaving hoort de interne ruis niet te krijgen, alleen wat aan hen gericht is.
- alarmen: ziet de noodknoppen (rood) van iedereen in het evenement als een
  P2000-lijst: waar, wanneer, verdieping, open of afgehandeld; geen naam
  (Boaz 13-12-2026: "geen interne en persoonlijke info"). Voor extern: druk
  iemand op de noodknop, dan is er echt iets en moet de politie erheen.
  Beveiliging krijgt rood al via de teamleider en de meldkamer.

Extern doet verder wat een beveiliger met een opdracht doet: de melding zien
(zonder melder of contact), aangeven of je gaat, foto en notitie in het
verslag. Geen team, geen deurlijst, geen incidenten, geen lost & found.

Dit is de enige plek waar dit staat. De database kent alleen de rollen.
"""

FACILITAIR = {"deur": False, "gevonden": False, "gevonden_toevoegen": True, "onveilig": True, "iedereen": True, "alarmen": False}
INTERN = {"deur": True, "gevonden": True, "gevonden_toevoegen": True, "onveilig": True, "iedereen": True, "alarmen": False}

WERKPLEKKEN = [
    {"id": "beveiliging", "naam": "Beveiliging",
     "rollen": ["Hoofd beveiliging", "Teamleider", "Beveiliger", "Evenementen Beveiliger", "Horeca Portier", "Support",
                "Service medewerker",
                "Hondengeleider Surveillance Hond", "Hondengeleider Speurhond"],
     "rechten": INTERN},
    {"id": "zorg", "naam": "Zorg", "rollen": ["EHBO"], "rechten": INTERN},
    {"id": "schoonmaak", "naam": "Schoonmaak", "rollen": ["Schoonmaak"], "rechten": FACILITAIR},
    {"id": "sitecrew", "naam": "Site crew", "rollen": ["Site crew"], "rechten": FACILITAIR},
    {"id": "licht-geluid", "naam": "Licht en geluid", "rollen": ["Licht en geluid"], "rechten": FACILITAIR},
    {"id": "stroom", "naam": "Stroom", "rollen": ["Stroom"], "rechten": FACILITAIR},
    {"id": "kassa", "naam": "Kassa", "rollen": ["Kassa"], "rechten": FACILITAIR},
    {"id": "extern", "naam": "Extern", "rollen": ["Politie", "Handhaving", "Straatcoach"],
     "rechten": {"deur": False, "gevonden": False, "gevonden_toevoegen": False, "onveilig": False, "iedereen": False,
                 "alarmen": True}},
]

ROLLEN = [r for w in WERKPLEKKEN for r in w["rollen"]]
_PER_ROL = {r: w for w in WERKPLEKKEN for r in w["rollen"]}
_PER_ID = {w["id"]: w for w in WERKPLEKKEN}
GEEN_RECHTEN = {"deur": False, "gevonden": False, "gevonden_toevoegen": False, "onveilig": False, "iedereen": False,
                "alarmen": False}


def van_rol(rol: str | None) -> dict | None:
    return _PER_ROL.get(rol) if rol else None


def bestaat(werkplek: str) -> bool:
    return werkplek in _PER_ID


def naam(werkplek: str) -> str:
    return _PER_ID[werkplek]["naam"]


def rollen_van(werkplek: str) -> list[str]:
    return _PER_ID[werkplek]["rollen"]


def rechten(rol: str | None) -> dict:
    w = van_rol(rol)
    return dict(w["rechten"]) if w else dict(GEEN_RECHTEN)


def mag(plek: dict, recht: str) -> bool:
    return rechten(plek.get("rol"))[recht]


def rollen_met(recht: str) -> list[str]:
    return [r for w in WERKPLEKKEN if w["rechten"][recht] for r in w["rollen"]]


def voor_api() -> list[dict]:
    return [{"id": w["id"], "naam": w["naam"], "rollen": w["rollen"], "rechten": w["rechten"]} for w in WERKPLEKKEN]
