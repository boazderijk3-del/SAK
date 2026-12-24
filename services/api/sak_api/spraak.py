"""Spraak naar tekst voor het portoverkeer (porto.py) en de telefoonlijn (telefoon.py), achter één aansluiting.

Welke herkenner, kies je op de Systeempagina (blok "Spraakherkenning"):
- openai: de dienst van OpenAI (VS), met de sleutel die daar al staat voor de AI-agent.
- eigen: elke server die de OpenAI-vorm spreekt (`POST …/audio/transcriptions`).
  Zo draait Whisper op een laptop in de meldkamer: de audio verlaat het gebouw
  niet. Ook andere aanbieders met die vorm passen hier.
- leeg: niet uitschrijven. De uitzendingen komen wel binnen en zijn af te spelen.

Elke herkenner krijgt de roepnamen en posten van het evenement als woordenlijst
mee (`prompt`), zodat "Unit 3" en "Garderobe" goed worden herkend.

Wisselen van herkenner raakt niets anders: porto.py roept alleen `schrijf_uit`.
"""
import json
import urllib.error
import urllib.request
import uuid

AANBIEDERS = {
    "openai": {"naam": "OpenAI", "adres": "https://api.openai.com/v1", "sleutel": "OPENAI_API_KEY",
               "waar": "VS", "model": "gpt-4o-transcribe"},
    "eigen": {"naam": "Eigen server (OpenAI-vorm), bv. Whisper op de laptop", "adres": None,
              "sleutel": "SPRAAK_EIGEN_SLEUTEL", "waar": "waar jij het draait", "model": "whisper-1"},
}
TIJDSLIMIET = 30.0


class NietIngesteld(RuntimeError):
    """Op de Systeempagina ontbreekt iets; de tekst zegt wat."""


def instelling() -> dict | None:
    """None = uitschrijven staat uit (geen aanbieder gekozen)."""
    from . import sleutels     # hier, want sleutels.py leest AANBIEDERS van dit bestand
    soort = sleutels.waarde("SPRAAK_AANBIEDER").strip()
    if not soort:
        return None
    a = AANBIEDERS.get(soort)
    if a is None:
        raise NietIngesteld(f"Onbekende spraakherkenner '{soort}'.")
    adres = (sleutels.waarde("SPRAAK_ADRES").strip() or a["adres"] or "").rstrip("/")
    if not adres:
        raise NietIngesteld("Vul het adres van de eigen spraakserver in (tot en met /v1).")
    sleutel = sleutels.waarde(a["sleutel"]).strip()
    if soort == "openai" and not sleutel:
        raise NietIngesteld("De sleutel van OpenAI ontbreekt (Systeem > AI-agent).")
    return {"soort": soort, "adres": adres, "sleutel": sleutel,
            "model": sleutels.waarde("SPRAAK_MODEL").strip() or a["model"]}


def _formulier(velden: dict[str, str], bestand: bytes, mime: str, naam: str) -> tuple[bytes, str]:
    grens = "sak" + uuid.uuid4().hex
    delen = []
    for k, v in velden.items():
        delen.append(f'--{grens}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    delen.append(f'--{grens}\r\nContent-Disposition: form-data; name="file"; filename="{naam}"\r\n'
                 f"Content-Type: {mime}\r\n\r\n".encode() + bestand + b"\r\n")
    delen.append(f"--{grens}--\r\n".encode())
    return b"".join(delen), f"multipart/form-data; boundary={grens}"


# De herkenner leest de soort af aan de bestandsnaam, niet aan Content-Type:
# een mp3 die "uitzending.bin" heet, wordt geweigerd.
_EXTENSIE = {"audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/ogg": "ogg",
             "audio/webm": "webm", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a",
             "audio/x-m4a": "m4a", "audio/flac": "flac", "audio/x-flac": "flac"}


def extensie(mime: str) -> str:
    return _EXTENSIE.get((mime or "").split(";")[0].strip().lower(), "wav")


def schrijf_uit(audio: bytes, mime: str, woorden: list[str], c: dict | None = None,
               inleiding: str = "Portofoonverkeer van de beveiliging.") -> tuple[str, str]:
    """Geeft (tekst, door). Gooit NietIngesteld of RuntimeError bij een storing.
    `inleiding` zegt de herkenner wat voor geluid het is (porto, of de telefoonlijn: telefoon.py)."""
    c = c or instelling()
    if c is None:
        raise NietIngesteld("Uitschrijven staat uit: kies een spraakherkenner op de Systeempagina.")
    velden = {"model": c["model"], "language": "nl", "response_format": "json"}
    if woorden:
        # Een woordenlijst als prompt: de herkenner kiest bij twijfel deze spelling.
        velden["prompt"] = inleiding + " Roepnamen en posten: " + ", ".join(woorden[:80]) + "."
    naam = "uitzending." + extensie(mime)
    lijf, soort = _formulier(velden, audio, mime, naam)
    kop = {"Content-Type": soort, "Accept": "application/json"}
    if c["sleutel"]:
        kop["Authorization"] = f"Bearer {c['sleutel']}"
    req = urllib.request.Request(f"{c['adres']}/audio/transcriptions", data=lijf, headers=kop, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIJDSLIMIET) as r:
            d = json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            m = (json.loads(e.read() or b"{}").get("error") or {}).get("message") or e.reason
        except ValueError:
            m = e.reason
        raise RuntimeError(f"{e.code}: {m}")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise RuntimeError(f"geen verbinding met de spraakherkenner ({getattr(e, 'reason', e)})")
    tekst = (d.get("text") or "").strip()
    return tekst, f"{c['soort']}/{c['model']}"


def stilte(seconden: float = 0.5) -> bytes:
    """Een korte stille WAV, om te testen of de herkenner antwoordt (kost een fractie van een cent)."""
    import io
    import wave
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\0\0" * int(16000 * seconden))
    return b.getvalue()
