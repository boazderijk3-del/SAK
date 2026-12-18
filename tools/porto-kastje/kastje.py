#!/usr/bin/env python3
"""Porto-kastje voor SAK: luistert naar een portofoon of basisstation, knipt elke
uitzending los en stuurt hem naar SAK (porto.py). Alleen de standaardbibliotheek
van Python 3.10+, zodat het op een Raspberry Pi of een oude laptop draait.

Het geluid komt binnen als ruwe PCM (16-bit, mono, 16 kHz) op stdin, of via
--bron met een opnamecommando. Zie README.md voor de kabel en de commando's.

    arecord -D plughw:1 -f S16_LE -r 16000 -c 1 -t raw | python3 kastje.py --server https://… --kanaal 1
    python3 kastje.py --server https://… --bron "ffmpeg -f dshow -i audio=\"Line In\" -ac 1 -ar 16000 -f s16le -"

Hoe een uitzending wordt herkend (VOX): het geluid gaat boven --drempel. Hij
loopt door tot het --naloop lang stil is (een korte adempauze knipt hem niet).
Een stukje van vóór het begin (--voorloop) gaat mee, zodat het eerste woord
er heel in staat. Korter dan --min = een klik of ruis, die gaat weg.

Valt het internet weg, dan blijven de uitzendingen in --map staan en gaan ze
later alsnog, oudste eerst. Elke uitzending heeft een eigen id: twee keer
versturen geeft in SAK geen dubbele regel.
"""
import argparse
import array
import collections
import io
import json
import math
import os
import shlex
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

VERSIE = "1"
RATE = 16000
FRAME_MS = 20
FRAME = RATE * FRAME_MS // 1000          # samples per frame
FRAME_BYTES = FRAME * 2


