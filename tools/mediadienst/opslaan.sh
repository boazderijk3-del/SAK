#!/bin/sh
# Een opgenomen stuk (1 minuut, fMP4) naar de objectopslag. MediaMTX roept dit aan na elk
# stuk (runOnRecordSegmentComplete) met MTX_PATH, MTX_SEGMENT_PATH en MTX_SEGMENT_DURATION.
# SAK beslist of het bewaard wordt en geeft een ondertekende uploadlink van 15 minuten;
# het beeld gaat rechtstreeks naar de opslag, niet door SAK.
# Lukt het niet, dan blijft het bestand staan; inhalen.sh probeert het later opnieuw.
# MediaMTX ruimt de schijf zelf op na recordDeleteAfter (mediamtx.yml).
f="$MTX_SEGMENT_PATH"
[ -f "$f" ] || exit 0
naam=$(basename "$f" .mp4)
# Geen geluid in de opslag (AP; Boaz 24-12-2026): een camera die zelf geluid meestuurt,
# verliest het hier. Alleen het beeld, ongewijzigd gekopieerd (geen hercodering).
if command -v ffprobe >/dev/null && [ -n "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$f" 2>/dev/null)" ]; then
  if ffmpeg -nostdin -v error -y -i "$f" -map 0:v -c copy -f mp4 "$f.beeld" && mv "$f.beeld" "$f"; then :; else
    rm -f "$f.beeld"; echo "geluid eruit halen mislukt, stuk niet opgeslagen: $f" >&2; rm -f "$f"; exit 1
  fi
fi
bytes=$(stat -c %s "$f" 2>/dev/null || echo 0)
poging=0
while [ $poging -lt 5 ]; do
  poging=$((poging + 1))
  antwoord=$(curl -fsS -m 15 -X POST -H 'Content-Type: application/json' \
    --data "{\"pad\":\"$MTX_PATH\",\"bestand\":\"$naam\",\"duur\":\"$MTX_SEGMENT_DURATION\",\"bytes\":$bytes}" \
    "$SAK_ADRES/api/beeld/opname?dienst=$BEELD_SLEUTEL") || { sleep $((poging * 10)); continue; }
  soort=$(echo "$antwoord" | sed -n 1p)
  if [ "$soort" = "weg" ]; then rm -f "$f"; exit 0; fi
  id=$(echo "$antwoord" | sed -n 2p)
  url=$(echo "$antwoord" | sed -n 3p)
  if curl -fsS -m 300 -T "$f" -H 'Content-Type: video/mp4' "$url" >/dev/null; then
    curl -fsS -m 15 -X POST "$SAK_ADRES/api/beeld/opname/$id/klaar?dienst=$BEELD_SLEUTEL" >/dev/null && rm -f "$f"
    exit 0
  fi
  sleep $((poging * 10))
done
echo "opslaan mislukt na 5 pogingen: $f" >&2
exit 1
