"""Ruimtes en de superadmin (Boaz, 17-12-2026).

"ik moet een super admin account hebben om ook andere ruimtes voor andere
beheerders in te richten. en ik moet er in noodgevallen bij kunnen. dus dat
wordt een extra rol maar alleen voor mijzelf. de beheerder is normaal
gesproken het hoogste account dat er is."

Een ruimte is één beveiligingsbedrijf. Een beheerder of centralist ziet alleen
zijn eigen ruimte: de opdrachtgevers daarin, en alles wat aan hun evenementen
hangt. De superadmin (hooguit één account, alleen te zetten met
`python -m sak_api.beheer superadmin`) richt ruimtes in en maakt hun eerste
beheerder. Hij zit zelf in de hoofdruimte; in een andere ruimte komt hij
alleen met noodtoegang: een reden, zijn tweestapscode, hooguit vier uur, en
de beheerders van die ruimte zien het.

Hoe het wordt afgedwongen: één witte lijst, ROUTES hieronder. Elke route van
de meldkamer staat erin met hoe de ruimte te vinden is. Een route die er niet
in staat, weigert (403) voor iedereen met een meldkamerrol; en
`test_ruimtes.py` faalt zodra er een /api/sak-route bij komt zonder keuze
hier. Zo staat een nieuwe route pas open als iemand er bewust over nadacht.

Daarnaast krijgt elke centralist en beheerder `g["routeProjecten"]`: de
evenementen van zijn ruimte. Lijsten zonder evenement in de route filteren
daarop (zoals ze dat al deden voor de meldkamer vanuit het veld, veld.py), en
een evenement in de body gaat door `veld.binnen`.
"""
import secrets
import uuid
from datetime import timedelta

import pyotp
import segno
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import _audit, _ip, _mislukt, _weiger, nu, ph
from .db import pool

router = APIRouter()

NOODTOEGANG = timedelta(hours=4)

