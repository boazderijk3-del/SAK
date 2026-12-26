# Camerakastje

Een Raspberry Pi (of oude laptop) naast de router op locatie. Het leest de vaste camera's op het netwerk
ter plekke (RTSP) en stuurt hun beeld versleuteld naar de mediadienst (SRT met wachtwoord). Het beeld wordt
niet opnieuw gecodeerd (`-c copy`): een Pi 4 doet er makkelijk tien. Alleen Python 3.10+ en ffmpeg.

Waarom: een Reolink, Hikvision of Dahua biedt zijn beeld alleen aan op het eigen netwerk en zendt niet
zelf naar buiten. Open zetten in de router (poort doorsturen) doen we niet: dan staat de camera met zijn
wachtwoord op internet.

## Zo zet je het op

1. **In SAK**: Beeld > Camera toevoegen > *Vaste camera via het kastje*. Vul naam, merk, IP-adres, poort,
   stream, gebruikersnaam en wachtwoord van de camera in en maak een kastje. De sleutel van het kastje
   staat er één keer, met de twee regels hieronder. Het wachtwoord van de camera bewaart SAK versleuteld
   (hoofdsleutel, zoals Systeem) en geeft het alleen aan het kastje.
2. **In de camera** (staat per merk in het scherm): RTSP aan, een gebruiker `sak` met alleen kijkrechten,
   H.264 als het kan, en een vast IP-adres (DHCP-reservering in de router).
3. **Op het kastje**:

   ```bash
   sudo apt install -y ffmpeg
   curl -fsSo kastje.py https://securityassistancekit.nl/api/beeld/kastje.py
   python3 kastje.py --sak https://securityassistancekit.nl --sleutel kastje_…
   ```

   Vanzelf starten na stroomuitval: het scherm geeft een systemd-dienst om te kopiëren
   (`/etc/systemd/system/sak-kastje.service`, dan `sudo systemctl enable --now sak-kastje`).
4. **Test verbinding** in SAK: het kastje leest de camera één keer met ffprobe en meldt beeld, maat,
   codec en geluid, of waarom het niet lukt (adres onbereikbaar, wachtwoord fout, RTSP uit, verkeerd pad).

## Wat het doet

- Elke 10 s vraagt het SAK welke camera's het moet lezen (`GET /api/beeld/kastje`). Een camera erbij,
  eruit, of uit in Bediening: het kastje volgt vanzelf. Op het kastje staat alleen de sleutel.
- Per camera één ffmpeg. Valt een camera of het internet weg, dan opnieuw na 2, 4, 8 … tot 60 s.
- Per camera meldt het: zendt, verbinden, of de fout in woorden (`POST /api/beeld/kastje/stand`). Op Beeld
  staat een camera met een storing bij het kastje in rood, ook in de dichtgeklapte groep "Zonder beeld".
- Wachtwoorden blijven in het geheugen: niet op schijf, niet in de log (adressen worden `rtsp://…`).
- Ingetrokken in Bediening (Camerakastjes): SAK weigert de sleutel en de beeldcontrole haalt het beeld
  binnen ~10 s van de mediadienst.

## Op de server nodig

- Render: `BEELD_SRT_WACHTWOORD` (10–79 tekens) en `SAK_SLEUTEL` (hoofdsleutel, staat er al).
- Mediadienst: hetzelfde wachtwoord als `SRT_WACHTWOORD` in `.env`, UDP 8890 open in de firewall.
- Zonder SRT-wachtwoord krijgt het kastje geen camera's: beeld gaat nooit onversleuteld over internet.
