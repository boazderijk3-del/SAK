#!/bin/sh
# Elke 10 minuten: stukken die opslaan.sh niet kwijt kon (SAK of opslag even weg), opnieuw.
# Alleen bestanden ouder dan 5 minuten, zodat een lopende upload niet dubbel gaat.
# Wat SAK al kende als "upload" krijgt een nieuwe regel; de oude heet na een uur "mislukt".
while true; do
  sleep 600
  find /opnames -name '*.mp4' -mmin +5 2>/dev/null | while read -r f; do
    pad=$(basename "$(dirname "$f")")
    MTX_PATH="$pad" MTX_SEGMENT_PATH="$f" MTX_SEGMENT_DURATION=0 sh /opslaan.sh
  done
done
