"""De stille test: drie modellen op dezelfde testset (plan 14-12-2026, fase 2).

Boaz 14-12: "testen gewoon bij Anthropic met de drie modellen, later kiezen we
degene die het het beste deed" en "het model dat het vaakst klopt, maar het
verschil moet significant zijn".

Niemand ziet deze voorstellen; er komt niets in de database en er gaat niets
naar buiten. De testset (`ai/testset.json`) bevat alleen oefen- en verzonnen
berichten, geen echte persoonsgegevens.

    pip install -r requirements.txt
    export ANTHROPIC_API_KEY=...            # of: ant auth login
    python -m sak_api.ai_proef overzicht    # de testset als tabel, om na te lopen
    python -m sak_api.ai_proef draai        # drie modellen, uitslag in ai/uitslag/

Wat telt (geen score die zich als oordeel voordoet, alleen tellingen):
- "kern goed": soort en plek allebei goed, bij berichten die een melding zijn;
- "alles goed": indeling, soort, plek, prioriteit en dubbele melding goed;
- "P1 gemist": de meldkamer zou P1 geven, het voorstel niet. Moet 0 zijn.
Poort voor de volgende fase: kern goed in minstens 9 van de 10, P1 gemist = 0.

Een model wint alleen bij een DUIDELIJK verschil: minstens 5 per 100 berichten
vaker alles goed, en de tekentoets op de berichten waar ze verschillen geeft
p < 0,05. Anders wint het goedkoopste van de modellen die niet duidelijk
slechter zijn (mijn uitwerking van "significant", nog niet door Boaz bevestigd).
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from . import taalmodel as tm

MAP = Path(__file__).resolve().parent.parent / "ai"
TESTSET = MAP / "testset.json"

# Van goedkoop naar duur. Prijzen per 1M tokens (Anthropic-API, november 2026):
# invoer, uitvoer, uit de cache gelezen, in de cache geschreven.
MODELLEN = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-sonnet-5-5": (2.00, 10.00, 0.10, 2.50),
    "claude-opus-5-5": (4.00, 20.00, 0.20, 5.00),
}
DUIDELIJK_PER_100 = 5
ALFA = 0.05


def laad(pad: Path = TESTSET) -> dict:
    return json.loads(pad.read_text(encoding="utf-8"))


def context(ts: dict, item: dict) -> tm.Context:
    """Met de werkinstructie en voorbeelden van een project als die in ts staan
    (ai_leren.testset). Een testbericht dat zelf een voorbeeld is, krijgt zichzelf
    niet als voorbeeld mee: anders meet je alleen of het model kan overschrijven."""
    eigen = item.get("voorbeeld_id")
    return tm.Context(soorten=ts["soorten"], plekken=ts["plekken"], open_meldingen=item.get("open_meldingen", []),
                      instructie=ts.get("instructie", ""),
                      voorbeelden=[v for v in ts.get("voorbeelden", []) if not eigen or v.get("id") != eigen])


def beoordeel(item: dict, v: tm.Voorstel | None) -> dict:
    """Per bericht: wat klopt er. Bij een bericht of routine telt alleen de indeling."""
    exp = item["verwacht"]
    is_melding = exp["indeling"] in ("melding", "informatie")
    if v is None:
        return {"indeling": False, "soort": False, "plek": False, "prioriteit": False, "dubbel": False,
                "kern": False, "alles": False, "p1_gemist": is_melding and exp["prioriteit"] == "P1", "melding": is_melding}
    r = {"indeling": v.indeling == exp["indeling"], "melding": is_melding}
    if is_melding:
        r |= {"soort": v.soort == exp["soort"], "plek": v.plek == exp["plek"],
              "prioriteit": v.prioriteit == exp["prioriteit"], "dubbel": v.dubbel == exp["dubbel"]}
        r["kern"] = r["soort"] and r["plek"]
        r["alles"] = all(r[k] for k in ("indeling", "soort", "plek", "prioriteit", "dubbel"))
        r["p1_gemist"] = exp["prioriteit"] == "P1" and (v.prioriteit != "P1" or v.indeling not in ("melding", "informatie"))
    else:
        r |= {"soort": True, "plek": True, "prioriteit": True, "dubbel": True, "kern": True,
              "alles": r["indeling"], "p1_gemist": False}
    return r


def tekentoets(b: int, c: int) -> float:
    """Tweezijdige tekentoets (exact, binomiaal met p = 1/2) op de berichten waar
    twee modellen verschillen: b keer alleen A goed, c keer alleen B goed."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    staart = sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return min(1.0, 2 * staart)


