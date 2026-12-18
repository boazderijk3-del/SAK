// Pushmeldingen voor de mobiele meldkamer (Boaz, 17-12-2026): "De mobiele meldkamer
// moet ook whatsapp gesprekken binnen krijgen en pushmeldingen met geluid kunnen sturen".
//
// Per evenement, en alleen als je het zelf aanzet (een tik: de browser vraagt pas
// toestemming na een gebaar). Dan komen een nieuwe melding van buiten, een hulpknop,
// een onveilige situatie, een bericht van het personeel en een nieuw bericht in een
// gesprek ook met het scherm uit binnen, met het geluid en het trillen van de telefoon.
//
// Standen (CLAUDE.md, regel 2: storing is geen leegte), zoals MobielPush.tsx:
//  aan / uit / geweigerd / beginscherm (iPhone in Safari) / niet / stuk
import { useCallback, useEffect, useState, type CSSProperties } from 'react';

type Stand = 'laden' | 'aan' | 'uit' | 'geweigerd' | 'beginscherm' | 'niet' | 'stuk';
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const klein: CSSProperties = { minHeight: 36, padding: '0 12px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 13 };

function sleutelBytes(b64: string): Uint8Array {
  const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
const b64 = (b: ArrayBuffer | null) => b ? btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';
const post = (pad: string, body: unknown) => fetch(pad, {
  method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const SLEUTEL = (project: string) => 'sak-mk-push:' + project;

async function aanmelden(project: string, sub: PushSubscription) {
  const r = await post('/api/sak/push', { project, endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')) });
  if (!r.ok) throw new Error(String(r.status));
}

export function MeldkamerPush({ project }: { project: string }) {
  const [stand, setStand] = useState<Stand>('laden');
  const [melding, setMelding] = useState<string | null>(null);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const losStaand = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

  const bepaal = useCallback(async () => {
    setMelding(null);
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setStand(ios && !losStaand ? 'beginscherm' : 'niet'); return;
    }
    if (Notification.permission === 'denied') { setStand('geweigerd'); return; }
    // Per evenement onthouden op dit toestel; de server weet het ook, maar dit scherm vraagt niet.
    if (Notification.permission !== 'granted' || localStorage.getItem(SLEUTEL(project)) !== 'aan') { setStand('uit'); return; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) { setStand('uit'); return; }
      await aanmelden(project, sub);   // elke keer opnieuw: zo hangt het toestel aan wie nu is ingelogd
      setStand('aan');
    } catch { setStand('stuk'); }
  }, [ios, losStaand, project]);
  useEffect(() => { void bepaal(); }, [bepaal]);

  async function zetAan() {
    setMelding(null);
    try {
      const toestemming = await Notification.requestPermission();
      if (toestemming !== 'granted') { setStand(toestemming === 'denied' ? 'geweigerd' : 'uit'); return; }
      const reg = await navigator.serviceWorker.ready;
      const { sleutel } = await (await fetch('/api/sak/push/sleutel', { credentials: 'same-origin' })).json();
      const sub = await reg.pushManager.getSubscription()
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutelBytes(sleutel) as BufferSource });
      await aanmelden(project, sub);
      localStorage.setItem(SLEUTEL(project), 'aan');
      setStand('aan');
      setMelding('Meldingen staan aan. Doe een proef met het scherm uit.');
    } catch { setStand('stuk'); }
  }
  async function zetUit() {
    setMelding(null);
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) await post('/api/sak/push/uit', { project, endpoint: sub.endpoint });
    } catch { /* het toestel vergeten kan altijd; de server ruimt een dood adres zelf op */ }
    localStorage.removeItem(SLEUTEL(project));
    setStand('uit');
  }
  async function proef() {
    setMelding(null);
    const r = await post('/api/sak/push/proef', { project }).catch(() => null);
    setMelding(r?.ok ? 'Proefmelding verstuurd. Komt hij niet, kijk dan of meldingen voor deze site aan staan.' : 'Proef mislukt: geen verbinding?');
  }

  if (stand === 'laden') return null;
  if (stand === 'aan') return (
    <div data-mk-push="aan" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: GROEN, flexWrap: 'wrap' }}>
      <span style={{ flex: '1 1 160px' }}>● Meldingen op deze telefoon staan aan</span>
      <button onClick={proef} style={klein}>Proef</button>
      <button onClick={zetUit} style={{ ...klein, color: '#8a949e' }}>Uit</button>
      {melding && <div role="status" style={{ width: '100%', color: '#c3cad1' }}>{melding}</div>}
    </div>
  );
  const tekst: Record<Exclude<Stand, 'laden' | 'aan'>, string> = {
    uit: 'Zet meldingen aan: dan hoor en voel je nieuwe meldingen, hulpvragen, WhatsApp en berichten van dit evenement, ook met het scherm uit.',
    stuk: 'Meldingen aanzetten mislukte. Probeer het opnieuw; tot die tijd alleen met deze pagina open.',
    geweigerd: 'Meldingen zijn geweigerd voor deze site. Zet ze aan in de instellingen van je browser (slotje of ⋮ → Site-instellingen → Meldingen) en laad opnieuw.',
    beginscherm: 'Op de iPhone: tik op Deel → "Zet op beginscherm", open SAK vanaf het beginscherm en zet daar meldingen aan.',
    niet: 'Deze browser kan geen meldingen ontvangen. Houd deze pagina open; het geluid speelt dan wel.',
  };
  return (
    <div role="region" aria-label="Meldingen op deze telefoon" data-mk-push={stand} className="sak-kaart"
      style={{ border: `1px solid ${stand === 'stuk' ? ROOD : GOUD}`, background: 'rgba(242,179,61,.08)', padding: '8px 8px 8px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 180px', fontSize: 14, lineHeight: 1.35 }}>{tekst[stand]}</div>
      {(stand === 'uit' || stand === 'stuk') && (
        <button onClick={zetAan} style={{ minHeight: 44, border: 0, background: GOUD, color: '#0a0c0e', cursor: 'pointer', fontSize: 15, fontWeight: 700, padding: '0 14px' }}>
          Meldingen aanzetten
        </button>
      )}
      {melding && <div role="status" style={{ width: '100%', fontSize: 13 }}>{melding}</div>}
    </div>
  );
}
