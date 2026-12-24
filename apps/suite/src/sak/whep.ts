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

/** Kijken. Geluid gaat niet mee (AP: geen geluid tenzij noodzakelijk). */
export async function kijk(adres: string, sleutel: string, video: HTMLVideoElement): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection();
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.ontrack = e => { if (e.track.kind === 'video') video.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
  try {
    await onderhandel(pc, adres, sleutel);
  } catch (e) {
    pc.close();
    throw e;
  }
  return pc;
}

/** Zenden vanaf een telefoon (WHIP). Alleen beeld, geen geluid. */
export async function zend(adres: string, sleutel: string, stroom: MediaStream): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection();
  for (const t of stroom.getVideoTracks()) pc.addTransceiver(t, { direction: 'sendonly' });
  try {
    await onderhandel(pc, adres, sleutel);
  } catch (e) {
    pc.close();
    throw e;
  }
  return pc;
}
