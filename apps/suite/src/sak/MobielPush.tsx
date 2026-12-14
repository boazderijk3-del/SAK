// Pushmeldingen aanzetten op de telefoon (pilot, 09-12-2026). Zonder dit hoort
// een beveiliger een nieuwe opdracht alleen met de app open. De browser vraagt
// toestemming alleen na een tik, dus het is een knop, geen automatische vraag.
//
// Standen (CLAUDE.md, regel 2: storing is geen leegte):
//  aan        groen regeltje + proefknop
//  uit        gouden balk "Meldingen aanzetten" (hier moet een mens iets doen)
//  geweigerd  gouden balk met uitleg hoe het terug aan kan
//  beginscherm  iPhone in Safari: eerst op het beginscherm zetten
//  niet       deze browser kan het niet: zeg dat, en dat de portofoon blijft
//  stuk       aanmelden mislukte: zeg dat, met opnieuw proberen
import { useCallback, useEffect, useState, type CSSProperties } from 'react';

type Stand = 'laden' | 'aan' | 'uit' | 'geweigerd' | 'beginscherm' | 'niet' | 'stuk';
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const knop: CSSProperties = { minHeight: 44, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };

function sleutelBytes(b64: string): Uint8Array {
  const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
const b64 = (b: ArrayBuffer | null) => b ? btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';

async function aanmelden(sub: PushSubscription) {
  const r = await fetch('/api/mobiel/push', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')) }),
  });
  if (!r.ok) throw new Error(String(r.status));
}

export function PushKnop({ volledig }: { volledig: boolean }) {
  const [stand, setStand] = useState<Stand>('laden');
  const [melding, setMelding] = useState<string | null>(null);

  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const losStaand = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

  const bepaal = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setStand(ios && !losStaand ? 'beginscherm' : 'niet'); return;
    }
    if (Notification.permission === 'denied') { setStand('geweigerd'); return; }
    if (Notification.permission !== 'granted') { setStand('uit'); return; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) { setStand('uit'); return; }
      await aanmelden(sub);   // elke keer opnieuw: zo hangt het toestel aan wie nu is ingelogd
      setStand('aan');
    } catch { setStand('stuk'); }
  }, [ios, losStaand]);
  useEffect(() => { bepaal(); }, [bepaal]);

  async function zetAan() {
    setMelding(null);
    try {
      const toestemming = await Notification.requestPermission();
      if (toestemming !== 'granted') { setStand(toestemming === 'denied' ? 'geweigerd' : 'uit'); return; }
      const reg = await navigator.serviceWorker.ready;
      const { sleutel } = await (await fetch('/api/mobiel/push/sleutel', { credentials: 'same-origin' })).json();
      const sub = await reg.pushManager.getSubscription()
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutelBytes(sleutel) as BufferSource });
      await aanmelden(sub);
      setStand('aan');
      setMelding('Meldingen staan aan. Doe een proef met het scherm uit.');
    } catch { setStand('stuk'); }
  }

  async function proef() {
    setMelding(null);
    const r = await fetch('/api/mobiel/push/proef', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
    setMelding(r?.ok ? 'Proefmelding verstuurd. Komt hij niet binnen, kijk dan of meldingen voor deze site aan staan.' : 'Proef mislukt: geen verbinding?');
  }

  if (stand === 'laden') return null;
  if (stand === 'aan') return volledig ? (
    <div data-push="aan" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: GROEN, flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}>● Meldingen op dit toestel staan aan</span>
      <button onClick={proef} style={{ ...knop, minHeight: 36 }}>Proefmelding</button>
      {melding && <div role="status" style={{ width: '100%', color: '#c3cad1' }}>{melding}</div>}
    </div>
  ) : null;

  const tekst: Record<Exclude<Stand, 'laden' | 'aan'>, string> = {
    uit: 'Zet meldingen aan, dan trilt je telefoon bij een nieuwe opdracht, ook met het scherm uit.',
    geweigerd: 'Meldingen zijn geweigerd. Zet ze aan in de instellingen van je browser (slotje of ⋮ → Site-instellingen → Meldingen), en laad de app opnieuw.',
    beginscherm: 'Op de iPhone: tik op Deel → "Zet op beginscherm", open SAK vanaf het beginscherm en zet daar meldingen aan.',
    niet: 'Deze browser kan geen meldingen ontvangen. Houd de app open en luister naar de portofoon.',
    stuk: 'Meldingen aanzetten is mislukt. Probeer het opnieuw; tot die tijd alleen met de app open.',
  };
  // Uit of stuk: één smalle regel, zodat een lopende opdracht bovenaan past (stroomlijnen 10-12-2026).
  if (stand === 'uit' || stand === 'stuk') return (
    <div role="region" aria-label="Meldingen" data-push={stand} className="sak-kaart"
      style={{ border: `1px solid ${stand === 'stuk' ? ROOD : GOUD}`, background: 'rgba(242,179,61,.08)', padding: '8px 8px 8px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 180px', fontSize: 14, lineHeight: 1.35 }}>
        {stand === 'stuk' ? 'Meldingen aanzetten mislukte. Probeer opnieuw.' : 'Zet meldingen aan: dan trilt je telefoon bij een opdracht, ook met het scherm uit.'}
      </div>
      <button onClick={zetAan} style={{ minHeight: 44, border: 0, background: GOUD, color: '#0a0c0e', cursor: 'pointer', fontSize: 15, fontWeight: 700, padding: '0 14px' }}>
        Meldingen aanzetten
      </button>
      {melding && <div role="status" style={{ width: '100%', fontSize: 13 }}>{melding}</div>}
    </div>
  );
  return (
    <div role="region" aria-label="Meldingen" data-push={stand} className="sak-kaart" style={{ border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.08)', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 14, lineHeight: 1.4 }}>{tekst[stand]}</div>
      {melding && <div role="status" style={{ fontSize: 13 }}>{melding}</div>}
    </div>
  );
}

