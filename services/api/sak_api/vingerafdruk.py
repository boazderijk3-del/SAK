"""Hash en versienummer onder elk rapport (audit 13, Boaz 10-12-2026).

Elk rapport dat de server geeft, krijgt een vingerafdruk: de sha256 van de
inhoud (vaste JSON-vorm: gesorteerde sleutels, geen spaties) en de versie van
de software die het maakte. Dezelfde hash gaat in audit.log, zodat van een
uitdraai op papier later is na te gaan of hij zo uit SAK kwam en wanneer.

Een vastgelegd dienstrapport geeft dus elke keer dezelfde hash; een live
rapport verandert mee met wat er binnenkomt.
"""
import hashlib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path


def versie() -> str:
    """De commit van de live versie (Render zet RENDER_GIT_COMMIT), anders de bundel, anders 'ontwikkel'."""
    c = os.environ.get("RENDER_GIT_COMMIT")
    if c:
        return c[:7]
    st = os.environ.get("STATIC_DIR")
    if st and (Path(st) / "index.html").is_file():
        m = re.search(r'src="/assets/index-([^".]+)\.js"', (Path(st) / "index.html").read_text())
        if m:
            return "bundel " + m.group(1)
    return "ontwikkel"


def sha256(inhoud) -> str:
    vast = json.dumps(inhoud, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(vast.encode()).hexdigest()


def stempel(inhoud: dict, soort: str) -> dict:
    """inhoud + {"vingerafdruk": {...}}. De hash gaat over de inhoud zonder de vingerafdruk zelf."""
    schoon = {k: v for k, v in inhoud.items() if k != "vingerafdruk"}
    return {**schoon, "vingerafdruk": {"soort": soort, "sha256": sha256(schoon), "versie": versie(),
                                       "gemaakt": datetime.now(timezone.utc).isoformat()}}
