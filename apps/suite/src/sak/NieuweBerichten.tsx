// Nieuwe berichten laten opvallen (Boaz, 17-12-2026): "ik heb naar de meldkamer
// geappt en het komt binnen, maar er springt niets in het oog."
//
// Een nieuw bericht in een gesprek (WhatsApp of de meldpagina) geeft:
// - een geluid (twee tikjes, zelfde knop als het andere meldkamergeluid);
// - een goud kaartje bovenaan Binnen met wie, de tekst en "Openen", tot iemand het
//   gesprek opent of op "Later" drukt (goud = hier moet een mens naar kijken);
// - een teller en knipperende titel in het tabblad als de meldkamer niet in beeld is;
// - als de centralist dat aanzet: een melding van de computer zelf, ook als de
//   browser achter een ander venster zit.
// Ook voor een ander evenement dan het gekozen: wie op het verkeerde evenement
// staat, mist anders juist het bericht dat ertoe doet.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { gesprekApi, tijd, type Gesprek } from './api';
import { kanaalNaam } from './Gesprek';
import type { Soort } from './geluid';

const GOUD = '#f2b33d', WA = '#25d366';
const BUREAUBLAD = 'sak-bureaubladmelding';
const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) => <span aria-hidden="true" style={ms(s, st)}>{n}</span>;

export type Bureaublad = 'kan-niet' | 'vraag' | 'aan' | 'uit' | 'geweigerd';

function bureaubladStand(): Bureaublad {
  if (typeof Notification === 'undefined') return 'kan-niet';
  if (Notification.permission === 'denied') return 'geweigerd';
  if (Notification.permission === 'default') return 'vraag';
  return localStorage.getItem(BUREAUBLAD) === 'uit' ? 'uit' : 'aan';
}

/**
 * Houdt de gesprekken bij en zegt wat er nieuw binnenkwam.
 * `projecten`: de evenementen die dit scherm mag tonen (null = nog onbekend).
 */
export function useNieuweBerichten({ projecten, ververs, speel, geluidAan, open }: {
  projecten: Set<string> | null; ververs: number; speel: (s: Soort) => void; geluidAan: boolean;
  open: (g: Gesprek) => void;
}) {
  const [gesprekken, setGesprekken] = useState<Gesprek[] | null>(null);
  const [weg, setWeg] = useState<Record<string, string>>({});      // gesprek -> bericht-id dat op "Later" kreeg
  const [knipper, setKnipper] = useState<string | null>(null);     // tabbladtitel zolang de meldkamer niet in beeld is
  const [bureaublad, setBureaublad] = useState<Bureaublad>(bureaubladStand);
  const gezien = useRef<Map<string, string> | null>(null);         // gesprek -> laatste binnengekomen bericht
  const opRef = useRef({ speel, geluidAan, open, bureaublad });
  opRef.current = { speel, geluidAan, open, bureaublad };

  useEffect(() => {
    // Alle evenementen in één keer: zo valt ook een bericht bij een ander evenement op.
    gesprekApi.lijst(null).then(d => setGesprekken(d.gesprekken)).catch(() => {});
  }, [ververs]);

  const zichtbaar = gesprekken && projecten ? gesprekken.filter(g => !g.projectId || projecten.has(g.projectId)) : null;

  useEffect(() => {
    if (!zichtbaar) return;
    const nu = new Map(zichtbaar.filter(g => g.laatsteIn).map(g => [g.id, g.laatsteIn!.id]));
    if (gezien.current === null) { gezien.current = nu; return; }
    // Nieuw = een ander laatste binnengekomen bericht dan we kenden. Niet op "ongelezen":
    // staat het gesprek open, dan is het al gelezen voordat deze lijst terugkomt.
    const nieuw = zichtbaar.filter(g => g.laatsteIn && gezien.current!.get(g.id) !== g.laatsteIn.id);
    gezien.current = nu;
    if (!nieuw.length) return;
    const { speel, geluidAan, open, bureaublad } = opRef.current;
    if (geluidAan) speel('bericht');
    const eerste = nieuw[0];
    if (document.hidden || !document.hasFocus()) {
      setKnipper(nieuw.length > 1 ? `${nieuw.length} nieuwe berichten` : `Bericht van ${eerste.contact?.naam || eerste.naam || 'de melder'}`);
      if (bureaublad === 'aan' && typeof Notification !== 'undefined') {
        for (const g of nieuw.slice(0, 3)) {
          try {
            const n = new Notification(g.kanaal === 'whatsapp' ? 'Nieuw WhatsApp-bericht' : 'Nieuw bericht van een melder', {
              body: `${kanaalNaam(g)}\n${g.laatsteIn!.tekst}`, tag: 'sak-gesprek-' + g.id, icon: '/favicon.svg',
            });
            n.onclick = () => { window.focus(); open(g); n.close(); };
          } catch { /* sommige browsers willen dit alleen via een service worker; het kaartje staat er toch */ }
        }
      }
    }
  }, [zichtbaar]); // eslint-disable-line react-hooks/exhaustive-deps

  // Terug in beeld: de titel houdt op met knipperen.
  useEffect(() => {
    const terug = () => { if (!document.hidden && document.hasFocus()) setKnipper(null); };
    document.addEventListener('visibilitychange', terug);
    window.addEventListener('focus', terug);
    return () => { document.removeEventListener('visibilitychange', terug); window.removeEventListener('focus', terug); };
  }, []);

  // Een kaartje per gesprek met iets ongelezens, tot het gelezen is of op "Later" kreeg.
  const kaartjes = (zichtbaar ?? []).filter(g => g.ongelezen > 0 && !g.gesloten && g.laatsteIn && weg[g.id] !== g.laatsteIn.id)
    .sort((a, b) => b.laatsteIn!.tijd.localeCompare(a.laatsteIn!.tijd));
  const later = useCallback((g: Gesprek) => setWeg(w => ({ ...w, [g.id]: g.laatsteIn?.id ?? '' })), []);

  async function wisselBureaublad() {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'default') {
      const p = await Notification.requestPermission();
      if (p === 'granted') localStorage.setItem(BUREAUBLAD, 'aan');
    } else if (Notification.permission === 'granted') {
      localStorage.setItem(BUREAUBLAD, bureaublad === 'aan' ? 'uit' : 'aan');
    }
    setBureaublad(bureaubladStand());
  }

  const ongelezenPer = (project: string | null) =>
    (zichtbaar ?? []).filter(g => !project || g.projectId === project).reduce((n, g) => n + g.ongelezen, 0);
  return { kaartjes, later, knipper, bureaublad, wisselBureaublad, ongelezenPer, totaal: ongelezenPer(null) };
}