def niveau(pcm: bytes) -> float:
    """RMS van een stuk 16-bit PCM, 0..1."""
    s = array.array("h")
    s.frombytes(pcm[: len(pcm) // 2 * 2])
    if sys.byteorder == "big":
        s.byteswap()
    if not s:
        return 0.0
    return math.sqrt(sum(x * x for x in s) / len(s)) / 32768.0


class Knipper:
    """Knipt een stroom frames in uitzendingen. Puur: geen klok, geen bestanden;
    de tijd volgt uit het aantal frames sinds `begin`."""

    def __init__(self, begin: datetime, drempel=0.02, naloop_ms=800, voorloop_ms=300, min_ms=400, max_s=60):
        self.begin, self.drempel = begin, drempel
        self.naloop = max(1, naloop_ms // FRAME_MS)
        self.voor = collections.deque(maxlen=max(0, voorloop_ms // FRAME_MS))
        self.min = max(1, min_ms // FRAME_MS)
        self.max = max_s * 1000 // FRAME_MS
        self.n = 0                      # frames gezien
        self.bezig: list[bytes] | None = None
        self.start = 0                  # framenummer van het begin van de uitzending
        self.stil = 0
        self.luid = 0
        self.piek = 0.0                 # hoogste niveau sinds de laatste vraag (voor de hartslag)

    def _klaar(self):
        stuk, start = self.bezig, self.start
        # De naloop (stilte) hoort er niet meer bij, op een kort staartje na.
        if self.stil:
            stuk = stuk[: len(stuk) - max(0, self.stil - 5)]
        luid, self.bezig, self.stil, self.luid = self.luid, None, 0, 0
        if luid < self.min:
            return None
        t = self.begin + timedelta(milliseconds=start * FRAME_MS)
        return {"begin": t, "pcm": b"".join(stuk), "duur_ms": len(stuk) * FRAME_MS}

    def voer(self, frame: bytes):
        """Eén frame erin; geeft een uitzending terug als er net een af is, anders None."""
        lv = niveau(frame)
        self.piek = max(self.piek, lv)
        self.n += 1
        if self.bezig is None:
            if lv >= self.drempel:
                self.bezig = list(self.voor) + [frame]
                self.start = self.n - len(self.bezig)
                self.luid, self.stil = 1, 0
                self.voor.clear()
            else:
                self.voor.append(frame)
            return None
        self.bezig.append(frame)
        if lv >= self.drempel:
            self.luid += 1
            self.stil = 0
        else:
            self.stil += 1
        if self.stil >= self.naloop or len(self.bezig) >= self.max:
            return self._klaar()
        return None

    def sluit(self):
        return self._klaar() if self.bezig else None


def wav(pcm: bytes) -> bytes:
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return b.getvalue()


def bewaar(map_: Path, u: dict, kanaal: str) -> Path:
    """Eerst naar schijf, pas daarna versturen: zo raakt bij een storing niets kwijt."""
    uid = str(uuid.uuid4())
    meta = {"id": uid, "begin": u["begin"].isoformat(), "duur": u["duur_ms"], "kanaal": kanaal}
    (map_ / f"{uid}.wav.tmp").write_bytes(wav(u["pcm"]))
    (map_ / f"{uid}.json").write_text(json.dumps(meta))
    (map_ / f"{uid}.wav.tmp").rename(map_ / f"{uid}.wav")
    return map_ / f"{uid}.wav"


class Afzender:
    def __init__(self, server: str, sleutel: str, map_: Path):
        self.server, self.sleutel, self.map = server.rstrip("/"), sleutel, map_
        self.gestopt = None             # tekst als SAK het kastje weigert

    def _post(self, pad: str, data: bytes, kop: dict) -> int:
        req = urllib.request.Request(self.server + pad, data=data, method="POST",
                                     headers={"Authorization": f"Bearer {self.sleutel}", **kop})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def wachtrij(self) -> list[Path]:
        return sorted(self.map.glob("*.wav"), key=lambda p: p.stat().st_mtime)

    def stuur_een(self, p: Path) -> bool:
        meta = json.loads(p.with_suffix("").with_suffix(".json").read_text())
        status = self._post("/api/porto/uitzending", p.read_bytes(),
                            {"Content-Type": "audio/wav", "X-Id": meta["id"], "X-Begin": meta["begin"],
                             "X-Duur": str(meta["duur"]), "X-Kanaal": meta.get("kanaal", "")})
        if status in (200, 202):
            p.unlink(missing_ok=True)
            p.with_suffix("").with_suffix(".json").unlink(missing_ok=True)
            return True
        if status == 401:
            self.gestopt = "SAK kent deze sleutel niet (meer). Maak in SAK > Portoverkeer een nieuw kastje."
        elif status in (409, 413, 422):
            # SAK zal deze nooit aannemen: apart zetten in plaats van eindeloos aanbieden.
            p.rename(p.with_suffix(".geweigerd"))
            print(f"geweigerd door SAK ({status}): {p.name}", file=sys.stderr, flush=True)
            return True
        return False

    def hartslag(self, stand: dict) -> int:
        return self._post("/api/porto/hartslag", json.dumps(stand).encode(), {"Content-Type": "application/json"})


def lus_versturen(a: Afzender, stop: threading.Event, knipper: Knipper | None, bron: str):
    wacht, volgende_hartslag = 1.0, 0.0
    while not stop.is_set() and not a.gestopt:
        try:
            for p in a.wachtrij():
                if not a.stuur_een(p):
                    raise ConnectionError
            wacht = 1.0
        except (ConnectionError, OSError, ValueError):
            wacht = min(wacht * 2, 30.0)        # rustig opnieuw proberen, nooit opgeven
        if time.monotonic() >= volgende_hartslag:
            piek = knipper.piek if knipper else None
            if knipper:
                knipper.piek = 0.0
            try:
                a.hartslag({"wachtrij": len(a.wachtrij()), "niveau": round(min(piek, 1.0), 3) if piek is not None else None,
                            "versie": VERSIE, "bron": bron[:80]})
            except OSError:
                pass
            volgende_hartslag = time.monotonic() + 15
        stop.wait(wacht)
    if a.gestopt:
        print(a.gestopt, file=sys.stderr, flush=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Porto-kastje voor SAK")
    ap.add_argument("--server", required=True, help="adres van SAK, bv. https://securityassistancekit.nl")
    ap.add_argument("--sleutel", default=os.environ.get("SAK_PORTO_SLEUTEL", ""), help="of zet SAK_PORTO_SLEUTEL")
    ap.add_argument("--kanaal", default="", help="welk kanaal deze porto uitluistert (komt in de log)")
    ap.add_argument("--map", default=str(Path.home() / "sak-porto"), help="buffer voor wat nog niet verstuurd is")
    ap.add_argument("--bron", default="", help="opnamecommando dat ruwe PCM geeft; leeg = stdin")
    ap.add_argument("--drempel", type=float, default=0.02, help="geluid 0..1 waarboven een uitzending begint")
    ap.add_argument("--naloop", type=int, default=800, help="ms stilte waarna een uitzending af is")
    ap.add_argument("--voorloop", type=int, default=300, help="ms van vóór het begin die meegaat")
    ap.add_argument("--min", type=int, default=400, help="ms: korter is een klik, die gaat weg")
    ap.add_argument("--max", type=int, default=60, help="s: langer wordt geknipt")
    ap.add_argument("--meten", action="store_true", help="toon alleen het geluid, om de drempel te kiezen")
    o = ap.parse_args(argv)

    proc = subprocess.Popen(shlex.split(o.bron), stdout=subprocess.PIPE) if o.bron else None
    invoer = proc.stdout if proc else sys.stdin.buffer
    if o.meten:
        while (f := invoer.read(FRAME_BYTES * 10)):
            lv = niveau(f)
            print(f"{lv:5.3f} " + "#" * int(lv * 200), flush=True)
        return 0
    if not o.sleutel:
        ap.error("geen sleutel: maak een kastje aan in SAK > Portoverkeer en geef --sleutel of SAK_PORTO_SLEUTEL")

    map_ = Path(o.map)
    map_.mkdir(parents=True, exist_ok=True)
    knipper = Knipper(datetime.now(timezone.utc), o.drempel, o.naloop, o.voorloop, o.min, o.max)
    a = Afzender(o.server, o.sleutel, map_)
    stop = threading.Event()
    t = threading.Thread(target=lus_versturen, args=(a, stop, knipper, o.bron or "stdin"), daemon=True)
    t.start()
    print(f"kastje luistert (kanaal {o.kanaal or '-'}, drempel {o.drempel}); buffer in {map_}", flush=True)
    try:
        while not a.gestopt and (f := invoer.read(FRAME_BYTES)):
            if len(f) < FRAME_BYTES:
                break
            if (u := knipper.voer(f)):
                bewaar(map_, u, o.kanaal)
                print(f"{u['begin'].astimezone():%H:%M:%S} uitzending {u['duur_ms'] / 1000:.1f} s", flush=True)
    except KeyboardInterrupt:
        pass
    if (u := knipper.sluit()):
        bewaar(map_, u, o.kanaal)
    stop.set()
    t.join(timeout=5)
    if proc:
        proc.terminate()
    return 1 if a.gestopt else 0


if __name__ == "__main__":
    sys.exit(main())
