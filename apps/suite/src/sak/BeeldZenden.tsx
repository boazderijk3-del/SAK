// Telefoon als camera (beeld.py, fase 1): voor tests, en als noodoplossing voor een
// team zonder bodycams. De zendsleutel staat achter # in de link, dus hij gaat nooit
// naar een server of een log. Zonder inloggen: de sleutel is de toestemming, en de
// mediadienst vraagt SAK bij elke verbinding of die nog geldt.
// Geluid (Boaz 24-12-2026): bij ELKE start kiest wie zendt of de microfoon mee mag; nee
// betekent gewoon beeld zonder geluid. Tijdens het filmen is er geen knop om het geluid
// uit te zetten, en stoppen vraagt twee seconden ingedrukt houden: bij duw- en trekwerk
// mag een stoot tegen het scherm niets veranderen. Het scherm zegt steeds wat er gaat.
// Op een iPhone stopt de camera als het scherm op slot gaat.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { zend } from './whep';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';

/** De pagina achter de link (zonder inloggen): de sleutel staat achter # in de link. */
export function BeeldZenden() {
  const p = new URLSearchParams(location.hash.slice(1));
  const naam = p.get('naam') ?? 'Telefoon', whip = p.get('whip'), sleutel = p.get('sleutel');
  useEffect(() => { document.title = `SAK · ${naam} zendt`; }, [naam]);
  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD }}>SAK</span>
        <span style={{ fontSize: 15 }}>{naam}</span>
      </div>
      {!whip || !sleutel
        ? <div role="alert" style={{ color: ROOD }}>Deze link is niet compleet. Vraag de meldkamer om de link opnieuw te sturen.</div>
        : <Zender verbind={async () => ({ whip, sleutel })} />}
    </div>
  );
}

/**
 * Zenden. `verbind` levert adres en sleutel (link of personeelsaccount). Met `meteen` start hij
 * direct met die keuze voor de microfoon (de knop die iemand al koos); anders vraagt hij het.
 * `geluidMag: false`: de meldkamer staat voor deze bron geen geluid toe, dus geen keuze.
 */
