#!/usr/bin/env python3
"""Camerakastje voor SAK: leest de vaste camera's op het netwerk ter plekke (RTSP) en stuurt hun beeld
versleuteld door naar de mediadienst (SRT met wachtwoord). Alleen de standaardbibliotheek van Python 3.10+
en ffmpeg/ffprobe, zodat het op een Raspberry Pi of een oude laptop naast de router draait.

    python3 kastje.py --sak https://securityassistancekit.nl --sleutel kastje_…

Welke camera's, met welk adres, gebruikersnaam en wachtwoord, staat in SAK (Beeld > Camera toevoegen >
Vaste camera > Via het camerakastje). Het kastje vraagt dat elke 10 s op: een camera erbij, eruit, aan
of uit in Bediening, het kastje volgt vanzelf. Op het kastje staat alleen de sleutel.

Per camera draait één ffmpeg die het beeld niet opnieuw codeert (-c copy): een Pi 4 doet er zo
makkelijk tien. Valt een camera of het internet weg, dan probeert het kastje het opnieuw (na 2, 4, 8 …
tot 60 s). Wat het doet, meldt het per camera aan SAK: zendt, wacht, of de fout met de regel van ffmpeg.

"Test verbinding" in SAK: het kastje leest de camera één keer met ffprobe en meldt wat het zag
(beeld ja/nee, maat, codec, geluid), of waarom het niet lukte (adres onbereikbaar, wachtwoord fout).

De wachtwoorden van de camera's komen alleen in het geheugen van het kastje, nooit op schijf of in de log.
"""
import argparse
import json
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from urllib.parse import quote

VERSIE = "1"


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def zonder_wachtwoord(tekst: str) -> str:
    """Een regel van ffmpeg kan het adres met het wachtwoord bevatten: dat nooit naar de log of naar SAK."""
    return re.sub(r"(rtsp|srt)://[^\s'\"]+", lambda m: m.group(1) + "://…", tekst)


def uitleg(regel: str) -> str:
    """Een regel van ffmpeg in woorden voor de meldkamer; wat we niet kennen, gaat zoals het is."""
    regel = zonder_wachtwoord(regel)
    if "401" in regel or "Unauthorized" in regel:
        return "De camera weigert de gebruikersnaam of het wachtwoord (401)."
    if "Connection refused" in regel:
        return "De camera weigert de verbinding: staat RTSP aan, en klopt de poort?"
    if "No route" in regel or "timed out" in regel.lower() or "Network is unreachable" in regel:
        return "Het adres is niet te bereiken vanaf het kastje: klopt het IP-adres?"
    if "404" in regel or "Not Found" in regel:
        return "De camera kent dat pad niet (404): kies de goede stream."
    if "srt" in regel.lower() and ("passphrase" in regel.lower() or "Connection setup failure" in regel):
        return "De mediadienst weigert het kastje (SRT): klopt het wachtwoord, is het kastje ingetrokken?"
    return regel[:400]


class Sak:
    def __init__(self, adres: str, sleutel: str):
        self.adres, self.sleutel = adres.rstrip("/"), sleutel

    def vraag(self, pad: str, data: dict | None = None) -> dict:
        req = urllib.request.Request(self.adres + pad, method="POST" if data is not None else "GET",
                                     data=json.dumps(data).encode() if data is not None else None)
        req.add_header("Authorization", "Bearer " + self.sleutel)
        req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read() or b"{}")


class Zender:
    """Eén camera: ffmpeg leest RTSP en zendt SRT. Herstart met oplopende wachttijd."""

    def __init__(self, cam: dict, doel: dict):
        self.id = cam["id"]
        self.cam, self.doel = cam, doel
        self.proc: subprocess.Popen | None = None
        self.gestart = 0.0
        self.wacht_tot = 0.0
        self.pogingen = 0
        self.regels: deque[str] = deque(maxlen=5)
        self.fout = ""

    def sleutel(self) -> tuple:
        return (self.cam.get("camera"), self.cam["pad"], self.cam["geluid"], self.doel["srt"], self.doel["wachtwoord"])

    def doel_url(self, sleutel: str) -> str:
        sid = f"publish:{self.cam['pad']}:kastje:{sleutel}"
        return (f"srt://{self.doel['srt']}?streamid={quote(sid, safe=':')}&passphrase={quote(self.doel['wachtwoord'], safe='')}"
                f"&pbkeylen=16&latency=200000")

    def start(self, sleutel: str):
        cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error",
               "-rtsp_transport", "tcp", "-timeout", "10000000", "-i", self.cam["camera"],
               "-map", "0:v:0", "-c:v", "copy"]
        cmd += ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "64k"] if self.cam["geluid"] else ["-an"]
        cmd += ["-f", "mpegts", self.doel_url(sleutel)]
        self.regels.clear()
        self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        self.gestart = time.monotonic()
        threading.Thread(target=self._lees, args=(self.proc,), daemon=True).start()
        log("start", self.cam["naam"])

    def _lees(self, proc):
        for regel in proc.stderr:
            regel = zonder_wachtwoord(regel.strip())
            if regel:
                self.regels.append(regel)

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None

    def bijhouden(self, sleutel: str):
        nu = time.monotonic()
        if self.proc and self.proc.poll() is not None:
            duur = nu - self.gestart
            self.fout = uitleg(self.regels[-1]) if self.regels else f"ffmpeg stopte (code {self.proc.returncode})"
            log("gestopt", self.cam["naam"] + ":", self.fout)
            self.proc = None
            self.pogingen = 0 if duur > 60 else self.pogingen + 1    # liep hij een minuut, dan was het een hapering
            self.wacht_tot = nu + min(60, 2 ** max(1, self.pogingen))
        if self.proc is None and nu >= self.wacht_tot:
            self.start(sleutel)

    def stand(self) -> dict:
        if self.proc and self.proc.poll() is None:
            # Pas na een paar seconden zonder fout noemen we het zenden.
            if time.monotonic() - self.gestart > 4:
                self.fout = ""
                return {"id": self.id, "stand": "zendt"}
            # Na een fout blijft de fout staan tot het echt lukt: anders knippert de meldkamer
            # bij elke nieuwe poging even van rood naar "verbinden".
            if self.fout:
                return {"id": self.id, "stand": "fout", "fout": self.fout[:400]}
            return {"id": self.id, "stand": "wacht", "fout": "verbinden…"}
        return {"id": self.id, "stand": "fout", "fout": self.fout[:400]}


