#!/bin/sh
# Losse beelden voor zoeken met AI (beeld_ai.py, /api/beeld/beeldklus). De meldkamer vroeg om
# camera's en een tijdvak; SAK zegt per beeld uit welk opgeslagen stuk en op welke seconde.
# Elk beeld wordt verkleind tot 768 pixels breed en gaat rechtstreeks naar de objectopslag.
# De opnames zelf verlaten de beeldserver niet. Werkmap buiten /opnames (zie knippen.sh).
werk=/tmp/zoekbeelden
mislukt() {
  curl -fsS -m 15 -X POST -H 'Content-Type: application/json' --data "{\"fout\":\"$2\"}" \
    "$SAK_ADRES/api/beeld/beeldklus/$1/mislukt?dienst=$BEELD_SLEUTEL" >/dev/null
}
while true; do
  sleep "${KNIP_WACHT:-5}"
  rm -rf "$werk"; mkdir -p "$werk"
  curl -fsS -m 30 -o "$werk/klus" "$SAK_ADRES/api/beeld/beeldklus?dienst=$BEELD_SLEUTEL" || continue
  [ "$(sed -n 1p "$werk/klus")" = "klus" ] || continue
  id=$(sed -n 2p "$werk/klus")
  binnen=1
  grep '^stuk ' "$werk/klus" > "$werk/stukken"
  while read -r _ n url; do
    curl -fsS -m 300 -o "$werk/$n.stuk" "$url" || { binnen=0; break; }
  done < "$werk/stukken"
  [ "$binnen" = 1 ] || { mislukt "$id" "opnames ophalen uit de opslag mislukt"; continue; }
  grep '^beeld ' "$werk/klus" > "$werk/beelden"
  fout=0; i=0
  while read -r _ n sec url breedte; do
    i=$((i + 1))
    # -ss vóór -i: snel zoeken in het stuk van een minuut; één beeld, verkleind (768, of 1280 bij
    # zoeken op een kenteken), matige jpg-kwaliteit (bij 1280 iets beter: tekens moeten leesbaar blijven).
    q=5; [ "${breedte:-768}" -gt 768 ] && q=3
    if ffmpeg -nostdin -v error -y -ss "$sec" -i "$werk/$n.stuk" -frames:v 1 -vf "scale='min(${breedte:-768},iw)':-2" -q:v "$q" "$werk/b.jpg" &&
       curl -fsS -m 60 -T "$werk/b.jpg" -H "Content-Type: image/jpeg" "$url" >/dev/null; then
      :
    else
      fout=$((fout + 1))
    fi
  done < "$werk/beelden"
  # Geluid (zoeken op wat er gezegd wordt): het hele stuk als kleine mp3, mono 16 kHz, zoals een
  # spraakherkenner het wil. Een stuk zonder geluidsspoor (microfoon niet gedeeld) lukt niet: dat
  # telt SAK als "geen geluid".
  grep '^geluid ' "$werk/klus" > "$werk/geluid"
  while read -r _ n url; do
    i=$((i + 1))
    if ffmpeg -nostdin -v error -y -i "$werk/$n.stuk" -map 0:a:0 -vn -ac 1 -ar 16000 -b:a 32k "$werk/g.mp3" &&
       curl -fsS -m 60 -T "$werk/g.mp3" -H "Content-Type: audio/mpeg" "$url" >/dev/null; then
      :
    else
      fout=$((fout + 1))
    fi
  done < "$werk/geluid"
  # Een enkel beeld dat niet lukte (bijvoorbeeld net na het einde van een stuk) telt SAK als
  # "niet bekeken"; lukte er niets, dan zegt de meldkamer dat de beeldserver faalde.
  if [ "$fout" -ge "$i" ] && [ "$i" -gt 0 ]; then
    mislukt "$id" "geen enkel beeld of geluid kon worden uitgelezen (geen geluidsspoor?)"
  else
    curl -fsS -m 15 -X POST "$SAK_ADRES/api/beeld/beeldklus/$id/klaar?dienst=$BEELD_SLEUTEL" >/dev/null
  fi
  rm -rf "$werk"
done
