// Voor de leiding in de app (Boaz 13-12-2026): de teamleider en de hoofd beveiliging.
//
// - Afgehandeld: wat er dicht is, met wie erheen ging en hoe het afliep, en notities
//   erbij "i.v.m. latere bevraging". Een notitie is een regel in het logboek van de
//   melding: op naam, met tijd, nooit te wijzigen; de meldkamer en het
//   beveiligersrapport zien hem ook. Geen melder en geen contactgegevens (08-…).
// - Snelkoppelingen naar wat deze rol nog meer mag (veld.py): de mobiele meldkamer,
//   in- en uitchecken, spullen uitgeven, Beheer. En de publieke meldpagina voor gasten.
// - useToestelStand: de telefoon vertelt de server of meldingen en locatie aan staan
//   (het puntje in Beheer).
import { useEffect, useState, type CSSProperties } from 'react';
import { ApiFout, tijd, wanneer } from './api';
import { mobiel, type Afgehandeld, type Ik, type Toestemming } from './mobiel-api';

const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const PRC: Record<string, string> = { P1: '#ff5f57', P2: '#ff9f43', P3: '#4fd18b' };

export function MobielAfgehandeld({ ververs }: { ververs: number }) {
  const [lijst, setLijst] = useState<Afgehandeld[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [alleen, setAlleen] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [tekst, setTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  useEffect(() => { mobiel.afgehandeld().then(l => { setLijst(l); setFout(null); }).catch((e: ApiFout) => setFout(e.message)); }, [ververs]);

  const rijen = (lijst ?? []).filter(m => !alleen || m.mijnTeam);
  async function schrijf(id: string) {
    setBezig(true);
    try { setLijst(await mobiel.notitie(id, tekst.trim())); setTekst(''); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  return (
    <div data-afgehandeld style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e', flex: 1 }}>Afgehandeld</span>
        {([[true, 'Mijn team'], [false, 'Alles']] as const).map(([w, label]) => (
          <button key={label} aria-pressed={alleen === w} onClick={() => setAlleen(w)}
            style={{ minHeight: 40, padding: '0 12px', border: `1px solid ${alleen === w ? '#e6e9ec' : '#2c343c'}`, background: alleen === w ? '#e6e9ec' : 'transparent', color: alleen === w ? '#0a0c0e' : '#c3cad1', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
            {label}
          </button>
        ))}
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 14 }}>Niet gelukt: {fout}</div>}
      {lijst === null && !fout && <div style={{ color: '#8a949e', fontSize: 14 }}>Laden…</div>}
      {lijst !== null && rijen.length === 0 && (
        <div style={{ color: '#8a949e', fontSize: 14, lineHeight: 1.4 }}>
          {alleen ? 'Nog niets afgehandeld waar jouw team bij was. Onder Alles staat wat er in het hele evenement dicht is.'
                  : 'Nog geen afgehandelde meldingen in dit evenement.'}
        </div>
      )}
      {rijen.map(m => {
        const uit = open === m.id;
        return (
          <div key={m.id} data-afgehandeld-melding={m.nummer} style={{ border: '1px solid #232a31', borderLeft: `4px solid ${m.status === 'Opgelost' ? '#4fd18b' : '#5b646d'}`, background: '#0d1013' }}>
            <button onClick={() => { setOpen(uit ? null : m.id); setTekst(''); }} aria-expanded={uit}
              style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 3, padding: '10px 12px', border: 0, background: 'transparent', color: '#e6e9ec', textAlign: 'left', cursor: 'pointer' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                <span style={{ fontSize: 16, fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.categorie ?? m.type}</span>
                <span style={{ font: "700 11px 'JetBrains Mono',monospace", padding: '1px 7px', background: PRC[m.prioriteit], color: '#0a0c0e' }}>{m.prioriteit}</span>
              </span>
              <span style={{ fontSize: 13, color: '#8a949e' }}>{m.nummer} · {tijd(m.tijd)} · {m.locatie || 'locatie onbekend'}</span>
              <span style={{ fontSize: 13, color: m.status === 'Opgelost' ? '#4fd18b' : '#8a949e' }}>
                {m.status === 'Opgelost' ? 'Opgelost' : 'Afgewezen'}{m.afgehandeld.door ? ` door ${m.afgehandeld.door}` : ''}{m.afgehandeld.tijd ? ` om ${tijd(m.afgehandeld.tijd)}` : ''}
                {m.afloop ? ` · ${m.afloop}` : ''}
              </span>
              {m.notities.length > 0 && <span style={{ fontSize: 12, color: '#c3cad1' }}><Icoon n="sticky_note_2" s={14} /> {m.notities.length === 1 ? '1 notitie' : `${m.notities.length} notities`}</span>}
            </button>
            {uit && (
              <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 14, lineHeight: 1.4 }}>
                {m.tekst && <div>{m.tekst}</div>}
                {m.afgehandeld.notitie && <div style={{ color: '#c3cad1' }}>Afsluiting: {m.afgehandeld.notitie}</div>}
                {m.opdrachten.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {m.opdrachten.map((o, i) => <span key={i} style={{ color: '#c3cad1' }}>→ {o.wie.join(', ') || 'onbekend'}: {o.titel} ({o.status.toLowerCase()})</span>)}
                  </div>
                )}
                {m.notities.map((n, i) => (
                  <div key={i} data-notitie style={{ borderLeft: '2px solid #2c343c', paddingLeft: 8 }}>
                    <div>{n.tekst}</div>
                    <div style={{ fontSize: 12, color: '#8a949e' }}>{n.door ?? 'onbekend'} · {wanneer(n.tijd)}{n.via ? ` · ${n.via}` : ''}</div>
                  </div>
                ))}
                <form onSubmit={e => { e.preventDefault(); if (tekst.trim()) void schrijf(m.id); }} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <textarea aria-label="Notitie" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000} rows={3}
                    placeholder="Wat je zag, wie erbij was, wat er gezegd is…"
                    style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16, fontFamily: 'inherit' }} />
                  <button type="submit" disabled={bezig || !tekst.trim()}
                    style={{ minHeight: 48, border: 0, background: tekst.trim() ? '#f2b33d' : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" }}>
                    Notitie toevoegen
                  </button>
                  <div style={{ fontSize: 12, color: '#8a949e' }}>Een notitie blijft staan, op jouw naam en met de tijd. Verbeteren is een nieuwe notitie.</div>
                </form>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Wat deze rol nog meer mag, als knoppen; en de meldpagina voor gasten. Niets als er niets is. */
export function Snelkoppelingen({ plek }: { plek: Ik['plekken'][number] | undefined }) {
  if (!plek) return null;
  const pid = plek.projectId;
  const links: [string, string, string, string][] = [];
  if (plek.meldkamer) links.push(['meldkamer', 'support_agent', 'Meldkamer', `/sak/meldkamer/mobiel?project=${pid}`]);
  if (plek.service) {
    links.push(['inchecken', 'how_to_reg', 'In- en uitchecken', `/sak/beheer?project=${pid}`]);
    links.push(['spullen', 'settings_input_antenna', 'Spullen uitgeven', `/sak/materiaal?project=${pid}`]);
  }
  return (
    <div data-snelkoppelingen style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {links.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: links.length === 1 ? '1fr' : '1fr 1fr', gap: 8 }}>
          {links.map(([k, ic, label, pad]) => (
            <a key={k} href={pad} data-snel={k}
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 52, padding: '0 12px', border: '1px solid #2c343c', background: '#0d1013', color: '#e6e9ec', textDecoration: 'none', font: "700 15px Barlow, sans-serif" }}>
              <Icoon n={ic} s={22} st={{ color: '#c3cad1' }} />{label}
            </a>
          ))}
        </div>
      )}
      {plek.meldpagina && (
        <a href={plek.meldpagina} target="_blank" rel="noreferrer" data-snel="meldpagina"
          style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#8a949e', textDecoration: 'none' }}>
          <Icoon n="qr_code_2" s={18} />Publieke meldpagina (om aan een gast te laten zien)
        </a>
      )}
    </div>
  );
}

async function locatieStand(): Promise<Toestemming> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (!p) return 'onbekend';
    return p.state === 'granted' ? 'aan' : p.state === 'denied' ? 'geweigerd' : 'uit';
  } catch { return 'onbekend'; }
}
function meldingenStand(): Toestemming {
  if (typeof Notification === 'undefined') return 'onbekend';
  return Notification.permission === 'granted' ? 'aan' : Notification.permission === 'denied' ? 'geweigerd' : 'uit';
}

/** Meldt bij het openen en bij terugkomen in de app of meldingen en locatie aan staan. Alleen bij verandering. */
export function useToestelStand(actief: boolean) {
  useEffect(() => {
    if (!actief) return;
    let vorig = '';
    const stuur = async () => {
      const s = { locatie: await locatieStand(), meldingen: meldingenStand() };
      const k = JSON.stringify(s);
      if (k === vorig) return;
      try { await mobiel.toestel(s); vorig = k; } catch { /* volgende keer opnieuw */ }
    };
    void stuur();
    const zicht = () => { if (document.visibilityState === 'visible') void stuur(); };
    document.addEventListener('visibilitychange', zicht);
    const t = setInterval(stuur, 60_000);
    return () => { document.removeEventListener('visibilitychange', zicht); clearInterval(t); };
  }, [actief]);
}
