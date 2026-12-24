"""S3-compatibele objectopslag, zonder boto3 (die alleen al tientallen MB geheugen kost
op een server van 512 MB). Alleen ondertekende links (AWS Signature V4, query-vorm):
de bytes gaan rechtstreeks tussen de opslag en wie uploadt of downloadt, nooit door SAK.

Eerst voor camerabeeld (beeld.py). Welke aanbieder het wordt, staat OPEN
(beslissingen.md #4); elke S3-aanbieder in de EU werkt (Hetzner, Scaleway, OVH).

Omgeving: BEELD_S3_ADRES (bijv. https://fsn1.your-objectstorage.com), BEELD_S3_BAK,
BEELD_S3_REGIO (bijv. fsn1), BEELD_S3_SLEUTEL, BEELD_S3_GEHEIM.
"""
import hashlib
import hmac
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit


def instelling() -> dict | None:
    c = {k: os.environ.get(f"BEELD_S3_{k.upper()}", "").strip() for k in ("adres", "bak", "regio", "sleutel", "geheim")}
    if not all(c.values()):
        return None
    c["adres"] = c["adres"].rstrip("/")
    return c


def _h(sleutel: bytes, tekst: str) -> bytes:
    return hmac.new(sleutel, tekst.encode(), hashlib.sha256).digest()


def onderteken(methode: str, host: str, pad: str, regio: str, sleutel: str, geheim: str, geldig_s: int,
               nu: datetime | None = None, extra: dict | None = None, schema: str = "https") -> str:
    """Een ondertekende link (SigV4, alleen de host-kop ondertekend, inhoud niet)."""
    nu = nu or datetime.now(timezone.utc)
    amzdatum, dag = nu.strftime("%Y%m%dT%H%M%SZ"), nu.strftime("%Y%m%d")
    scope = f"{dag}/{regio}/s3/aws4_request"
    q = {"X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": f"{sleutel}/{scope}",
         "X-Amz-Date": amzdatum, "X-Amz-Expires": str(geldig_s), "X-Amz-SignedHeaders": "host", **(extra or {})}
    query = "&".join(f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}" for k, v in sorted(q.items()))
    uri = quote(pad, safe="/-_.~")
    verzoek = f"{methode}\n{uri}\n{query}\nhost:{host}\n\nhost\nUNSIGNED-PAYLOAD"
    te_tekenen = f"AWS4-HMAC-SHA256\n{amzdatum}\n{scope}\n{hashlib.sha256(verzoek.encode()).hexdigest()}"
    k = _h(_h(_h(_h(("AWS4" + geheim).encode(), dag), regio), "s3"), "aws4_request")
    handtekening = hmac.new(k, te_tekenen.encode(), hashlib.sha256).hexdigest()
    return f"{schema}://{host}{uri}?{query}&X-Amz-Signature={handtekening}"


def link(c: dict, methode: str, sleutel: str, geldig_s: int = 900, extra: dict | None = None) -> str:
    """Pad-vorm (https://adres/bak/sleutel): werkt bij elke aanbieder, ook zonder eigen subdomein per bak."""
    u = urlsplit(c["adres"])
    return onderteken(methode, u.netloc, f"/{c['bak']}/{sleutel}", c["regio"], c["sleutel"], c["geheim"], geldig_s,
                      extra=extra, schema=u.scheme or "https")


def verwijder(c: dict, sleutel: str) -> None:
    """Weg is weg. 404 telt ook als weg."""
    req = urllib.request.Request(link(c, "DELETE", sleutel, 300), method="DELETE")
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
