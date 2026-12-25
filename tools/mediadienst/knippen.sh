#!/bin/sh
# Knippen en foto's voor de meldkamer (beeld.py, /api/beeld/klus). Elke paar seconden: is er werk?
# Video: de stukken van een minuut achter elkaar en precies van-tot eruit, zonder hercoderen
# (alleen kopiëren: weinig rekenwerk, en het beeld blijft het origineel). Foto: één beeld, met
# bron, datum en tijd erop. Rustig: een gestabiliseerde kopie (het origineel blijft). Alles gaat
# rechtstreeks naar de objectopslag, niet door SAK.
# Werkmap buiten /opnames: inhalen.sh zou een .mp4 daar voor een nieuw stuk aanzien.
werk=/tmp/knip
font=$(ls /usr/share/fonts/dejavu/DejaVuSans.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf 2>/dev/null | head -1)
mislukt() {
  curl -fsS -m 15 -X POST -H 'Content-Type: application/json' --data "{\"fout\":\"$2\"}" \
    "$SAK_ADRES/api/beeld/klus/$1/mislukt?dienst=$BEELD_SLEUTEL" >/dev/null
}
while true; do
  sleep "${KNIP_WACHT:-5}"
  antwoord=$(curl -fsS -m 15 "$SAK_ADRES/api/beeld/klus?dienst=$BEELD_SLEUTEL") || continue
  [ "$(echo "$antwoord" | sed -n 1p)" = "klus" ] || continue
  id=$(echo "$antwoord" | sed -n 2p); soort=$(echo "$antwoord" | sed -n 3p)
  begin=$(echo "$antwoord" | sed -n 4p); duur=$(echo "$antwoord" | sed -n 5p)
  tijd=$(echo "$antwoord" | sed -n 6p); put=$(echo "$antwoord" | sed -n 8p)
  rm -rf "$werk"; mkdir -p "$werk"
  echo "$antwoord" | sed -n 7p > "$werk/tekst.txt"
  echo "$antwoord" | sed -n '9,$p' > "$werk/links"
  n=0; binnen=1
  while read -r url; do
    [ -n "$url" ] || continue
    n=$((n + 1))
    curl -fsS -m 300 -o "$werk/$n.stuk" "$url" || { binnen=0; break; }
    echo "file '$werk/$n.stuk'" >> "$werk/lijst"
  done < "$werk/links"
  [ "$binnen" = 1 ] && [ "$n" -gt 0 ] || { mislukt "$id" "opnames ophalen uit de opslag mislukt"; continue; }
  if [ "$soort" = "rustig" ]; then
    # Rustige kopie: eerst het stuk eruit (kopiëren), dan stabiliseren in twee rondes (vidstab).
    # Eén kern en de laagste voorrang: het live beeld en het opslaan gaan altijd voor.
    uit="$werk/uit.mp4"; type=video/mp4
    ffmpeg -nostdin -v error -y -f concat -safe 0 -ss "$begin" -i "$werk/lijst" -t "$duur" -map 0 -c copy "$werk/ruw.mp4" &&
    nice -n 19 ffmpeg -nostdin -v error -y -threads 1 -i "$werk/ruw.mp4" -vf "vidstabdetect=shakiness=6:result=$werk/t.trf" -f null - &&
    nice -n 19 ffmpeg -nostdin -v error -y -threads 1 -i "$werk/ruw.mp4" -map 0:v:0 -map 0:a? \
      -vf "vidstabtransform=input=$werk/t.trf:smoothing=15:zoom=5,unsharp=5:5:0.6" -c:v libx264 -preset veryfast -crf 23 -threads 1 -c:a copy \
      -metadata creation_time="$tijd" -metadata comment="SAK rustige kopie (gestabiliseerd); het origineel staat ongewijzigd in de opnames" \
      -movflags +faststart "$uit" || { mislukt "$id" "stabiliseren mislukt (ffmpeg)"; continue; }
  elif [ "$soort" = "video" ]; then
    uit="$werk/uit.mp4"; type=video/mp4
    ffmpeg -nostdin -v error -y -f concat -safe 0 -ss "$begin" -i "$werk/lijst" -t "$duur" -map 0 -c copy \
      -metadata creation_time="$tijd" -movflags +faststart -f mp4 "$uit" || { mislukt "$id" "knippen mislukt (ffmpeg)"; continue; }
  else
    uit="$werk/uit.jpg"; type=image/jpeg
    tekst="drawtext=textfile=$werk/tekst.txt:x=12:y=h-th-12:fontsize=h/28:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8"
    [ -n "$font" ] && tekst="$tekst:fontfile=$font"
    # Net voorbij het laatste beeld van een stuk geeft -ss niets (geen fout, wel geen bestand):
    # dan het laatste beeld van dat stuk (-sseof).
    { ffmpeg -nostdin -v error -y -ss "$begin" -i "$werk/1.stuk" -frames:v 1 -vf "$tekst" -q:v 2 "$uit" 2>/dev/null && [ -s "$uit" ]; } ||
      { ffmpeg -nostdin -v error -y -sseof -0.3 -i "$werk/1.stuk" -frames:v 1 -vf "$tekst" -q:v 2 "$uit" 2>/dev/null && [ -s "$uit" ]; } ||
      ffmpeg -nostdin -v error -y -ss "$begin" -i "$werk/1.stuk" -frames:v 1 -q:v 2 "$uit" ||   # zonder tekst: de tijd staat in de naam
      { mislukt "$id" "foto maken mislukt (ffmpeg)"; continue; }
  fi
  bytes=$(stat -c %s "$uit" 2>/dev/null || echo 0)
  if curl -fsS -m 600 -T "$uit" -H "Content-Type: $type" "$put" >/dev/null; then
    curl -fsS -m 15 -X POST "$SAK_ADRES/api/beeld/klus/$id/klaar?dienst=$BEELD_SLEUTEL&bytes=$bytes" >/dev/null
  else
    mislukt "$id" "uploaden naar de opslag mislukt"
  fi
  rm -rf "$werk"
done