def vergelijk(a: list[bool], b: list[bool]) -> dict:
    alleen_a = sum(1 for x, y in zip(a, b) if x and not y)
    alleen_b = sum(1 for x, y in zip(a, b) if y and not x)
    n = len(a)
    verschil = sum(a) - sum(b)
    p = tekentoets(alleen_a, alleen_b)
    return {"alleen_a": alleen_a, "alleen_b": alleen_b, "verschil": verschil, "p": p,
            "a_duidelijk_beter": verschil >= math.ceil(DUIDELIJK_PER_100 * n / 100) and p < ALFA}


def kies(uitslag: dict[str, list[bool]]) -> tuple[str, str]:
    """Het model dat het vaakst alles goed had, tenzij een goedkoper model niet
    duidelijk slechter is: dan dat goedkopere. Geeft (model, uitleg)."""
    volgorde = [m for m in MODELLEN if m in uitslag] + [m for m in uitslag if m not in MODELLEN]
    beste = max(volgorde, key=lambda m: (sum(uitslag[m]), -volgorde.index(m)))
    if len(volgorde) == 1:
        return beste, f"{beste} was het enige model in de test; er is niets om mee te vergelijken."
    if beste == volgorde[0]:
        return beste, f"{beste} had het vaakst alles goed en is ook het goedkoopste."
    for m in volgorde:            # van goedkoop naar duur
        if m == beste:
            return beste, f"{beste} had het vaakst alles goed, en duidelijk vaker dan elk goedkoper model."
        if not vergelijk(uitslag[beste], uitslag[m])["a_duidelijk_beter"]:
            return m, (f"{beste} had het vaakst alles goed, maar niet duidelijk vaker dan {m}; "
                       f"daarom het goedkopere {m}.")
    return beste, ""


def kosten(model: str, a: tm.Antwoord) -> float:
    pin, puit, plees, pschrijf = MODELLEN.get(model, (0, 0, 0, 0))
    return (a.invoer_tokens * pin + a.uitvoer_tokens * puit + a.cache_gelezen * plees + a.cache_geschreven * pschrijf) / 1e6


def draai_model(model: tm.Taalmodel, ts: dict, parallel: int = 4, bij_elk=None) -> list[dict]:
    teller = [0]
    slot = threading.Lock()

    def een(item):
        r = _een(item)
        if bij_elk:
            with slot:
                teller[0] += 1
                bij_elk(teller[0])
        return r

    def _een(item):
        v, a = tm.voorstel(model, item["berichten"], item["kanaal"], context(ts, item))
        return {"id": item["id"], "voorstel": v.als_dict() if v else None, "fout": a.fout,
                "beoordeling": beoordeel(item, v), "kosten": kosten(model.naam, a), "seconden": round(a.seconden, 2),
                "tokens": {"in": a.invoer_tokens, "uit": a.uitvoer_tokens, "cache_lezen": a.cache_gelezen,
                           "cache_schrijven": a.cache_geschreven}}
    # Het eerste bericht apart: dan staat het vaste deel in de cache voor de rest.
    items = ts["items"]
    eerste = [een(items[0])] if items else []
    with ThreadPoolExecutor(max_workers=parallel) as pool:
        return eerste + list(pool.map(een, items[1:]))


