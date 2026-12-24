# MediaMTX met curl voor de seintjes aan SAK (runOnAvailable / runOnUnavailable).
FROM bluenviron/mediamtx:1.23.0-ffmpeg
# font-dejavu: datum en tijd op een foto (knippen.sh).
RUN apk add --no-cache curl font-dejavu
COPY mediamtx.yml /mediamtx.yml
COPY opslaan.sh inhalen.sh knippen.sh /
# Naast MediaMTX: inhalen.sh (wat niet kon uploaden, later opnieuw) en knippen.sh (uitsneden en foto's).
ENTRYPOINT ["sh", "-c", "sh /inhalen.sh & sh /knippen.sh & exec /mediamtx"]