def test(cam: dict) -> dict:
    """Leest de camera één keer en zegt wat er binnenkomt."""
    if not cam.get("camera"):
        return {"id": cam["id"], "ok": False, "fout": cam.get("fout") or "Geen adres van de camera."}
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-rtsp_transport", "tcp", "-timeout", "8000000",
                            "-show_streams", "-of", "json", cam["camera"]], capture_output=True, text=True, timeout=20)
    except subprocess.TimeoutExpired:
        return {"id": cam["id"], "ok": False, "fout": "Geen antwoord van de camera binnen 20 s. Klopt het adres, en zit het kastje op hetzelfde netwerk?"}
    if r.returncode != 0:
        return {"id": cam["id"], "ok": False, "fout": uitleg((r.stderr.strip().splitlines() or ["onbekende fout"])[-1])}
    stromen = json.loads(r.stdout or "{}").get("streams", [])
    v = next((s for s in stromen if s.get("codec_type") == "video"), None)
    a = next((s for s in stromen if s.get("codec_type") == "audio"), None)
    if v is None:
        return {"id": cam["id"], "ok": False, "fout": "De camera antwoordt, maar er komt geen beeld mee."}
    return {"id": cam["id"], "ok": True, "codec": v.get("codec_name", ""), "breed": v.get("width"), "hoog": v.get("height"),
            "geluid": a.get("codec_name", "") if a else ""}


def main():
    ap = argparse.ArgumentParser(description="Camerakastje voor SAK")
    ap.add_argument("--sak", required=True, help="adres van SAK, bijv. https://securityassistancekit.nl")
    ap.add_argument("--sleutel", required=True, help="de sleutel van dit kastje (één keer getoond in SAK)")
    ap.add_argument("--interval", type=float, default=10)
    args = ap.parse_args()
    for nodig in ("ffmpeg", "ffprobe"):
        if shutil.which(nodig) is None:
            sys.exit(f"{nodig} ontbreekt. Op een Pi: sudo apt install ffmpeg")
    sak = Sak(args.sak, args.sleutel)
    zenders: dict[str, Zender] = {}
    getest: dict[str, str] = {}
    gestopt = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: gestopt.set())
    signal.signal(signal.SIGINT, lambda *_: gestopt.set())
    laatste_fout = None
    log(f"camerakastje {VERSIE}: {args.sak}")
    while not gestopt.is_set():
        try:
            lijst = sak.vraag(f"/api/beeld/kastje?versie={VERSIE}")
            if lijst.get("fout") != laatste_fout:
                laatste_fout = lijst.get("fout")
                log("SAK:", laatste_fout or f"{lijst['kastje']['naam']} voor {lijst['evenement']}, {len(lijst['cameras'])} camera('s)")
            doel = lijst.get("zenden")
            aan = {c["id"]: c for c in lijst["cameras"] if c.get("aan") and doel}
            for cid in list(zenders):
                if cid not in aan or zenders[cid].sleutel() != Zender(aan[cid], doel).sleutel():
                    log("stop", zenders[cid].cam["naam"])
                    zenders.pop(cid).stop()
            for cid, cam in aan.items():
                zenders.setdefault(cid, Zender(cam, doel)).bijhouden(args.sleutel)
            standen = [z.stand() for z in zenders.values()]
            standen += [{"id": c["id"], "stand": "uit", "fout": c.get("fout") or lijst.get("fout") or ""}
                        for c in lijst["cameras"] if c["id"] not in zenders]
            tests = []
            for c in lijst["cameras"]:
                if c.get("test") and getest.get(c["id"]) != c["test"]:
                    log("test", c["naam"])
                    tests.append(test(c))
                    getest[c["id"]] = c["test"]
            sak.vraag("/api/beeld/kastje/stand", {"cameras": standen, "tests": tests})
        except urllib.error.HTTPError as e:
            if e.code == 401:
                log("SAK kent deze sleutel niet (meer): kastje ingetrokken? Alles gestopt.")
                for z in zenders.values():
                    z.stop()
                zenders.clear()
                gestopt.wait(60)
                continue
            log("SAK antwoordt", e.code)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            # Internet weg: lopende camera's blijven het zelf proberen; SAK vragen we zo opnieuw.
            log("SAK niet bereikbaar:", getattr(e, "reason", e))
            for z in zenders.values():
                z.bijhouden(args.sleutel)
        gestopt.wait(args.interval)
    for z in zenders.values():
        z.stop()
    log("gestopt")


if __name__ == "__main__":
    main()