# ------------------------------------------------------------------ de witte lijst
#
#   "vrij"         geen gegevens van een ruimte (vaste keuzelijsten)
#   "lijst"        het endpoint filtert zelf op g["routeProjecten"] / g["ruimte"]
#   "body"         het evenement staat in de body; het endpoint roept veld.binnen aan
#   "systeem"      geldt voor de hele installatie: superadmin, of beheerder in de hoofdruimte
#   "superadmin"   alleen de superadmin
#   "q"            ?project= is verplicht
#   "q?"           ?project= mag; zonder filtert het endpoint zelf
#   "<soort>:<param>"  het padstuk {param} is een <soort> (zie _ZOEK)
#
# Een tuple betekent: alle controles samen.
ROUTES: dict[tuple[str, str], str | tuple[str, ...]] = {
    # meldkamer.py
    ("GET", "/api/sak/projecten"): "lijst",
    ("GET", "/api/sak/afloop"): "vrij",
    # push.py: meldingen voor de mobiele meldkamer, per evenement
    ("GET", "/api/sak/push/sleutel"): "vrij",
    ("POST", "/api/sak/push"): "body",
    ("POST", "/api/sak/push/uit"): "body",
    ("POST", "/api/sak/push/proef"): "body",
    ("GET", "/api/sak/meldingen"): "q?",
    ("GET", "/api/sak/stroom"): "lijst",
    ("GET", "/api/sak/meldingen/{mid}"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/behandelen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/oplossen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/heropenen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/afwijzen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/bevestigen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/notities"): "melding:mid",
    ("GET", "/api/sak/meldingen/{mid}/fotos/{fid}"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/soort"): "melding:mid",
    ("GET", "/api/sak/meldingen/{mid}/soorten"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/samenvoegen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/losmaken"): "melding:mid",
    ("GET", "/api/sak/meldingen/{mid}/dubbel"): "melding:mid",
    ("GET", "/api/sak/meldingen/{mid}/herkomst"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/sanitair"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/overdragen"): "melding:mid",
    ("POST", "/api/sak/meldingen/{mid}/opdrachten"): "melding:mid",
    # opdrachten.py
    ("GET", "/api/sak/personeel"): "q",
    ("POST", "/api/sak/opdrachten/{oid}/status"): "opdracht:oid",
    ("POST", "/api/sak/opdrachten/{oid}/toewijzen"): "opdracht:oid",
    ("POST", "/api/sak/opdrachten/{oid}/intrekken"): "opdracht:oid",
    ("POST", "/api/sak/opdrachten/{oid}/verzoek/afwijzen"): "opdracht:oid",
    # dashboard.py
    ("GET", "/api/sak/dashboard/{pid}"): "project:pid",
    ("PUT", "/api/sak/dashboard/{pid}/info"): "project:pid",
    ("POST", "/api/sak/registraties"): "body",
    ("POST", "/api/sak/telling"): "body",
    # materiaal.py: van het bedrijf, dus van de ruimte
    ("GET", "/api/sak/materiaal"): ("q?", "lijst"),
    ("POST", "/api/sak/materiaal"): "lijst",            # komt in de eigen ruimte
    ("POST", "/api/sak/materiaal/soorten"): "vrij",     # alleen een naam in de keuzelijst
    ("POST", "/api/sak/materiaal/{mid}/uitgeven"): ("materiaal:mid", "body"),
    ("POST", "/api/sak/materiaal/{mid}/innemen"): "materiaal:mid",
    ("POST", "/api/sak/materiaal/{mid}/kapot"): "materiaal:mid",
    ("POST", "/api/sak/materiaal/{mid}/afhandelen"): "materiaal:mid",
    # berichten.py
    ("GET", "/api/sak/berichten"): "q",
    ("GET", "/api/sak/berichten/{bid}/media/{mid}"): "bericht:bid",
    ("POST", "/api/sak/berichten"): "body",
    ("POST", "/api/sak/samenvoegingen"): "body",
    ("POST", "/api/sak/samenvoegingen/{sid}/splitsen"): "samenvoeging:sid",
    # rapport.py, klant.py
    ("GET", "/api/sak/rapport/{pid}"): "project:pid",
    ("GET", "/api/sak/rapport/{pid}/berichten.csv"): "project:pid",
    ("GET", "/api/sak/rapport/{pid}/gesprekken.csv"): "project:pid",
    ("GET", "/api/sak/klantrapport/{pid}"): "project:pid",
    # incidenten.py
    ("GET", "/api/sak/ontologie"): "vrij",
    ("GET", "/api/sak/incidenten"): "q?",
    ("POST", "/api/sak/incidenten"): "body",
    ("GET", "/api/sak/incidenten/{iid}"): "incident:iid",
    ("PATCH", "/api/sak/incidenten/{iid}"): "incident:iid",
    ("POST", "/api/sak/incidenten/{iid}/meldingen"): "incident:iid",
    ("POST", "/api/sak/incidenten/{iid}/personen"): "incident:iid",
    ("PUT", "/api/sak/incidenten/{iid}/personen/{pid}"): "incident:iid",
    ("DELETE", "/api/sak/incidenten/{iid}/personen/{pid}"): "incident:iid",
    ("POST", "/api/sak/incidenten/{iid}/verhalen"): "incident:iid",
    ("POST", "/api/sak/incidenten/{iid}/fotos"): "incident:iid",
    ("GET", "/api/sak/incidenten/{iid}/fotos/{fid}"): "incident:iid",
    ("POST", "/api/sak/incidenten/{iid}/export"): "incident:iid",
    ("GET", "/api/sak/personen"): "lijst",
    ("GET", "/api/sak/personen/{pid}"): "persoon:pid",
    ("PATCH", "/api/sak/personen/{pid}"): "persoon:pid",
    ("POST", "/api/sak/personen/{pid}/foto"): "persoon:pid",
    ("GET", "/api/sak/personen/{pid}/foto/{fid}"): "persoon:pid",
    ("POST", "/api/sak/personen/{pid}/markeren"): "persoon:pid",
    ("POST", "/api/sak/uitvragen"): "body",
    ("GET", "/api/sak/uitvragen"): "lijst",
    ("GET", "/api/sak/uitvragen/{uid}/fotos/{fid}"): "uitvraag:uid",
    # gevonden.py
    ("GET", "/api/sak/gevonden"): "q",
    ("POST", "/api/sak/gevonden"): "body",
    ("POST", "/api/sak/gevonden/{vid}/opgehaald"): "gevonden:vid",
    ("GET", "/api/sak/gevonden/{vid}/fotos/{fid}"): "gevonden:vid",
    # sancties.py
    ("POST", "/api/sak/personen/{pid}/sancties"): ("persoon:pid", "body"),
    ("POST", "/api/sak/sancties/{sid}/intrekken"): "sanctie:sid",
    ("POST", "/api/sak/sancties/{sid}/betaald"): "sanctie:sid",
    ("GET", "/api/sak/sancties"): "q",
    # opdrachtgevers.py, klant.py
    ("GET", "/api/sak/opdrachtgevers"): "lijst",
    ("POST", "/api/sak/opdrachtgevers"): "lijst",       # komt in de eigen ruimte
    ("PUT", "/api/sak/opdrachtgevers/{oid}/huisstijl"): "opdrachtgever:oid",
    ("POST", "/api/sak/opdrachtgevers/{oid}/opdrachten"): "opdrachtgever:oid",
    ("PUT", "/api/sak/opdrachten/{pid}/status"): "project:pid",
    ("GET", "/api/sak/opdrachtgevers/{oid}/meekijkers"): "opdrachtgever:oid",
    ("POST", "/api/sak/opdrachtgevers/{oid}/meekijkers"): "opdrachtgever:oid",
    ("POST", "/api/sak/opdrachtgevers/{oid}/meekijkers/{gid}/intrekken"): "opdrachtgever:oid",
    # dienst.py
    ("GET", "/api/sak/diensten/{did}/open"): "dienst:did",
    ("POST", "/api/sak/diensten/{did}/sluiten"): "dienst:did",
    ("GET", "/api/sak/diensten/{did}/rapport"): "dienst:did",
    # onveilig.py
    ("GET", "/api/sak/onveilig/{pid}"): "project:pid",
    ("POST", "/api/sak/onveilig/{pid}/overdrachten"): "project:pid",
    ("GET", "/api/sak/onveilig/overdrachten/{oid}"): "overdracht:oid",
    ("POST", "/api/sak/onveilig/overdrachten/{oid}/ontvangen"): "overdracht:oid",
    # shift.py
    ("POST", "/api/sak/shifts/{sid}/einde"): "shift:sid",
    ("POST", "/api/sak/shifts/{sid}/correctie"): "shift:sid",
    # gesprek.py
    ("GET", "/api/sak/gesprekken"): "q?",
    ("GET", "/api/sak/gesprekken/{gid}"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/berichten"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/gelezen"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/indelen"): ("gesprek:gid", "body"),
    ("POST", "/api/sak/gesprekken/{gid}/sluiten"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/heropenen"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/bewaren"): "gesprek:gid",
    ("POST", "/api/sak/gesprekken/{gid}/verwijderen"): "gesprek:gid",
    # whatsapp.py, whatsapp_taken.py: het nummer en de sjablonen zijn van de installatie
    ("GET", "/api/sak/whatsapp"): "systeem",
    ("PUT", "/api/sak/whatsapp"): "systeem",
    ("GET", "/api/sak/whatsapp/sjablonen"): "systeem",
    ("POST", "/api/sak/whatsapp/sjablonen/vernieuwen"): "systeem",
    ("POST", "/api/sak/whatsapp/sjablonen/aanvragen"): "systeem",
    ("PUT", "/api/sak/whatsapp/bevestiging"): "systeem",
    ("PUT", "/api/sak/whatsapp/onbemand"): "systeem",
    ("PUT", "/api/sak/whatsapp/statusteksten"): "systeem",
    ("GET", "/api/sak/whatsapp/contacten"): "q",
    ("POST", "/api/sak/whatsapp/contacten"): "body",
    ("POST", "/api/sak/whatsapp/contacten/{cid}/afmelden"): "contact:cid",
    ("POST", "/api/sak/gesprekken"): "body",
    ("GET", "/api/sak/whatsapp/taken"): "q",
    ("POST", "/api/sak/whatsapp/taken"): "body",
    ("POST", "/api/sak/whatsapp/taken/{tid}/intrekken"): "whatsapptaak:tid",
    ("POST", "/api/sak/whatsapp/informatie"): "body",
    # havens.py, contact.py: de publieke website
    ("GET", "/api/sak/havens"): "systeem",
    ("POST", "/api/sak/havens"): "systeem",
    ("PUT", "/api/sak/havens/{hid}"): "systeem",
    ("GET", "/api/sak/contact"): "systeem",
    ("POST", "/api/sak/contact/{bid}/gelezen"): "systeem",
    # porto.py: portoverkeer; alleen beheerder en centralist (het endpoint weigert de rest)
    ("GET", "/api/sak/porto/{pid}"): "project:pid",
    ("PUT", "/api/sak/porto/{pid}/aan"): "project:pid",
    ("POST", "/api/sak/porto/{pid}/kastjes"): "project:pid",
    ("POST", "/api/sak/porto/kastjes/{kid}/intrekken"): "kastje:kid",
    ("GET", "/api/sak/porto/uitzendingen/{uid}/audio"): "uitzending:uid",
    ("PUT", "/api/sak/porto/uitzendingen/{uid}/tekst"): "uitzending:uid",
    ("POST", "/api/sak/porto/uitzendingen/{uid}/opnieuw"): "uitzending:uid",
    ("POST", "/api/sak/porto/{pid}/melding"): "project:pid",
    ("POST", "/api/sak/porto/koppel"): "body",           # melding in de body; het endpoint roept veld.binnen aan
    # beeld.py: camerabeeld en bodycams; alleen beheerder en centralist (het endpoint weigert de rest)
    ("GET", "/api/sak/beeld/{pid}"): "project:pid",
    ("PUT", "/api/sak/beeld/{pid}/aan"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/bronnen"): "project:pid",
    ("PUT", "/api/sak/beeld/{pid}/bronnen"): "project:pid",
    ("PUT", "/api/sak/beeld/bronnen/{bid}"): "beeldbron:bid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/intrekken"): "beeldbron:bid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/kijken"): "beeldbron:bid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/luisteren"): "beeldbron:bid",
    ("GET", "/api/sak/beeld/bronnen/{bid}/opnames"): "beeldbron:bid",
    ("GET", "/api/sak/beeld/opnames/{oid}/download"): "beeldopname:oid",
    ("POST", "/api/sak/beeld/opnames/{oid}/bewaren"): "beeldopname:oid",
    ("PUT", "/api/sak/beeld/{pid}/opslag"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/uitnodigen"): "project:pid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/knippen"): "beeldbron:bid",
    ("GET", "/api/sak/beeld/bronnen/{bid}/knipsels"): "beeldbron:bid",
    ("GET", "/api/sak/beeld/knipsels/{eid}/download"): "beeldknip:eid",
    ("GET", "/api/sak/beeld/knipsels/{eid}"): "beeldknip:eid",
    ("POST", "/api/sak/beeld/opnames/{oid}/rustig"): "beeldopname:oid",
    ("GET", "/api/sak/beeld/{pid}/qr"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/qr"): "project:pid",
    ("POST", "/api/sak/beeld/qr/{qid}/intrekken"): "beeldqr:qid",
    ("POST", "/api/sak/beeld/opnames/{oid}/wissen"): "beeldopname:oid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/wissen"): "beeldbron:bid",
    ("POST", "/api/sak/beeld/{pid}/wissen"): "project:pid",
    ("GET", "/api/sak/beeld/{pid}/ai"): "project:pid",
    ("PUT", "/api/sak/beeld/{pid}/ai"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/zoeken"): "project:pid",
    ("GET", "/api/sak/beeld/{pid}/zoeken"): "project:pid",
    ("POST", "/api/sak/beeld/zoeken/{zid}/stoppen"): "beeldzoek:zid",
    ("POST", "/api/sak/beeld/treffers/{tid}/oordeel"): "beeldtreffer:tid",
    ("GET", "/api/sak/beeld/treffers/{tid}/beeld"): "beeldtreffer:tid",
    ("GET", "/api/sak/beeld/{pid}/kastjes"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/kastjes"): "project:pid",
    ("POST", "/api/sak/beeld/kastjes/{kid}/intrekken"): "beeldkastje:kid",
    ("PUT", "/api/sak/beeld/bronnen/{bid}/lan"): "beeldbron:bid",
    ("POST", "/api/sak/beeld/bronnen/{bid}/test"): "beeldbron:bid",
    ("GET", "/api/sak/beeld/{pid}/bolo"): "project:pid",
    ("POST", "/api/sak/beeld/{pid}/bolo"): "project:pid",
    ("POST", "/api/sak/beeld/bolo/{bid}/stoppen"): "beeldbolo:bid",
    ("POST", "/api/sak/beeld/bolo/{bid}/aanvullen"): "beeldbolo:bid",
    ("POST", "/api/sak/beeld/bolo-treffers/{tid}/oordeel"): "bolotreffer:tid",
    ("GET", "/api/sak/beeld/bolo-treffers/{tid}/beeld"): "bolotreffer:tid",
    # telefoon.py: de lijn (nummer bij Twilio) is van de installatie; een fragment hoort bij een evenement
    ("GET", "/api/sak/telefoon"): "systeem",
    ("PUT", "/api/sak/telefoon"): "systeem",
    ("GET", "/api/sak/telefoon/fragmenten/{fid}/audio"): "telefoonfragment:fid",
    # standaardtaken.py
    ("GET", "/api/sak/standaardtaken"): "q",
    ("POST", "/api/sak/standaardtaken"): "body",
    ("PUT", "/api/sak/standaardtaken/{tid}"): "standaardtaak:tid",
    ("DELETE", "/api/sak/standaardtaken/{tid}"): "standaardtaak:tid",
    ("POST", "/api/sak/standaardtaken/{tid}/herhalen"): "standaardtaak:tid",
    ("POST", "/api/sak/standaardtaken/{tid}/zetten"): "standaardtaak:tid",
    # sleutels.py en de AI-agent: sleutels en model zijn van de installatie
    ("GET", "/api/sak/systeem"): "systeem",
    ("POST", "/api/sak/systeem/ontgrendel"): "systeem",
    ("POST", "/api/sak/systeem/vergrendel"): "systeem",
    ("PUT", "/api/sak/systeem/{naam}"): "systeem",
    ("DELETE", "/api/sak/systeem/{naam}"): "systeem",
    ("POST", "/api/sak/systeem/test/{dienst}"): "systeem",
    ("GET", "/api/sak/systeem/ai/proef"): "systeem",
    ("POST", "/api/sak/systeem/ai/proef"): "systeem",
    ("GET", "/api/sak/systeem/ai/leren"): ("systeem", "q"),
    ("PUT", "/api/sak/systeem/ai/instructie"): ("systeem", "body"),
    ("POST", "/api/sak/systeem/ai/voorbeeld"): ("systeem", "body"),
    ("GET", "/api/sak/systeem/ai/testset"): "systeem",
    ("POST", "/api/sak/systeem/ai/testset"): "systeem",
    ("POST", "/api/sak/systeem/ai/testset/plak"): "systeem",
    ("DELETE", "/api/sak/systeem/ai/testset/{tid}"): "systeem",
    ("GET", "/api/sak/systeem/ai/voorstellen"): ("systeem", "q"),
    ("PUT", "/api/sak/systeem/ai/voorstellen"): ("systeem", "body"),
    # ai_voorstel.py: de voorstellen in de meldkamer
    ("GET", "/api/sak/ai/voorstellen"): "q",
    ("POST", "/api/sak/ai/voorstellen/{vid}/overnemen"): "ai_voorstel:vid",
    ("POST", "/api/sak/ai/voorstellen/{vid}/negeren"): "ai_voorstel:vid",
    # ruimte.py zelf
    ("GET", "/api/sak/ruimte"): "vrij",                 # de eigen ruimte en wie er binnenkwam
    ("GET", "/api/sak/ruimtes"): "superadmin",
    ("POST", "/api/sak/ruimtes"): "superadmin",
    ("PUT", "/api/sak/ruimtes/{rid}"): "superadmin",
    ("POST", "/api/sak/ruimtes/{rid}/beheerders"): "superadmin",
    ("POST", "/api/sak/ruimtes/{rid}/toegang"): "superadmin",
    ("POST", "/api/sak/ruimtes/toegang/stoppen"): "superadmin",
}
# Beheer per evenement: alles onder /api/sak/beheer/{pid} hoort bij dat evenement.
BEHEER_VOORVOEGSEL = "/api/sak/beheer/{pid}"

# Hoe de ruimte van een padstuk te vinden is.
_VIA_PROJECT = ("select o.ruimte_id from {t} x join ssot.project p on p.id = x.project_id"
                " join ssot.opdrachtgever o on o.id = p.opdrachtgever_id where x.id = %s")
_VIA_OPDRACHTGEVER = ("select o.ruimte_id from {t} x join ssot.opdrachtgever o on o.id = x.opdrachtgever_id"
                      " where x.id = %s")
_ZOEK = {
    "project": "select o.ruimte_id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
               " where p.id = %s",
    "opdrachtgever": "select ruimte_id from ssot.opdrachtgever where id = %s",
    "materiaal": "select ruimte_id from sak.materiaal where id = %s",
    "melding": _VIA_PROJECT.format(t="sak.melding"),
    "ai_voorstel": _VIA_PROJECT.format(t="sak.ai_voorstel"),
    "opdracht": _VIA_PROJECT.format(t="sak.opdracht"),
    "bericht": _VIA_PROJECT.format(t="sak.bericht"),
    "samenvoeging": _VIA_PROJECT.format(t="sak.samenvoeging"),
    "incident": _VIA_PROJECT.format(t="sak.incident"),
    "uitvraag": _VIA_PROJECT.format(t="sak.uitvraag"),
    "gevonden": _VIA_PROJECT.format(t="sak.gevonden"),
    "dienst": _VIA_PROJECT.format(t="sak.dienst"),
    "overdracht": _VIA_PROJECT.format(t="sak.overdracht"),
    "shift": _VIA_PROJECT.format(t="sak.shift"),
    "gesprek": _VIA_PROJECT.format(t="sak.gesprek"),
    "contact": _VIA_PROJECT.format(t="sak.whatsapp_contact"),
    "whatsapptaak": _VIA_PROJECT.format(t="sak.whatsapp_taak"),
    "standaardtaak": _VIA_PROJECT.format(t="sak.standaardtaak"),
    "kastje": _VIA_PROJECT.format(t="sak.porto_kastje"),
    "uitzending": _VIA_PROJECT.format(t="sak.porto_uitzending"),
    "beeldbron": _VIA_PROJECT.format(t="sak.beeld_bron"),
    "beeldopname": _VIA_PROJECT.format(t="sak.beeld_opname"),
    "beeldqr": _VIA_PROJECT.format(t="sak.beeld_qr"),
    "beeldknip": _VIA_PROJECT.format(t="sak.beeld_export"),
    "beeldzoek": _VIA_PROJECT.format(t="sak.beeld_zoek"),
    "beeldtreffer": ("select o.ruimte_id from sak.beeld_treffer x join sak.beeld_zoek z on z.id = x.zoek_id"
                     " join ssot.project p on p.id = z.project_id join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                     " where x.id = %s"),
    "beeldbolo": _VIA_PROJECT.format(t="sak.beeld_bolo"),
    "beeldkastje": _VIA_PROJECT.format(t="sak.beeld_kastje"),
    "bolotreffer": ("select o.ruimte_id from sak.beeld_bolo_treffer x join sak.beeld_bolo z on z.id = x.bolo_id"
                    " join ssot.project p on p.id = z.project_id join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                    " where x.id = %s"),
    "telefoonfragment": _VIA_PROJECT.format(t="sak.telefoon_fragment"),
    "persoon": _VIA_OPDRACHTGEVER.format(t="sak.persoon"),
    "sanctie": _VIA_OPDRACHTGEVER.format(t="sak.sanctie"),
}

NIET_GEVONDEN = {"fout": "Dit bestaat niet."}


def regel(methode: str, pad: str):
    if (methode, pad) in ROUTES:
        return ROUTES[(methode, pad)]
    if pad == BEHEER_VOORVOEGSEL or pad.startswith(BEHEER_VOORVOEGSEL + "/"):
        return "project:pid"
    return None


# ------------------------------------------------------------------ wie mag waar

def hoofdruimte(con) -> uuid.UUID:
    return con.execute("select sak.hoofdruimte() as id").fetchone()["id"]


def open_toegang(con, gid):
    return con.execute(
        "select t.*, r.naam from sak.ruimte_toegang t join sak.ruimte r on r.id = t.ruimte_id"
        " where t.gebruiker_id = %s and t.gestopt is null and t.tot > now() order by t.van desc limit 1",
        (gid,)).fetchone()


def zet(request: Request, g: dict) -> None:
    """Voor een centralist of beheerder: bepaal de ruimte, de evenementen daarin,
    en controleer deze route. Weigert met 403/404."""
    with pool().connection() as con:
        eigen = g.get("ruimte_id") or hoofdruimte(con)
        actief, toegang = eigen, None
        if g.get("superadmin"):
            toegang = open_toegang(con, g["id"])
            if toegang:
                actief = toegang["ruimte_id"]
        r = con.execute("select id, naam, hoofd from sak.ruimte where id = %s", (actief,)).fetchone()
        g["ruimte"] = r["id"]
        g["ruimteNaam"] = r["naam"]
        g["hoofdruimte"] = r["hoofd"]
        g["noodtoegang"] = ({"ruimte": r["naam"], "tot": toegang["tot"].isoformat(), "reden": toegang["reden"]}
                            if toegang else None)
        g["routeProjecten"] = {x["id"] for x in con.execute(
            "select p.id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
            " where o.ruimte_id = %s", (actief,))}
        _controleer(con, request, g)


def _controleer(con, request: Request, g: dict) -> None:
    route = request.scope.get("route")
    pad = getattr(route, "path", "")
    r = regel(request.method, pad)
    if r is None:
        # Niet op de lijst: dicht. test_ruimtes.py vangt dit al vóór de server.
        raise HTTPException(403, {"fout": "Deze route heeft nog geen ruimtecontrole."})
    for stuk in (r if isinstance(r, tuple) else (r,)):
        if stuk in ("vrij", "lijst", "body"):
            continue
        if stuk == "superadmin":
            if not g.get("superadmin"):
                raise HTTPException(403, {"fout": "Alleen de superadmin richt ruimtes in."})
            continue
        if stuk == "systeem":
            # Een centralist weigert het endpoint zelf al, in zijn eigen woorden.
            if g.get("sakRol") == "beheerder" and not (g.get("superadmin") or g.get("hoofdruimte")):
                raise HTTPException(403, {"fout": "Dit geldt voor heel SAK, niet voor één bedrijf: alleen de beheerder van SAK."})
            continue
        if stuk in ("q", "q?"):
            waarde = request.query_params.get("project")
            if not waarde:
                if stuk == "q":
                    raise HTTPException(422, {"fout": "Kies een evenement."})
                continue
            try:
                project = uuid.UUID(waarde)
            except ValueError:
                raise HTTPException(422, {"fout": "Kies een evenement."})
            if project not in g["routeProjecten"]:
                raise HTTPException(404, NIET_GEVONDEN)
            continue
        soort, param = stuk.split(":")
        try:
            sleutel = uuid.UUID(str(request.path_params[param]))
        except (ValueError, KeyError):
            raise HTTPException(404, NIET_GEVONDEN)
        rij = con.execute(_ZOEK[soort], (sleutel,)).fetchone()
        if rij is None:
            continue   # bestaat niet: het endpoint zegt zelf 404, in zijn eigen woorden
        if rij["ruimte_id"] != g["ruimte"]:
            raise HTTPException(404, NIET_GEVONDEN)


def opdrachtgever_binnen(g: dict, opdrachtgever_id) -> None:
    """Voor een opdrachtgever in de body (of een lijst die daarop filtert)."""
    if g.get("ruimte") is None:
        return   # meldkamer vanuit het veld: die gaat via de evenementen
    with pool().connection() as con:
        r = con.execute("select ruimte_id from ssot.opdrachtgever where id = %s", (opdrachtgever_id,)).fetchone()
    if r is None or r["ruimte_id"] != g["ruimte"]:
        raise HTTPException(404, NIET_GEVONDEN)


def projecten_filter(g: dict) -> list | None:
    """Voor SQL: `project_id = any(%s)`, of None als er niets te filteren valt."""
    rp = g.get("routeProjecten")
    return None if rp is None else list(rp)


# ------------------------------------------------------------------ superadmin: ruimtes

def superadmin(request: Request, g: dict) -> dict:
    if not g.get("superadmin"):
        raise HTTPException(403, {"fout": "Alleen de superadmin richt ruimtes in."})
    return g


def _code(con, g: dict, code: str, ip: str) -> None:
    """Tweestapscode, met dezelfde blokkade als inloggen."""
    r = con.execute("select id, totp_geheim, mislukt, geblokkeerd_tot from auth.gebruiker where id = %s",
                    (g["id"],)).fetchone()
    if r["geblokkeerd_tot"] and r["geblokkeerd_tot"] > nu():
        _weiger(con, 401, {"fout": "Te veel foute codes. Probeer het over een kwartier opnieuw."})
    if not r["totp_geheim"] or not pyotp.TOTP(r["totp_geheim"]).verify((code or "").strip(), valid_window=1):
        _mislukt(con, {"id": r["id"], "mislukt": r["mislukt"]}, ip, "ruimte.code_fout")
        _weiger(con, 401, {"fout": "Deze code klopt niet."})
    con.execute("update auth.gebruiker set mislukt = 0 where id = %s", (g["id"],))


def nieuwe_beheerder(con, ruimte_id, naam: str, email: str) -> dict:
    """Een nieuw beheerdersaccount in deze ruimte. Wachtwoord en tweestaps-QR één keer."""
    email = email.strip()
    if "@" not in email:
        raise HTTPException(422, {"fout": "Dit is geen e-mailadres."})
    if con.execute("select 1 from auth.gebruiker where lower(email) = lower(%s)", (email,)).fetchone():
        # Een bestaand account verhuist niet stil naar een andere ruimte.
        raise HTTPException(409, {"fout": "Dit e-mailadres heeft al een account. Kies een ander adres."})
    gid = uuid.uuid4()
    wachtwoord = secrets.token_urlsafe(12)
    geheim = pyotp.random_base32()
    con.execute("insert into auth.gebruiker (id, naam, email, wachtwoord_hash, totp_geheim, rollen, ruimte_id)"
                " values (%s, %s, %s, %s, %s, '{\"sak\": \"beheerder\"}', %s)",
                (gid, naam.strip(), email, ph.hash(wachtwoord), geheim, ruimte_id))
    uri = pyotp.TOTP(geheim).provisioning_uri(name=email, issuer_name="SAK")
    return {"id": str(gid), "wachtwoord": wachtwoord, "otpauth": uri,
            "qr": segno.make(uri, error="m").svg_inline(scale=5, border=2)}


def _overzicht(con, g: dict) -> dict:
    rijen = con.execute("""
        select r.id, r.naam, r.hoofd, r.aangemaakt,
          (select count(*) from ssot.opdrachtgever o where o.ruimte_id = r.id) as opdrachtgevers,
          (select count(*) from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id
            where o.ruimte_id = r.id and p.status = 'Actief') as actief,
          (select coalesce(jsonb_agg(jsonb_build_object('naam', b.naam, 'email', b.email,
                    'ingetrokken', b.ingetrokken is not null) order by b.naam), '[]')
             from auth.gebruiker b where b.rollen->>'sak' = 'beheerder' and not b.superadmin
               and coalesce(b.ruimte_id, sak.hoofdruimte()) = r.id) as beheerders
        from sak.ruimte r order by r.hoofd desc, lower(r.naam)""").fetchall()
    t = open_toegang(con, g["id"])
    return {"ruimtes": [{"id": str(r["id"]), "naam": r["naam"], "hoofd": r["hoofd"],
                         "aangemaakt": r["aangemaakt"].isoformat(), "opdrachtgevers": r["opdrachtgevers"],
                         "actief": r["actief"], "beheerders": r["beheerders"]} for r in rijen],
            "toegang": {"ruimteId": str(t["ruimte_id"]), "ruimte": t["naam"], "reden": t["reden"],
                        "van": t["van"].isoformat(), "tot": t["tot"].isoformat()} if t else None,
            "geschiedenis": _toegangen(con, None)}


def _toegangen(con, ruimte_id) -> list[dict]:
    rijen = con.execute(
        "select t.van, t.tot, t.gestopt, t.reden, r.naam as ruimte, g.naam from sak.ruimte_toegang t"
        " join sak.ruimte r on r.id = t.ruimte_id join auth.gebruiker g on g.id = t.gebruiker_id"
        " where %s::uuid is null or t.ruimte_id = %s order by t.van desc limit 50", (ruimte_id, ruimte_id)).fetchall()
    return [{"van": r["van"].isoformat(), "tot": (min(r["tot"], r["gestopt"]) if r["gestopt"] else r["tot"]).isoformat(),
             "lopend": r["gestopt"] is None and r["tot"] > nu(), "reden": r["reden"], "ruimte": r["ruimte"],
             "door": r["naam"]} for r in rijen]


from .meldkamer import sak_gebruiker  # noqa: E402  (meldkamer importeert ruimte)


def _superadmin(request: Request, g: dict = Depends(sak_gebruiker)) -> dict:
    return superadmin(request, g)


@router.get("/api/sak/ruimte")
def eigen_ruimte(g: dict = Depends(sak_gebruiker)):
    """De eigen ruimte, en elke keer dat de superadmin er met noodtoegang in kwam.
    Alleen voor de beheerder: zo ziet hij wie er bij zijn gegevens was."""
    if g.get("ruimte") is None or g.get("sakRol") != "beheerder":
        raise HTTPException(403, {"fout": "Alleen voor de beheerder."})
    with pool().connection() as con:
        return {"ruimte": {"id": str(g["ruimte"]), "naam": g["ruimteNaam"], "hoofd": g["hoofdruimte"]},
                "superadmin": bool(g.get("superadmin")), "noodtoegang": g.get("noodtoegang"),
                "toegangen": [] if g.get("superadmin") else _toegangen(con, g["ruimte"])}


@router.get("/api/sak/ruimtes")
def ruimtes(g: dict = Depends(_superadmin)):
    with pool().connection() as con:
        return _overzicht(con, g)


class NieuweRuimte(BaseModel):
    naam: str = Field(min_length=2, max_length=80)
    beheerderNaam: str = Field(min_length=2, max_length=80)
    beheerderEmail: str = Field(min_length=3, max_length=200)
    code: str = Field(max_length=12)


def _naam_vrij(con, naam: str, behalve=None) -> str:
    naam = " ".join(naam.split())
    if len(naam) < 2:
        raise HTTPException(422, {"fout": "Geef de ruimte een naam."})
    if con.execute("select 1 from sak.ruimte where lower(naam) = lower(%s) and id is distinct from %s",
                   (naam, behalve)).fetchone():
        raise HTTPException(409, {"fout": "Er is al een ruimte met deze naam."})
    return naam


@router.post("/api/sak/ruimtes")
def ruimte_maken(body: NieuweRuimte, request: Request, g: dict = Depends(_superadmin)):
    """Een nieuwe ruimte met haar eerste beheerder. Die richt de rest zelf in."""
    ip = _ip(request)
    with pool().connection() as con:
        _code(con, g, body.code, ip)
        naam = _naam_vrij(con, body.naam)
        rid = uuid.uuid4()
        con.execute("insert into sak.ruimte (id, naam, door) values (%s, %s, %s)", (rid, naam, g["id"]))
        nieuw = nieuwe_beheerder(con, rid, body.beheerderNaam, body.beheerderEmail)
        _audit(con, g["id"], "ruimte.aangemaakt", ip, ruimte=str(rid), naam=naam, beheerder=nieuw["id"])
        return {"id": str(rid), "beheerder": nieuw} | _overzicht(con, g)


class Hernoem(BaseModel):
    naam: str = Field(min_length=2, max_length=80)


@router.put("/api/sak/ruimtes/{rid}")
def ruimte_hernoemen(rid: uuid.UUID, body: Hernoem, request: Request, g: dict = Depends(_superadmin)):
    with pool().connection() as con:
        if not con.execute("select 1 from sak.ruimte where id = %s", (rid,)).fetchone():
            raise HTTPException(404, NIET_GEVONDEN)
        naam = _naam_vrij(con, body.naam, rid)
        con.execute("update sak.ruimte set naam = %s where id = %s", (naam, rid))
        _audit(con, g["id"], "ruimte.hernoemd", _ip(request), ruimte=str(rid), naam=naam)
        return _overzicht(con, g)


class NieuweBeheerder(BaseModel):
    naam: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=3, max_length=200)
    code: str = Field(max_length=12)


@router.post("/api/sak/ruimtes/{rid}/beheerders")
def beheerder_erbij(rid: uuid.UUID, body: NieuweBeheerder, request: Request, g: dict = Depends(_superadmin)):
    """Nog een beheerder, bijvoorbeeld als de eerste zijn account kwijt is."""
    ip = _ip(request)
    with pool().connection() as con:
        if not con.execute("select 1 from sak.ruimte where id = %s", (rid,)).fetchone():
            raise HTTPException(404, NIET_GEVONDEN)
        _code(con, g, body.code, ip)
        nieuw = nieuwe_beheerder(con, rid, body.naam, body.email)
        _audit(con, g["id"], "ruimte.beheerder", ip, ruimte=str(rid), beheerder=nieuw["id"])
        return {"beheerder": nieuw} | _overzicht(con, g)


class Toegang(BaseModel):
    reden: str = Field(min_length=3, max_length=300)
    code: str = Field(max_length=12)


@router.post("/api/sak/ruimtes/{rid}/toegang")
def noodtoegang(rid: uuid.UUID, body: Toegang, request: Request, g: dict = Depends(_superadmin)):
    """In een andere ruimte stappen. Alles wat je daarna ziet en doet, is in die
    ruimte; je eigen ruimte zie je weer na Stoppen of na vier uur."""
    ip = _ip(request)
    reden = " ".join(body.reden.split())
    if len(reden) < 3:
        raise HTTPException(422, {"fout": "Schrijf op waarom je erin moet."})
    with pool().connection() as con:
        r = con.execute("select id, naam from sak.ruimte where id = %s", (rid,)).fetchone()
        if r is None:
            raise HTTPException(404, NIET_GEVONDEN)
        _code(con, g, body.code, ip)
        # Eén ruimte tegelijk: een lopende toegang stopt.
        con.execute("update sak.ruimte_toegang set gestopt = now() where gebruiker_id = %s and gestopt is null"
                    " and tot > now()", (g["id"],))
        eigen = g.get("ruimte_id") or hoofdruimte(con)
        if rid != eigen:
            con.execute("insert into sak.ruimte_toegang (id, ruimte_id, gebruiker_id, reden, tot)"
                        " values (%s, %s, %s, %s, %s)", (uuid.uuid4(), rid, g["id"], reden, nu() + NOODTOEGANG))
        _audit(con, g["id"], "ruimte.noodtoegang", ip, ruimte=str(rid), naam=r["naam"], reden=reden)
        return _overzicht(con, g)


@router.post("/api/sak/ruimtes/toegang/stoppen")
def toegang_stoppen(request: Request, g: dict = Depends(_superadmin)):
    with pool().connection() as con:
        n = con.execute("update sak.ruimte_toegang set gestopt = now() where gebruiker_id = %s and gestopt is null"
                        " and tot > now() returning ruimte_id", (g["id"],)).fetchall()
        if n:
            _audit(con, g["id"], "ruimte.noodtoegang_gestopt", _ip(request), ruimte=str(n[0]["ruimte_id"]))
        return _overzicht(con, g)
