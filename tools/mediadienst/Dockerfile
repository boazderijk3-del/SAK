# MediaMTX met curl voor de seintjes aan SAK (runOnAvailable / runOnUnavailable).
FROM bluenviron/mediamtx:1.23.0-ffmpeg
# font-dejavu: datum en tijd op een foto (knippen.sh).
RUN apk add --no-cache curl font-dejavu
COPY mediamtx.yml /mediamtx.yml
COPY opslaan.sh inhalen.sh knippen.sh zoekbeelden.sh bolo.sh /
# Naast MediaMTX: inhalen.sh (wat niet kon uploaden, later opnieuw), knippen.sh (uitsneden en foto's)
# zoekbeelden.sh (losse beelden voor zoeken met AI) en bolo.sh (live beelden voor een BOLO).
ENTRYPOINT ["sh", "-c", "sh /inhalen.sh & sh /knippen.sh & sh /zoekbeelden.sh & sh /bolo.sh & exec /mediamtx"]