export function Zender({ verbind, meteen, geluidMag = true, klaar }: {
  verbind: () => Promise<{ whip: string; sleutel: string; geluid?: boolean }>; meteen?: boolean; geluidMag?: boolean; klaar?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [stand, setStand] = useState<'klaar' | 'bezig' | 'live' | 'fout'>('klaar');
  const [fout, setFout] = useState<string | null>(null);
  const [geluid, setGeluid] = useState(false);          // gaat er nu geluid mee?
  const [melding, setMelding] = useState<string | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const stroom = useRef<MediaStream | null>(null);
  useEffect(() => {
    if (meteen !== undefined) start(meteen && geluidMag);
    return () => stop();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  function stop() {
    pc.current?.close(); pc.current = null;
    stroom.current?.getTracks().forEach(t => t.stop()); stroom.current = null;
    setGeluid(false);
  }
  async function start(microfoon: boolean) {
    setStand('bezig'); setFout(null); setMelding(null);
    const beeldVraag = { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } };
    try {
      try {
        stroom.current = await navigator.mediaDevices.getUserMedia({
          video: beeldVraag, audio: microfoon ? { echoCancellation: true, noiseSuppression: true } : false,
        });
      } catch (e) {
        if (!microfoon) throw e;
        // Microfoon geweigerd of kapot: de camera werkt hoe dan ook.
        stroom.current = await navigator.mediaDevices.getUserMedia({ video: beeldVraag, audio: false });
        setMelding('De microfoon mocht niet of werkt niet: alleen beeld.');
      }
      setGeluid(stroom.current.getAudioTracks().length > 0);
      if (video.current) video.current.srcObject = stroom.current;
      const { whip, sleutel, geluid: mag } = await verbind();
      if (mag === false && stroom.current.getAudioTracks().length) {
        // De meldkamer staat voor deze camera geen geluid toe: de microfoon gaat niet mee.
        stroom.current.getAudioTracks().forEach(t => { t.stop(); stroom.current!.removeTrack(t); });
        setGeluid(false);
        setMelding('De meldkamer staat voor jouw camera geen geluid toe: alleen beeld.');
      }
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

  const groot: CSSProperties = { border: 0, color: '#0a0c0e', padding: 14, fontSize: 17, fontWeight: 700 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <video ref={video} autoPlay muted playsInline style={{ width: '100%', background: '#000', aspectRatio: '16 / 9' }} />
      <div data-zend-stand={stand} style={{ fontSize: 15, color: stand === 'live' ? GROEN : stand === 'fout' ? ROOD : GRIJS }}>
        {stand === 'live' ? `● Live: je deelt ${geluid ? 'beeld en geluid' : 'alleen beeld'}. De meldkamer kan ${geluid ? 'meekijken en meeluisteren' : 'meekijken'}, en het wordt opgeslagen.`
          : stand === 'bezig' ? 'Verbinden…'
          : stand === 'fout' ? `Niet live. ${fout ?? ''}`
          : 'Nog niet live.'}
      </div>
      {(stand === 'live' || stand === 'bezig') && geluid && (
        <div data-geluid-zender="aan" style={{ border: `2px solid ${GOUD}`, color: GOUD, padding: 10, fontSize: 15, fontWeight: 700 }}>
          ● Microfoon aan: geluid wordt gedeeld en opgenomen tot je stopt.
        </div>
      )}
      {melding && <div role="alert" style={{ color: GOUD, fontSize: 14 }}>{melding}</div>}
      {stand === 'live' || stand === 'bezig'
        ? <HoudVastStop stop={() => { stop(); setStand('klaar'); klaar?.(); }} />
        : geluidMag ? <>
            <div style={{ fontSize: 15 }}>Mag de microfoon mee? Dat vragen we bij elke start.</div>
            <button onClick={() => start(true)} style={{ ...groot, background: GOUD }}>Start met geluid</button>
            <button onClick={() => start(false)} style={{ ...groot, background: 'transparent', color: GOUD, border: `2px solid ${GOUD}` }}>Start zonder geluid</button>
          </>
        : <button onClick={() => start(false)} style={{ ...groot, background: GOUD }}>Start camera (alleen beeld)</button>}
      {klaar && stand !== 'live' && stand !== 'bezig' && <button onClick={klaar} style={{ border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: 12, fontSize: 15 }}>Sluiten</button>}
      <div style={{ fontSize: 13, color: GRIJS }}>Zeg tegen wie je filmt dat er gefilmd wordt. Neem alleen gesprekken op waar je zelf aan deelneemt. Houd dit scherm open; op slot stopt de camera.</div>
    </div>
  );
}

const VAST_MS = 2000;

/** Stoppen kan alleen door twee seconden ingedrukt te houden (muis, vinger of toets). */
function HoudVastStop({ stop }: { stop: () => void }) {
  const [sinds, setSinds] = useState<number | null>(null);
  const [nu, setNu] = useState(0);
  useEffect(() => {
    if (sinds === null) return;
    const t = setInterval(() => {
      const n = Date.now(); setNu(n);
      if (n - sinds >= VAST_MS) { clearInterval(t); setSinds(null); stop(); }
    }, 50);
    return () => clearInterval(t);
  }, [sinds, stop]);
  const deel = sinds === null ? 0 : Math.min(1, (nu - sinds) / VAST_MS);
  const begin = () => { if (sinds === null) { setNu(Date.now()); setSinds(Date.now()); } };
  const los = () => setSinds(null);
  return (
    <button data-stoppen onPointerDown={begin} onPointerUp={los} onPointerLeave={los} onPointerCancel={los}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); begin(); } }}
      onKeyUp={los} onContextMenu={e => e.preventDefault()}
      style={{ position: 'relative', overflow: 'hidden', border: 0, background: '#3a1614', color: '#fff', padding: 14, fontSize: 17, fontWeight: 700, touchAction: 'none', userSelect: 'none' }}>
      <span aria-hidden="true" style={{ position: 'absolute', inset: 0, width: `${deel * 100}%`, background: ROOD }} />
      <span style={{ position: 'relative' }}>{sinds === null ? 'Houd ingedrukt om te stoppen' : 'Blijf vasthouden…'}</span>
    </button>
  );
}

/**
 * Een cameralink uit WhatsApp (beeld.py, uitnodigen): /sak/beeld/c/<sleutel>. De link is per
 * persoon en tijdelijk; verlopen of ingetrokken staat er in woorden, nooit een leeg scherm.
 */
