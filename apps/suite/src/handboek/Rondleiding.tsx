// Klik-rondleiding door SAK Mobiel (Boaz, 15-12-2026: "beide", klik-rondleiding +
// filmpjes). Voor wie de app voor het eerst ziet, op een luid evenement: geen
// geluid, geen netwerk nodig (de stappen zitten in de app), en er gaat niets naar
// de meldkamer zolang je hem volgt.
//
// Hij start NOOIT vanzelf over het scherm heen: een nieuwe opdracht of een
// hulpvraag gaat altijd voor. Eerst staat er een kaart in de lijst ("Nieuw in
// SAK?"); pas na een tik begint hij. Komt er tijdens de rondleiding een opdracht
// binnen, dan verdwijnt hij (de app tekent hem dan niet).
import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';

export type Stap = { doel: string | null; titel: string; tekst: string };

/** De stappen voor de telefoon. `doel` is de waarde van data-rondleiding op het
 *  scherm; ontbreekt dat (bijv. geen shift), dan staat de uitleg in het midden. */
export const STAPPEN_TELEFOON: Stap[] = [
  { doel: null, titel: 'Welkom bij SAK', tekst: 'In zeven stappen zie je waar alles zit. Zolang je de rondleiding volgt, gaat er niets naar de meldkamer.' },
  { doel: 'verbinding', titel: 'Online of offline', tekst: 'Groen ONLINE: je krijgt opdrachten binnen. Staat hier OFFLINE, dan komt er niets binnen. Gebruik dan de portofoon.' },
  { doel: 'shift', titel: 'Je shift', tekst: 'Hier begin en eindig je je shift. Met een QR-code loopt hij al vanaf het inchecken.' },
  { doel: 'acties', titel: 'Mijn acties', tekst: 'Hier staan je taken. Een nieuwe opdracht neemt het hele scherm over: tik dan "Ontvangen, ik ga". Daarna steeds de grote knop voor de volgende stap, en Afronden.' },
  { doel: 'hulp', titel: 'Hulp nodig?', tekst: 'Rood is spoed, oranje assistentie, groen hulp zonder haast. Sanitair voor pauze, wc of eten; EHBO bij een ongeval. Je positie gaat mee. Bij spoed roep je het ook om via de portofoon.' },
  { doel: 'tabs', titel: 'Berichten', tekst: 'Wat de meldkamer naar jou of je groep stuurt, staat onder Berichten. Je telefoon trilt bij een nieuw bericht.' },
  { doel: 'hulpvraag', titel: 'Vraagteken', tekst: 'Hier vind je het handboek, en kun je deze rondleiding altijd opnieuw doen. Succes vandaag.' },
];

const SLEUTEL = 'sak-rondleiding-telefoon';
export const rondleidingGezien = () => { try { return localStorage.getItem(SLEUTEL) !== null; } catch { return true; } };
export const zetRondleidingGezien = (hoe: 'klaar' | 'later') => { try { localStorage.setItem(SLEUTEL, hoe); } catch { /* vol */ } };

const goud = '#f2b33d';
const knop = (vol: boolean): CSSProperties => ({
  minHeight: 48, padding: '0 16px', border: vol ? 0 : '1px solid #2c343c', background: vol ? goud : 'transparent',
  color: vol ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', font: "700 15px Barlow, sans-serif",
});

/** De kaart in de lijst op Taken: uitnodigen, niet overnemen. */
export function RondleidingKaart({ start, later }: { start: () => void; later: () => void }) {
  return (
    <section aria-label="Rondleiding" data-rondleiding-kaart className="sak-kaart"
      style={{ flex: 'none', border: `1px solid ${goud}`, background: 'rgba(242,179,61,.06)', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: 24, lineHeight: 1, fontFeatureSettings: "'liga'", color: goud }}>tour</span>
        <span style={{ flex: 1, fontSize: 16, fontWeight: 700 }}>Nieuw in SAK?</span>
      </div>
      <div style={{ fontSize: 15, color: '#c3cad1', lineHeight: 1.4 }}>Een rondleiding van een minuut: waar je opdrachten komen, de hulpknoppen en wat je doet zonder bereik.</div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button onClick={start} style={{ ...knop(true), flex: 1 }}>Start de rondleiding</button>
        <button onClick={later} style={knop(false)}>Niet nu</button>
      </div>
    </section>
  );
}

type Vak = { top: number; left: number; width: number; height: number };

/** Het vak om een element; een omhulsel met display: contents heeft er zelf geen,
 *  dan het vak om zijn kinderen. Leeg (niets getekend) is null. */