def samenvatting(regels: list[dict]) -> dict:
    meld = [r for r in regels if r["beoordeling"]["melding"]]
    tel = lambda rs, k: sum(1 for r in rs if r["beoordeling"][k])  # noqa: E731
    return {
        "berichten": len(regels), "meldingen": len(meld),
        "alles_goed": tel(regels, "alles"), "kern_goed": tel(meld, "kern"),
        "indeling_goed": tel(regels, "indeling"), "soort_goed": tel(meld, "soort"), "plek_goed": tel(meld, "plek"),
        "prioriteit_goed": tel(meld, "prioriteit"), "dubbel_goed": tel(meld, "dubbel"),
        "p1_gemist": tel(regels, "p1_gemist"), "geen_voorstel": sum(1 for r in regels if r["voorstel"] is None),
        "gecorrigeerd": sum(1 for r in regels if r["voorstel"] and r["voorstel"]["correcties"]),
        "kosten_dollar": round(sum(r["kosten"] for r in regels), 4),
        "seconden_mediaan": sorted(r["seconden"] for r in regels)[len(regels) // 2] if regels else 0,
    }


def toets(ts: dict, uitslag: dict[str, list[dict]]) -> dict[str, list[dict]]:
    """Alleen het toetsdeel. Het oefendeel mag je lezen om de werkinstructie te
    schrijven; telt het mee, dan meet je je eigen spiekbriefje. Poort en keuze
    komen dus uit de toets. Een item zonder deel telt als toets."""
    ids = {i["id"] for i in ts["items"] if i.get("deel", "toets") == "toets"}
    return {m: [r for r in rs if r["id"] in ids] for m, rs in uitslag.items()}


def per_groep(ts: dict, uitslag: dict[str, list[dict]], veld: str) -> list[str]:
    """Tabelregels: per stijl of per deel, hoeveel alles goed en hoeveel P1 gemist."""
    groep = {i["id"]: i.get(veld) or "-" for i in ts["items"]}
    namen = sorted(set(groep.values()))
    modellen = list(uitslag)
    rg = [f"| {veld} | aantal | " + " | ".join(modellen) + " |", "|---|---|" + "---|" * len(modellen)]
    for g in namen:
        n = sum(1 for v in groep.values() if v == g)
        cellen = []
        for m in modellen:
            rs = [r for r in uitslag[m] if groep.get(r["id"]) == g]
            goed = sum(1 for r in rs if r["beoordeling"]["alles"])
            p1 = sum(1 for r in rs if r["beoordeling"]["p1_gemist"])
            cellen.append(f"{goed}/{len(rs)}" + (f", {p1} P1 gemist" if p1 else ""))
        rg.append(f"| {g} | {n} | " + " | ".join(cellen) + " |")
    return rg


def poort(s: dict) -> bool:
    return s["meldingen"] > 0 and s["kern_goed"] * 10 >= s["meldingen"] * 9 and s["p1_gemist"] == 0


def verslag(ts: dict, uitslag: dict[str, list[dict]]) -> str:
    getoetst = toets(ts, uitslag)
    sam = {m: samenvatting(r) for m, r in getoetst.items()}
    alles = {m: [r["beoordeling"]["alles"] for r in rs] for m, rs in getoetst.items()}
    keuze, uitleg = kies(alles)
    n = len(next(iter(getoetst.values())))
    n_oefen = len(ts["items"]) - n
    rg = [f"# Uitslag stille test AI-voorstel ({datetime.now():%d-%m-%Y %H:%M})", "",
          f"Toetsdeel: {n} berichten, waarvan {next(iter(sam.values()))['meldingen']} met een voorval"
          + (f" (plus {n_oefen} uit het oefendeel, die niet meetellen voor poort en keuze). " if n_oefen else ". ")
          + (ts.get("herkomst") or "Geen echte persoonsgegevens."), "",
          f"**Keuze volgens de regel:** {keuze}. {uitleg}", "",
          "| model | alles goed | kern goed (soort + plek) | P1 gemist | geen voorstel | gecorrigeerd door SAK | kosten testset | seconden (mediaan) | poort |",
          "|---|---|---|---|---|---|---|---|---|"]
    for m, s in sam.items():
        rg.append(f"| {m} | {s['alles_goed']}/{s['berichten']} | {s['kern_goed']}/{s['meldingen']} | {s['p1_gemist']} | "
                  f"{s['geen_voorstel']} | {s['gecorrigeerd']} | ${s['kosten_dollar']:.4f} | {s['seconden_mediaan']} | "
                  f"{'gehaald' if poort(s) else 'niet gehaald'} |")
    rg += ["", "Per veld (goed / aantal):", "", "| model | indeling | soort | plek | prioriteit | dubbel |", "|---|---|---|---|---|---|"]
    for m, s in sam.items():
        rg.append(f"| {m} | {s['indeling_goed']}/{s['berichten']} | {s['soort_goed']}/{s['meldingen']} | {s['plek_goed']}/{s['meldingen']} | "
                  f"{s['prioriteit_goed']}/{s['meldingen']} | {s['dubbel_goed']}/{s['meldingen']} |")
    if any(i.get("stijl") for i in ts["items"]):
        rg += ["", "Per stijl (alles goed, alle delen; hier zie je waar het model struikelt):", ""] + per_groep(ts, uitslag, "stijl")
    if n_oefen:
        rg += ["", "Oefen tegen toets (scoort het oefendeel veel hoger, dan is de werkinstructie te veel op die berichten geschreven):", ""] \
            + per_groep(ts, uitslag, "deel")
    modellen = list(uitslag)
    if len(modellen) > 1:
        rg += ["", "Twee aan twee (alles goed; tekentoets op de berichten waar ze verschillen):", "",
               "| A | B | alleen A goed | alleen B goed | verschil | p | A duidelijk beter |", "|---|---|---|---|---|---|---|"]
        for i, a in enumerate(modellen):
            for b in modellen[i + 1:]:
                v = vergelijk(alles[a], alles[b])
                w = vergelijk(alles[b], alles[a])
                beter = "ja" if v["a_duidelijk_beter"] else ("nee, B wel" if w["a_duidelijk_beter"] else "nee")
                rg.append(f"| {a} | {b} | {v['alleen_a']} | {v['alleen_b']} | {v['verschil']:+d} | {v['p']:.3f} | {beter} |")
    rg += ["", "## Fout per bericht", "", "Alleen berichten waar minstens één model niet alles goed had.", "",
           "| bericht | verwacht | " + " | ".join(modellen) + " |", "|---|---|" + "---|" * len(modellen)]
    per_id = {m: {r["id"]: r for r in rs} for m, rs in uitslag.items()}
    for item in ts["items"]:
        if all(per_id[m][item["id"]]["beoordeling"]["alles"] for m in modellen):
            continue
        e = item["verwacht"]
        cel = [f"{item['id']}: {' / '.join(item['berichten'])[:70]}", f"{e['indeling']}, {e['soort']}, {e['plek']}, {e['prioriteit']}, {e['dubbel']}"]
        for m in modellen:
            r = per_id[m][item["id"]]
            v = r["voorstel"]
            cel.append(f"FOUT: {r['fout']}" if v is None else
                       ("ok" if r["beoordeling"]["alles"] else f"{v['indeling']}, {v['soort']}, {v['plek']}, {v['prioriteit']}, {v['dubbel']}"))
        rg.append("| " + " | ".join(c.replace("|", "/") for c in cel) + " |")
    return "\n".join(rg) + "\n"


def overzicht(ts: dict) -> str:
    rg = ["# Testset AI-voorstel", "", ts["_uitleg"], "",
          "| id | kanaal | bericht | indeling | soort | plek | prio | dubbel | opmerking |", "|---|---|---|---|---|---|---|---|---|"]
    for it in ts["items"]:
        e = it["verwacht"]
        rg.append("| " + " | ".join(str(x).replace("|", "/") for x in (
            it["id"], it["kanaal"], " / ".join(it["berichten"]), e["indeling"], e["soort"], e["plek"],
            e["prioriteit"] or "", e["dubbel"], it.get("opmerking", ""))) + " |")
    return "\n".join(rg) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m sak_api.ai_proef")
    sub = ap.add_subparsers(dest="wat", required=True)
    sub.add_parser("overzicht")
    d = sub.add_parser("draai")
    d.add_argument("--modellen", default=",".join(MODELLEN))
    d.add_argument("--effort", default="low")
    d.add_argument("--parallel", type=int, default=4)
    d.add_argument("--uit", default=str(MAP / "uitslag"))
    a = ap.parse_args(argv)
    ts = laad()
    if a.wat == "overzicht":
        sys.stdout.write(overzicht(ts))
        return 0
    uitslag = {}
    for naam in a.modellen.split(","):
        print(f"{naam}: {len(ts['items'])} berichten ...", file=sys.stderr)
        uitslag[naam] = draai_model(tm.Anthropic(naam, effort=a.effort), ts, a.parallel)
    uit = Path(a.uit)
    uit.mkdir(parents=True, exist_ok=True)
    stempel = f"{datetime.now():%Y%m%d-%H%M}"
    (uit / f"uitslag-{stempel}.json").write_text(json.dumps(uitslag, ensure_ascii=False, indent=1), encoding="utf-8")
    tekst = verslag(ts, uitslag)
    (uit / f"uitslag-{stempel}.md").write_text(tekst, encoding="utf-8")
    sys.stdout.write(tekst)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
