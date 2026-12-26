#!/bin/sh
# Live beelden voor een BOLO (beeld_bolo.py, /api/beeld/boloklus). Loopt er een BOLO, dan vraagt SAK
# per camera elke paar seconden één beeld: dit script leest het van de live stroom op deze machine
# (RTSP op 127.0.0.1, met de dienstsleutel), verkleint het tot 768 breed en zet het rechtstreeks in
# de objectopslag. Alle camera's tegelijk, zodat twintig camera's niet op elkaar wachten.
# Loopt er niets, dan vraagt SAK om de 2 s of er werk is en gebeurt er verder niets.
werk=/tmp/bolo
meld() {
  curl -fsS -m 10 -X POST -H 'Content-Type: application/json' --data "{\"fout\":\"$2\"}" \
    "$SAK_ADRES/api/beeld/boloklus/$1?dienst=$BEELD_SLEUTEL" >/dev/null
}
een() {   # id pad uploadlink
  j="$werk/$1.jpg"
  # -frames:v 1 wacht op het eerste hele beeld (het volgende sleutelbeeld); -t 12 als vangnet.
  if timeout 15 ffmpeg -nostdin -v error -y -rtsp_transport tcp -i "rtsp://sak:$BEELD_SLEUTEL@127.0.0.1:8554/$2" \
       -frames:v 1 -vf "scale='min(768,iw)':-2" -q:v 5 "$j" && [ -s "$j" ]; then
    if curl -fsS -m 30 -T "$j" -H "Content-Type: image/jpeg" "$3" >/dev/null; then meld "$1" ""
    else meld "$1" "uploaden naar de opslag mislukt"; fi
  else
    meld "$1" "geen beeld van de live stroom"
  fi
  rm -f "$j"
}
mkdir -p "$werk"
while true; do
  sleep "${BOLO_WACHT:-2}"
  curl -fsS -m 15 -o "$werk/klus" "$SAK_ADRES/api/beeld/boloklus?dienst=$BEELD_SLEUTEL" || continue
  grep '^beeld ' "$werk/klus" > "$werk/beelden" || continue
  while read -r _ id pad url; do
    een "$id" "$pad" "$url" &
  done < "$werk/beelden"
  wait
done
