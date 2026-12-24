# MediaMTX met curl voor de seintjes aan SAK (runOnAvailable / runOnUnavailable).
FROM bluenviron/mediamtx:1.23.0-ffmpeg
RUN apk add --no-cache curl
COPY mediamtx.yml /mediamtx.yml
COPY opslaan.sh inhalen.sh /
# inhalen.sh draait naast MediaMTX: wat niet kon uploaden, later opnieuw.
ENTRYPOINT ["sh", "-c", "sh /inhalen.sh & exec /mediamtx"]
