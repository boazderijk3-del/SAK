#!/bin/sh
# Naast MediaMTX, elke 30 s:
# - de schijf bewaken. Opgeslagen stukken (merkteken .ok) blijven LOKAAL_MIN minuten staan voor
#   terugspoelen tijdens live, daarna weg. Wordt de schijf krap (minder dan KRAP_MB vrij), dan eerst
#   de oudste opgeslagen stukken weg. Nooit een stuk dat nog niet in de objectopslag staat: dat is
#   het enige exemplaar. Hoeveel er vrij is, meldt opslaan.sh bij elk stuk aan SAK (rood bij krap).
# - elke 10 minuten: stukken die opslaan.sh niet kwijt kon (SAK of opslag even weg) opnieuw.
#   Alleen bestanden ouder dan 5 minuten, zodat een lopende opname of upload niet dubbel gaat.
map="${OPNAMES:-/opnames}"
lokaal="${LOKAAL_MIN:-60}"
krap="${KRAP_MB:-8000}"
vrij() { df -Pm "$map" 2>/dev/null | awk 'NR==2 {print $4}'; }
ronde=0
while true; do
  sleep "${WACHTER_S:-30}"
  ronde=$((ronde + 1))
  find "$map" -name '*.mp4.ok' 2>/dev/null | while read -r ok; do
    f="${ok%.ok}"
    if [ ! -f "$f" ]; then rm -f "$ok"
    elif [ -n "$(find "$f" -mmin +"$lokaal" 2>/dev/null)" ]; then rm -f "$f" "$ok"; fi
  done
  if [ "$(vrij)" -lt "$krap" ] 2>/dev/null; then
    find "$map" -name '*.mp4.ok' 2>/dev/null | while read -r ok; do echo "$(stat -c %Y "$ok") $ok"; done | sort -n |
      while read -r _ ok; do
        [ "$(vrij)" -lt "$krap" ] || break
        rm -f "${ok%.ok}" "$ok"
      done
  fi
  [ $((ronde % 20)) -eq 0 ] || continue
  find "$map" -name '*.mp4' -mmin +5 2>/dev/null | while read -r f; do
    [ -f "$f.ok" ] && continue
    pad=$(basename "$(dirname "$f")")
    MTX_PATH="$pad" MTX_SEGMENT_PATH="$f" MTX_SEGMENT_DURATION=0 sh /opslaan.sh
  done
done