function vakVan(el: HTMLElement): Vak | null {
  const r = el.getBoundingClientRect();
  if (r.width || r.height) return { top: r.top, left: r.left, width: r.width, height: r.height };
  const kids = Array.from(el.children).map(k => k.getBoundingClientRect()).filter(k => k.width || k.height);
  if (!kids.length) return null;
  const top = Math.min(...kids.map(k => k.top)), left = Math.min(...kids.map(k => k.left));
  return { top, left, width: Math.max(...kids.map(k => k.right)) - left, height: Math.max(...kids.map(k => k.bottom)) - top };
}

/** De rondleiding zelf: het scherm donker, één ding uitgelicht, één zin uitleg. */
export function Rondleiding({ stappen, klaar }: { stappen: Stap[]; klaar: () => void }) {
  const [n, setN] = useState(0);
  const [vak, setVak] = useState<Vak | null>(null);
  const stap = stappen[n];
  const laatste = n === stappen.length - 1;

  useLayoutEffect(() => {
    const el = stap.doel ? document.querySelector<HTMLElement>(`[data-rondleiding="${stap.doel}"]`) : null;
    if (!el || !vakVan(el)) { setVak(null); return; }
    (el.firstElementChild && !el.getBoundingClientRect().height ? el.firstElementChild : el).scrollIntoView({ block: 'center' });
    // Opnieuw meten bij elk scrollen (ook binnen de lijst, en zacht scrollen loopt na).
    const meet = () => setVak(vakVan(el));
    meet();
    window.addEventListener('resize', meet);
    window.addEventListener('scroll', meet, true);
    const t = window.setTimeout(meet, 400);
    return () => { window.removeEventListener('resize', meet); window.removeEventListener('scroll', meet, true); clearTimeout(t); };
  }, [stap.doel]);
  useEffect(() => {
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') klaar(); };
    window.addEventListener('keydown', toets);
    return () => window.removeEventListener('keydown', toets);
  }, [klaar]);

  // De uitleg onder het uitgelichte vak, of erboven als het onderaan staat.
  const onder = vak ? vak.top + vak.height / 2 < window.innerHeight / 2 : true;
  const kaartPlek: CSSProperties = !vak
    ? { top: '50%', transform: 'translateY(-50%)' }
    : onder ? { top: Math.min(vak.top + vak.height + 12, window.innerHeight - 220) } : { bottom: Math.max(window.innerHeight - vak.top + 12, 12) };

  return (
    <div role="dialog" aria-modal="true" aria-label={`Rondleiding, stap ${n + 1} van ${stappen.length}`} data-rondleiding-stap={n + 1}
      style={{ position: 'fixed', inset: 0, zIndex: 20 }}>
      {vak
        ? <div aria-hidden="true" style={{ position: 'fixed', top: vak.top - 4, left: vak.left - 4, width: vak.width + 8, height: vak.height + 8, border: `2px solid ${goud}`, borderRadius: 6, boxShadow: '0 0 0 9999px rgba(5,6,7,.78)', transition: 'all .2s ease' }} />
        : <div aria-hidden="true" style={{ position: 'fixed', inset: 0, background: 'rgba(5,6,7,.78)' }} />}
      <div style={{ position: 'fixed', left: '50%', marginLeft: -Math.min(200, window.innerWidth / 2 - 12), width: Math.min(400, window.innerWidth - 24), ...kaartPlek,
        background: '#12161a', border: '1px solid #2c343c', padding: 16, display: 'flex', flexDirection: 'column', gap: 10, color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ flex: 1, fontSize: 19, fontWeight: 700 }}>{stap.titel}</span>
          <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{n + 1}/{stappen.length}</span>
        </div>
        <div style={{ fontSize: 16, lineHeight: 1.45, color: '#c3cad1' }}>{stap.tekst}</div>
        <div style={{ display: 'flex', gap: 6 }}>
          {n > 0 && <button onClick={() => setN(n - 1)} style={knop(false)}>Vorige</button>}
          <button onClick={() => laatste ? klaar() : setN(n + 1)} style={{ ...knop(true), flex: 1 }}>{laatste ? 'Klaar' : 'Volgende'}</button>
          {!laatste && <button onClick={klaar} style={knop(false)}>Stoppen</button>}
        </div>
      </div>
    </div>
  );
}

/** "Rondleiding opnieuw doen" in het handboek: de app start hem dan meteen, één keer. */
const NU = 'sak-rondleiding-nu';
export const zetRondleidingOpnieuw = () => { try { sessionStorage.setItem(NU, '1'); } catch { /* geen opslag */ } };
export const pakRondleidingNu = () => { try { const j = sessionStorage.getItem(NU) !== null; sessionStorage.removeItem(NU); return j; } catch { return false; } };