// Taken ook via WhatsApp (Boaz, 14-12-2026). De medewerker zet het zelf aan:
// dat is de toestemming die WhatsApp eist. Uit = afgemeld, ook in de meldkamer.
type WaStand = { aan: boolean; telefoon: string | null; aangesloten: boolean };

export function WhatsappKaart({ volledig }: { volledig: boolean }) {
  const [st, setSt] = useState<WaStand | null>(null);
  const [open, setOpen] = useState(false);
  const [tel, setTel] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/mobiel/whatsapp', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(setSt).catch(() => setSt(null));
  }, []);
  async function zet(aan: boolean) {
    setFout(null);
    const r = await fetch('/api/mobiel/whatsapp', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aan, telefoon: tel }) }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (!r?.ok) { setFout(d?.detail?.fout ?? 'Geen verbinding met de server.'); return; }
    setSt(d); setOpen(false); setTel('');
  }
  if (!volledig || !st || !st.aangesloten) return null;
  if (st.aan) return (
    <div data-whatsapp="aan" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: GROEN, flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}>● Taken komen ook via WhatsApp ({st.telefoon})</span>
      <button onClick={() => void zet(false)} style={{ ...knop, minHeight: 36 }}>Uitzetten</button>
      {fout && <div role="alert" style={{ width: '100%', color: ROOD }}>{fout}</div>}
    </div>
  );
  if (!open) return (
    <button data-whatsapp="uit" onClick={() => setOpen(true)} style={{ ...knop, minHeight: 36, alignSelf: 'flex-start', fontSize: 13, color: '#c3cad1' }}>
      Taken ook via WhatsApp krijgen?
    </button>
  );
  return (
    <form aria-label="WhatsApp aanzetten" onSubmit={e => { e.preventDefault(); void zet(true); }} className="sak-kaart"
      style={{ border: '1px solid #2c343c', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 14, lineHeight: 1.4 }}>
        Je krijgt taken van de meldkamer dan ook als WhatsApp-bericht, met knoppen om ze af te vinken. Terug STOP sturen zet het uit.
      </div>
      <input aria-label="Je 06-nummer" value={tel} onChange={e => setTel(e.target.value)} placeholder={st.telefoon ? `Zelfde nummer (${st.telefoon}) of een ander` : 'Je 06-nummer'}
        inputMode="tel" style={{ minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', fontSize: 15, width: '100%', minWidth: 0, boxSizing: 'border-box' }} />
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" style={{ minHeight: 44, border: 0, background: GOUD, color: '#0a0c0e', cursor: 'pointer', fontSize: 15, fontWeight: 700, padding: '0 14px' }}>Aanzetten</button>
        <button type="button" onClick={() => setOpen(false)} style={knop}>Annuleer</button>
      </div>
    </form>
  );
}
