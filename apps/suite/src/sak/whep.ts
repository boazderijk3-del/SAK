// WebRTC naar en van de mediadienst (MediaMTX), zonder bibliotheek.
// WHEP = kijken, WHIP = zenden: één POST met een SDP-aanbod, het antwoord terug.
// Het beeld loopt rechtstreeks tussen browser en mediadienst, nooit via SAK.

async function wachtOpIce(pc: RTCPeerConnection, ms = 2500) {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>(klaar => {
    const t = setTimeout(klaar, ms);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(t); klaar(); }
    });
  });
}

async function onderhandel(pc: RTCPeerConnection, adres: string, sleutel: string): Promise<string | null> {
  await pc.setLocalDescription(await pc.createOffer());
  await wachtOpIce(pc);
  const r = await fetch(adres, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${sleutel}` },
    body: pc.localDescription!.sdp,
  });
  if (r.status === 401) throw new Error('De mediadienst weigert: geen toegang (staat beeld aan voor dit evenement?).');
  if (r.status === 404) throw new Error('Deze bron zendt nu niet.');
  if (!r.ok) throw new Error(`De mediadienst gaf fout ${r.status}.`);
  await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
  return r.headers.get('Location');
}

/** Kijken. Geluid alleen als de bron het mag (`geluid`); afspelen blijft stil tot iemand het aanzet. */
export async function kijk(adres: string, sleutel: string, video: HTMLVideoElement, geluid = false): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection();
  pc.addTransceiver('video', { direction: 'recvonly' });
  if (geluid) pc.addTransceiver('audio', { direction: 'recvonly' });
  const stroom = new MediaStream();
  video.srcObject = stroom;
  pc.ontrack = e => { stroom.addTrack(e.track); };
  try {
    await onderhandel(pc, adres, sleutel);
  } catch (e) {
    pc.close();
    throw e;
  }
  return pc;
}

function voorkeur(tr: RTCRtpTransceiver, mime: string) {
  const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs ?? [];
  const eerst = codecs.filter(c => c.mimeType === mime);
  if (!eerst.length || !tr.setCodecPreferences) return;
  tr.setCodecPreferences([...eerst, ...codecs.filter(c => c.mimeType !== mime)]);
}

/** Zenden vanaf een telefoon (WHIP). Geluid alleen als wie zendt de microfoon deelde (dan zit die in `stroom`). */
export async function zend(adres: string, sleutel: string, stroom: MediaStream): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection();
  for (const t of stroom.getTracks()) {
    const tr = pc.addTransceiver(t, { direction: 'sendonly' });
    // H.264 eerst: de opslag (fMP4 in MediaMTX) kan geen VP8, en Chrome kiest anders VP8.
    // Dan stond in de opname alleen het geluid. Zonder H.264 in deze browser: wat er is.
    if (t.kind === 'video') voorkeur(tr, 'video/H264');
  }
  try {
    await onderhandel(pc, adres, sleutel);
  } catch (e) {
    pc.close();
    throw e;
  }
  return pc;
}
