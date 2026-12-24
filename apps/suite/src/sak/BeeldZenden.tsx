// Telefoon als camera (beeld.py, fase 1): voor tests, en als noodoplossing voor een
// team zonder bodycams. De zendsleutel staat achter # in de link, dus hij gaat nooit
// naar een server of een log. Zonder inloggen: de sleutel is de toestemming, en de
// mediadienst vraagt SAK bij elke verbinding of die nog geldt.
// Alleen beeld, geen geluid. Op een iPhone stopt de camera als het scherm op slot gaat.
import { useEffect, useRef, useState } from 'react';
import { zend } from './whep';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';

export function BeeldZenden() {
  const p = new URLSearchParams(location.hash.slice(1));
  const naam = p.get('naam') ?? 'Telefoon', whip = p.get('whip'), sleutel = p.get('sleutel');
  const video = useRef<HTMLVideoElement>(null);
  const [stand, setStand] = useState<'klaar' | 'bezig' | 'live' | 'fout'>('klaar');
  const [fout, setFout] = useState<string | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const stroom = useRef<MediaStream | null>(null);
  useEffect(() => { document.title = `SAK · ${naam} zendt`; return () => stop(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  function stop() {
    pc.current?.close(); pc.current = null;
    stroom.current?.getTracks().forEach(t => t.stop()); stroom.current = null;
  }
  async function start() {
    if (!whip || !sleutel) return;
    setStand('bezig'); setFout(null);
    try {
      stroom.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (video.current) video.current.srcObject = stroom.current;
      pc.current = await zend(whip, sleutel, stroom.current);
      pc.current.onconnectionstatechange = () => {
        const s = pc.current?.connectionState;
        if (s === 'connected') setStand('live');
        if (s === 'failed' || s === 'disconnected') { setStand('fout'); setFout('De verbinding met de mediadienst viel weg.'); }
      };
    } catch (e) {
      stop(); setStand('fout'); setFout((e as Error).message);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD }}>SAK</span>
        <span style={{ fontSize: 15 }}>{naam}</span>
      </div>
      {!whip || !sleutel ? (
        <div role="alert" style={{ color: ROOD }}>Deze link is niet compleet. Vraag de meldkamer om de link opnieuw te sturen.</div>
      ) : (
        <>
          <video ref={video} autoPlay muted playsInline style={{ width: '100%', background: '#000', aspectRatio: '16 / 9' }} />
          <div data-zend-stand={stand} style={{ fontSize: 15, color: stand === 'live' ? GROEN : stand === 'fout' ? ROOD : GRIJS }}>
            {stand === 'live' ? '● Live: de meldkamer kan meekijken. Alleen beeld, geen geluid.'
              : stand === 'bezig' ? 'Verbinden…'
              : stand === 'fout' ? `Niet live. ${fout ?? ''}`
              : 'Nog niet live.'}
          </div>
          {stand === 'live' || stand === 'bezig'
            ? <button onClick={() => { stop(); setStand('klaar'); }} style={{ border: 0, background: ROOD, color: '#0a0c0e', padding: 14, fontSize: 17, fontWeight: 700 }}>Stoppen</button>
            : <button onClick={start} style={{ border: 0, background: GOUD, color: '#0a0c0e', padding: 14, fontSize: 17, fontWeight: 700 }}>Start camera</button>}
          <div style={{ fontSize: 13, color: GRIJS }}>Zeg tegen wie je filmt dat er gefilmd wordt. Houd dit scherm open; op slot stopt de camera.</div>
        </>
      )}
    </div>
  );
}