/** De gouden kaartjes. Hooguit twee, de rest als "+ n meer".
 *  Sinds de herindeling (25-12-2026) staan ze bovenaan Binnen, waar alles binnenkomt, en
 *  niet meer zwevend over de melding: daar lagen ze over de tabs en de knoppen waarmee je werkt. */
export function BerichtKaartjes({ kaartjes: alle, projectId, projectNaam, open, later, paneelOpen }: {
  kaartjes: Gesprek[]; projectId: string | null; projectNaam: (id: string) => string;
  open: (g: Gesprek) => void; later: (g: Gesprek) => void;
  /** Staat Gesprekken open, dan staan die van dit evenement daar al in goud: geen kaartje erover. */
  paneelOpen: boolean;
}) {
  const kaartjes = paneelOpen ? alle.filter(g => g.projectId !== projectId) : alle;
  if (!kaartjes.length) return null;
  const toon = kaartjes.slice(0, 2);
  return (
    <div role="region" aria-label="Nieuwe berichten" aria-live="polite"
      style={{ padding: '8px 10px', borderBottom: '1px solid #232a31', display: 'flex', flexDirection: 'column', gap: 6 }}>
      {toon.map(g => {
        const ander = g.projectId && g.projectId !== projectId;
        return (
          <div key={g.id} data-bericht-kaartje={g.id} className="sak-nieuw-kaartje"
            style={{ background: '#14181c', border: `1px solid ${GOUD}`, borderLeft: `4px solid ${GOUD}`, padding: '10px 12px', color: '#e6e9ec' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, letterSpacing: '.08em', textTransform: 'uppercase', color: GOUD }}>
              <Icoon n={g.kanaal === 'whatsapp' ? 'chat' : 'language'} s={15} st={{ color: g.kanaal === 'whatsapp' ? WA : GOUD }} />
              <span style={{ flex: 1 }}>{g.kanaal === 'whatsapp' ? 'Nieuw WhatsApp-bericht' : 'Nieuw bericht van de melder'}{g.ongelezen > 1 ? ` (${g.ongelezen})` : ''}</span>
              <span style={{ color: '#8a949e', letterSpacing: 0, textTransform: 'none', font: "400 11px 'JetBrains Mono',monospace" }}>{tijd(g.laatsteIn!.tijd)}</span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, marginTop: 5 }}>{kanaalNaam(g)}</div>
            {ander && <div style={{ fontSize: 12, color: GOUD, marginTop: 2 }}>Bij {projectNaam(g.projectId!)}, niet het evenement dat nu gekozen is</div>}
            <div style={{ fontSize: 13, lineHeight: 1.4, color: '#c3cad1', marginTop: 5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{g.laatsteIn!.tekst}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 9 }}>
              <button onClick={() => open(g)}
                style={{ border: `1px solid ${GOUD}`, background: GOUD, color: '#0a0c0e', padding: '5px 12px', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
                Openen
              </button>
              <button onClick={() => later(g)} aria-label={`Later: ${kanaalNaam(g)}`}
                style={{ border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 10px', cursor: 'pointer', fontSize: 13 }}>
                Later
              </button>
            </div>
          </div>
        );
      })}
      {kaartjes.length > toon.length && (
        <div style={{ alignSelf: 'flex-end', fontSize: 12, color: GOUD, background: '#14181c', border: `1px solid ${GOUD}`, padding: '3px 8px' }}>
          + {kaartjes.length - toon.length} meer onder Melders
        </div>
      )}
    </div>
  );
}
