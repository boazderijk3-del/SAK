#!/bin/sh
# Een opgenomen stuk (1 minuut, fMP4) naar de objectopslag. MediaMTX roept dit aan na elk
# stuk (runOnRecordSegmentComplete) met MTX_PATH, MTX_SEGMENT_PATH en MTX_SEGMENT_DURATION.
# SAK beslist of het bewaard wordt en geeft een ondertekende uploadlink van 15 minuten;
# het beeld gaat rechtstreeks naar de opslag, niet door SAK.
# Lukt het niet, dan blijft het bestand staan; inhalen.sh probeert het later opnieuw.
# Opgeslagen stukken ruimt inhalen.sh op (na LOKAAL_MIN minuten, of eerder als de schijf krap wordt).
f="$MTX_SEGMENT_PATH"
[ -f "$f" ] || exit 0
naam=$(basename "$f" .mp4)
# Klaarmaken voor de opslag, zonder hercodering (alleen kopiëren, weinig rekenwerk):
# - geluid alleen als SAK "met-geluid" zegt (de bron mag geluid; Boaz 24-12-2026), anders eruit;
# - de begintijd (klok van deze server) als creation_time in de mp4, zodat elke download zijn
#   datum en tijd draagt; en +faststart, zodat hij in elke speler meteen afspeelt.
klaarmaken() {   # $1 = met-geluid|zonder-geluid, $2 = begintijd (ISO, UTC)
  if ! command -v ffmpeg >/dev/null; then
    [ "$1" = "met-geluid" ] && up="$f" && return 0   # dan het origineel; de tijd staat in SAK en in de bestandsnaam
    return 1                                     # nooit stilletjes geluid bewaren
  fi
  sporen="-map 0:v"; [ "$1" = "met-geluid" ] && sporen="-map 0:v -map 0:a?"
  meta=""; [ -n "$2" ] && meta="-metadata creation_time=$2"
  # shellcheck disable=SC2086
  # Naar een eigen bestand: het origineel (fMP4 van MediaMTX) blijft voor terugspoelen tijdens live.
  ffmpeg -nostdin -v error -y -i "$f" $sporen -c copy $meta -movflags +faststart -f mp4 "$f.klaar" && up="$f.klaar" && return 0
  rm -f "$f.klaar"; return 1
}
bytes=$(stat -c %s "$f" 2>/dev/null || echo 0)
vrij=$(df -Pm "$(dirname "$f")" 2>/dev/null | awk 'NR==2 {print $4}')
poging=0
while [ $poging -lt 5 ]; do
  poging=$((poging + 1))
  antwoord=$(curl -fsS -m 15 -X POST -H 'Content-Type: application/json' \
    --data "{\"pad\":\"$MTX_PATH\",\"bestand\":\"$naam\",\"duur\":\"$MTX_SEGMENT_DURATION\",\"bytes\":$bytes${vrij:+,\"vrij_mb\":$vrij}}" \
    "$SAK_ADRES/api/beeld/opname?dienst=$BEELD_SLEUTEL") || { sleep $((poging * 10)); continue; }
  soort=$(echo "$antwoord" | sed -n 1p)
  if [ "$soort" = "weg" ]; then touch "$f.ok"; exit 0; fi     # niet bewaren; wel even terugspoelen
  id=$(echo "$antwoord" | sed -n 2p)
  url=$(echo "$antwoord" | sed -n 3p)
  geluid=$(echo "$antwoord" | sed -n 4p)
  [ "$geluid" = "met-geluid" ] || geluid="zonder-geluid"
  klaarmaken "$geluid" "$(echo "$antwoord" | sed -n 5p)" || { echo "klaarmaken mislukt, stuk niet opgeslagen: $f" >&2; rm -f "$f"; exit 1; }
  if curl -fsS -m 300 -T "$up" -H 'Content-Type: video/mp4' "$url" >/dev/null; then
    [ "$up" = "$f" ] || rm -f "$up"
    # Opgeslagen. Het bestand blijft nog even op de schijf voor terugspoelen tijdens live (playback
    # van MediaMTX); het merkteken .ok zegt inhalen.sh dat het niet opnieuw hoeft en wanneer het weg mag.
    curl -fsS -m 15 -X POST "$SAK_ADRES/api/beeld/opname/$id/klaar?dienst=$BEELD_SLEUTEL" >/dev/null && touch "$f.ok"
    exit 0
  fi
  [ "$up" = "$f" ] || rm -f "$up"
  sleep $((poging * 10))
done
echo "opslaan mislukt na 5 pogingen: $f" >&2
exit 1
