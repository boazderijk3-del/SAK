"""Soort en kanaal van een melding (audit punt 4, Boaz 10-12-2026).

"Alle meldingen die binnenkomen moeten worden gesorteerd op soort. Als er een
medische melding binnenkomt, dan moet dat in het dashboard ook als medisch
binnenkomen. Daarnaast bijhouden via welk kanaal: website, WhatsApp, porto."

Soort = de categorie van de opdrachtgever (klant.json), voor elke melding,
ongeacht de bron. Een publieke melding kiest uit de vaste knoppen van de
meldpagina (publiek.SOORTEN); per klant staat in de categorie welke knoppen
erbij horen (`"publiek": ["Onwel"]`). Een knop die nergens bij hoort, wordt
een eigen soort (sleutel "p-<knop>"), zodat hij gewoon geteld wordt en niet
onder een verzonnen soort valt. Zonder soort (WhatsApp, oud) = "Nog geen
soort": goud, daar moet een mens naar kijken; de meldkamer kan de soort zetten.

Kanaal staat los van de soort: het is hoe het binnenkwam, niet wat het is.
"""
from .publiek import SOORTEN

# Kanalen die de meldkamer kiest bij registreren (en notities: verslag.VIA).
KANALEN = {
    "website": "Website", "whatsapp": "WhatsApp", "app": "App (telefoon)", "noodknop": "Noodknop (Bluetooth)",
    "portofoon": "Portofoon", "telefoon": "Telefoon", "mondeling": "Mondeling",
    "camerabeelden": "Camerabeelden", "eigen waarneming": "Eigen waarneming", "anders": "Anders",
}
# Hulpknop rood, oranje, groen: hulp voor het eigen personeel. Altijd een soort.
ASSISTENTIE = {"sleutel": "assistentie", "naam": "Assistentie personeel", "icoon": "e911_emergency"}
HANDMATIG = ("portofoon", "telefoon", "mondeling", "camerabeelden", "eigen waarneming", "anders")

# Een onveilige situatie is altijd te melden, langs elke weg (Boaz 15-12-2026: "als iemand
# een onveilige situatie doorstuurt, moet die ook op de lijst komen"). Heeft de opdrachtgever
# er geen eigen categorie voor, dan geldt de knop van de meldpagina als soort.
ONVEILIG = "Onveilige situatie"


def onveilig(categorieen: list) -> dict:
    """De soort waaronder een onveilige situatie bij deze opdrachtgever valt."""
    for c in categorieen:
        if c.get("type") == ONVEILIG:
            return c
    return {"sleutel": "p-" + ONVEILIG, "naam": ONVEILIG, "icoon": "warning", "type": ONVEILIG, "prioriteit": "P2"}


def registreerbaar(categorieen: list) -> list:
    """Wat de meldkamer kan registreren: de eigen categorieën, en altijd een onveilige situatie."""
    o = onveilig(categorieen)
    return categorieen if o in categorieen else [*categorieen, o]


def type_van(categorieen: list, sleutel: str) -> tuple[str, str] | None:
    """Het type in de meldkamer (en de standaardprioriteit) bij een soort; None als hij het niet zegt."""
    c = next((c for c in categorieen if c["sleutel"] == sleutel), None)
    if c:
        return c["type"], c["prioriteit"]
    if sleutel.startswith("p-") and sleutel[2:] in SOORTEN:
        return SOORTEN[sleutel[2:]][1], SOORTEN[sleutel[2:]][2]
    if sleutel == ASSISTENTIE["sleutel"]:
        return "Assistentie", "P2"
    return None


def voor_publiek(categorieen: list, sub: str) -> str:
    for c in categorieen:
        if sub in (c.get("publiek") or []):
            return c["sleutel"]
    return "p-" + sub


def lijst(categorieen: list) -> list[dict]:
    """Alle soorten van deze opdrachtgever: zijn categorieën, dan de knoppen van de
    meldpagina die nergens bij horen."""
    gedekt = {s for c in categorieen for s in (c.get("publiek") or [])}
    eigen = [{"sleutel": c["sleutel"], "naam": c["naam"], "icoon": c["icoon"]} for c in categorieen]
    extra = [{"sleutel": "p-" + k, "naam": v[0], "icoon": "campaign"} for k, v in SOORTEN.items() if k not in gedekt]
    return eigen + extra + [ASSISTENTIE]


def naam(categorieen: list, sleutel: str | None) -> str | None:
    if not sleutel:
        return None
    return next((s["naam"] for s in lijst(categorieen) if s["sleutel"] == sleutel), sleutel)


def vul_aan(con) -> int:
    """Publieke meldingen van vóór dit punt hadden geen soort: zet hem alsnog, uit
    dezelfde regel als bij binnenkomst. Draait bij elke start, raakt alleen wat leeg is."""
    rijen = con.execute(
        "select m.id, m.soort, coalesce(i.categorieen, '[]'::jsonb) as categorieen from sak.melding m"
        " left join sak.instelling i on i.opdrachtgever_id = m.opdrachtgever_id"
        " where m.bron = 'publiek' and m.categorie is null").fetchall()
    for r in rijen:
        con.execute("update sak.melding set categorie = %s where id = %s", (voor_publiek(r["categorieen"], r["soort"]), r["id"]))
    return len(rijen)