export function CameraLink() {
  const sleutel = decodeURIComponent(location.pathname.split('/').pop() ?? '');
  const [d, setD] = useState<{ naam: string; whip: string; geluid: boolean; tot: string | null } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/beeld/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sleutel }) })
      .then(async r => {
        const x = await r.json().catch(() => null);
        if (!r.ok) throw new Error(x?.detail?.fout ?? `De server gaf fout ${r.status}. Vraag de meldkamer om een nieuwe link.`);
        setD(x); document.title = `SAK · ${x.naam} zendt`;
      })
      .catch(e => setFout(e instanceof TypeError ? 'Geen verbinding met de server. Controleer je internet en open de link opnieuw.' : String(e.message)));
  }, [sleutel]);
  const tot = d?.tot ? new Date(d.tot).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD }}>SAK</span>
        <span style={{ fontSize: 15 }}>{d?.naam ?? 'Cameralink'}</span>
      </div>
      {fout ? <div role="alert" data-link-stand="fout" style={{ color: ROOD, fontSize: 16 }}>{fout}</div>
        : !d ? <div data-link-stand="laden" style={{ color: '#8a949e' }}>Link controleren…</div>
        : <>
          {tot && <div data-link-tot style={{ color: '#8a949e', fontSize: 14 }}>Deze link is alleen voor jou en werkt tot {tot}.</div>}
          <Zender geluidMag={d.geluid} verbind={async () => ({ whip: d.whip, sleutel, geluid: d.geluid })} />
        </>}
    </div>
  );
}

/**
 * De QR-code van een evenement (beeld.py, qr_openen): /sak/beeld/q/<code>. Iedereen die scant
 * vult een naam in en zendt meteen, als een eigen bron. Deze telefoon onthoudt zijn eigen sleutel,
 * zodat opnieuw starten dezelfde tegel geeft.
 */
export function CameraQr() {
  const code = decodeURIComponent(location.pathname.split('/').pop() ?? '');
  const bewaar = `sak-beeld-qr:${code}`;
  const [info, setInfo] = useState<{ evenement: string; tot: string } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [naam, setNaam] = useState(() => localStorage.getItem(`${bewaar}:naam`) ?? '');
  const [klaar, setKlaar] = useState(false);
  async function vraag(b: Record<string, string>) {
    let r: Response;
    try { r = await fetch('/api/beeld/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, ...b }) }); }
    catch { throw new Error('Geen verbinding met de server. Controleer je internet en scan opnieuw.'); }
    const x = await r.json().catch(() => null);
    if (!r.ok) throw new Error(x?.detail?.fout ?? `De server gaf fout ${r.status}.`);
    return x;
  }
  useEffect(() => { vraag({}).then(setInfo).catch(e => setFout(e.message)); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const tot = info ? new Date(info.tot).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column', gap: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD }}>SAK</span>
        <span style={{ fontSize: 15 }}>{info ? `Live beeld naar de meldkamer · ${info.evenement}` : 'Live beeld naar de meldkamer'}</span>
      </div>
      {fout && !klaar ? <div role="alert" data-qr-stand="fout" style={{ color: ROOD, fontSize: 16 }}>{fout}</div>
        : !info ? <div data-qr-stand="laden" style={{ color: '#8a949e' }}>Code controleren…</div>
        : !klaar ? (
          <form data-qr-stand="naam" onSubmit={e => { e.preventDefault(); if (naam.trim()) { localStorage.setItem(`${bewaar}:naam`, naam.trim()); setKlaar(true); } }}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 15 }}>
              Je naam, zodat de meldkamer weet wie er filmt
              <input aria-label="Je naam" value={naam} onChange={e => setNaam(e.target.value)} maxLength={40} autoComplete="name"
                style={{ background: '#151a1f', color: '#e6e9ec', border: '1px solid #2c343c', padding: '12px 10px', fontSize: 17, width: '100%', minWidth: 0, boxSizing: 'border-box' }} />
            </label>
            <button type="submit" disabled={!naam.trim()} style={{ minHeight: 52, border: 0, background: GOUD, color: '#0a0c0e', fontSize: 17, fontWeight: 700 }}>Verder</button>
            <div style={{ color: '#8a949e', fontSize: 13 }}>Deze code werkt tot {tot}. Je krijgt geen account; de meldkamer ziet je naam zoals je hem hier typt.</div>
          </form>
        ) : (
          <Zender verbind={async () => {
            const eigen = localStorage.getItem(`${bewaar}:sleutel`);
            const x = await vraag(eigen ? { naam, sleutel: eigen } : { naam });
            localStorage.setItem(`${bewaar}:sleutel`, x.sleutel);
            return { whip: x.whip, sleutel: x.sleutel, geluid: x.geluid };
          }} />
        )}
    </div>
  );
}
