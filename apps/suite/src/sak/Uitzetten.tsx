// "Uitgezet naar" in het detail van een melding: specs/SAK Meldkamer.md (blok
// Uitgezet naar) en 08-personeel-en-communicatie.md (wachten op ontvangst).
// Statuskleuren volgens Boaz (08-12-2026): Onderweg grijs, blauw blijft medisch.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { api, mmss, tijd, tijdSec, wanneer, type MeldingDetail, type OpdrachtStatus, type Personeelslid } from './api';
import { uuid7 } from './uuid7';
import { WERKPLEKKEN, WERKPLEKNAAM } from './werkplekken';

export const TSC: Record<OpdrachtStatus, string> = {
  Uitgezet: '#f2d64b', Ontvangen: '#f2b33d', Onderweg: '#8a949e', 'Ter plaatse': '#c792ea', Afgerond: '#4fd18b',
  Ingetrokken: '#5b646d',
};
export type Snel = { label: string; ids: string[]; namen: string };
/** Snel uitzetten (audit punt 9: minder klikken): één klik naar wie het meest voor
 *  de hand ligt. Een voorstel op grond van post, groep, rol en wie vrij is, geen
 *  oordeel; de gewone keuze blijft er. Vrije mensen erbij (stroomlijnen 10-12-2026),
 *  zodat er bijna altijd een snelkeuze is. */
export function snelKeuzes(r: MeldingDetail, team: Personeelslid[] | null): Snel[] {
  if (!team?.length) return [];
  const uit: Snel[] = [];
  const bezet = new Set(r.opdrachten.filter(o => o.status !== 'Afgerond' && o.status !== 'Ingetrokken').flatMap(o => o.toegewezen.map(t => t.id)));
  const voeg = (label: string, ps: Personeelslid[]) => {
    // Wie al een lopende opdracht voor deze melding heeft, staat er niet nog een keer in.
    const ids = ps.map(p => p.id).filter(id => id !== r.doorId && !bezet.has(id));
    if (ids.length && !uit.some(u => u.ids.join() === ids.join()))
      uit.push({ label, ids, namen: ps.filter(p => ids.includes(p.id)).map(p => p.naam).join(', ') });
  };
  if (r.locatie) voeg(`Op ${r.locatie}`, team.filter(p => p.post && p.post === r.locatie));
  const melder = team.find(p => p.id === r.doorId);
  if (r.soort.startsWith('hulp-')) {
    const tl = team.filter(p => (p.rol === 'Teamleider' && (!melder?.groepId || p.groepId === melder.groepId)) || p.rol === 'Hoofd beveiliging');
    voeg(melder?.groep ? `Teamleider ${melder.groep}` : 'Teamleider', tl);
  }
  if (r.type === 'Onwel' || r.soort === 'hulp-ehbo' || r.categorie === 'ehbo') voeg('EHBO', team.filter(p => p.rol === 'EHBO'));
  const al = new Set(uit.flatMap(u => u.ids));
  // Vrij: alleen beveiliging. Schoonmaak of stroom krijg je via hun eigen groepknop, niet als gok.
  for (const p of team.filter(p => p.status === 'Vrij' && p.werkplek === 'beveiliging' && p.rol !== 'Teamleider' && p.rol !== 'Hoofd beveiliging' && !al.has(p.id))) {
    if (uit.length >= 4) break;
    voeg('Vrij', [p]);
  }
  return uit.slice(0, 4);
}

export const VOLGORDE: OpdrachtStatus[] = ['Uitgezet', 'Ontvangen', 'Onderweg', 'Ter plaatse', 'Afgerond'];
// Blauw blijft medisch (Boaz, 08-12-2026): alleen EHBO is blauw.
const ROLKLEUR: Record<string, string> = { Teamleider: '#f2b33d', 'Hoofd beveiliging': '#f2b33d', EHBO: '#5cc8ff' };

const chip = (on: boolean, col = '#f2b33d'): CSSProperties => ({
  border: `1px solid ${on ? col : '#2c343c'}`, background: on ? col : 'transparent', color: on ? '#0a0c0e' : '#c3cad1',
  padding: '3px 8px', cursor: 'pointer', fontSize: 12,
});
const ms = (n: string, s: number) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;

type Props = {
  r: MeldingDetail; open: boolean; bezig: boolean;
  /** Het personeel komt van het detail: de actiebalk bovenaan gebruikt dezelfde lijst. */
  team: Personeelslid[] | null; teamFout: string | null;
  doe: (f: () => Promise<MeldingDetail>) => Promise<void>;
  sectiekop: CSSProperties; sectietitel: CSSProperties;
};

export function UitgezetNaar({ r, open, bezig, doe, sectiekop, sectietitel, team, teamFout }: Props) {
  // Klok van de server: het toestel van de operator kan een paar seconden afwijken.
  const verschil = useMemo(() => new Date(r.serverTijd).getTime() - Date.now(), [r.serverTijd]);
  const wacht = r.opdrachten.some(o => o.status === 'Uitgezet');
  const [nu, setNu] = useState(Date.now());
  useEffect(() => {
    if (!wacht) return;
    const t = setInterval(() => setNu(Date.now()), 1000);
    return () => clearInterval(t);
  }, [wacht]);

  const [herverdeel, setHerverdeel] = useState<{ id: string; aan: string[] } | null>(null);
  const [titel, setTitel] = useState('');
  const [aan, setAan] = useState<string[]>([]);
  // Snelkeuze: eerst de groepen uit Beheer, dan per rol.
  const groepen = useMemo(() => {
    const per = (sleutel: (p: Personeelslid) => string | null) => {
      const g = new Map<string, string[]>();
      for (const p of team ?? []) { const k = sleutel(p); if (k) g.set(k, [...(g.get(k) ?? []), p.id]); }
      return [...g.entries()];
    };
    // Extern bestaat uit drie rollen (politie, handhaving, straatcoach): ook samen te kiezen.
    const extern = per(p => p.werkplek === 'extern' ? WERKPLEKNAAM.extern : null).filter(([, v]) => new Set(v.map(id => team?.find(p => p.id === id)?.rol)).size > 1);
    return [...per(p => p.groep).map(([k, v]) => [k, v, 'groep'] as const), ...per(p => p.rol).map(([k, v]) => [k, v, 'rol'] as const),
      ...extern.map(([k, v]) => [k, v, 'werkplek'] as const)];
  }, [team]);
  // Per werkplek een eigen rij, zodat schoonmaak en site crew niet tussen de beveiligers verdwijnen.
  // Beveiliging en zorg samen bovenaan: zij werken als één ploeg.
  const rijen = useMemo(() => {
    const ploeg = (team ?? []).filter(p => !p.werkplek || p.werkplek === 'beveiliging' || p.werkplek === 'zorg');
    const overig = WERKPLEKKEN.filter(w => w !== 'beveiliging' && w !== 'zorg')
      .map(w => [WERKPLEKNAAM[w], (team ?? []).filter(p => p.werkplek === w)] as const).filter(([, ps]) => ps.length);
    return overig.length ? [['Beveiliging', ploeg] as const, ...overig].filter(([, ps]) => ps.length) : [[null, ploeg] as const];
  }, [team]);

  async function zetUit(wie = aan) {
    if (!wie.length) return;
    const t = titel.trim() || `${r.type} · ${r.locatie || 'locatie onbekend'}`;
    await doe(() => api.uitzetten(r.id, { id: uuid7(), titel: t, toegewezen: wie }));
    setTitel(''); setAan([]);
  }


  return (
    <div>
      <div style={sectiekop}>
        <span style={sectietitel}>Uitgezet naar</span>
        <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{r.opdrachten.length}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {r.opdrachten.length === 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>
          {(r.whatsappTaken ?? []).length ? `Geen opdracht in de app; ${(r.whatsappTaken ?? []).length} taak/taken via WhatsApp (zie Taken via WhatsApp).` : 'Nog niemand naar deze melding gestuurd.'}
        </div>}
        {r.opdrachten.map(o => {
          const verstreken = nu + verschil - new Date(o.uitgezetOp).getTime();
          const teLaat = o.doorgezetOp !== null || verstreken > o.termijnS * 1000;
          const ack = !teLaat
            ? `Wacht op ontvangst · nog ${mmss(o.termijnS * 1000 - verstreken)}`
            : `Niet bevestigd na ${mmss(verstreken)}` + (o.doorgezetNaar
              ? ` · doorgezet naar teamleider ${o.doorgezetNaar.naam}`
              : o.doorgezetOp ? ' · geen teamleider in dit project' : '');
          const tijden = VOLGORDE.filter(v => o.tijden[v]).map(v => `${v} ${tijdSec(o.tijden[v]!)}`).join(' · ');
          return (
            <div key={o.id} data-opdracht={o.id}
              style={{ border: '1px solid #232a31', borderLeft: `3px solid ${TSC[o.status]}`, background: '#0d1013', padding: '9px 10px', display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{o.titel}</span>
                <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{wanneer(o.uitgezetOp)}</span>
              </div>
              <div style={{ fontSize: 12, color: '#8a949e' }}>→ {o.toegewezen.map(t => t.naam).join(', ')}</div>
              {tijden && <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#6b757f' }}>{tijden}</div>}
              {o.ontvangen && (
                <div style={{ fontSize: 12, color: '#8a949e' }}>Ontvangen door {o.ontvangen.naam} via {o.ontvangen.via}</div>
              )}
              {o.status === 'Uitgezet' && (
                <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', border: `1px solid ${teLaat ? '#ff5f57' : '#2c343c'}`, font: "600 12px 'JetBrains Mono',monospace", color: teLaat ? '#ff5f57' : '#f2d64b' }}>
                  {ms('hourglass_top', 16)}{ack}
                </div>
              )}
              {o.verzoek && (
                // Goud: hier moet een mens (de centralist) naar kijken.
                <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 9px', border: '1px solid #f2b33d', background: 'rgba(242,179,61,.08)' }}>
                  <div style={{ fontSize: 13, color: '#f2b33d', fontWeight: 600 }}>
                    {o.verzoek.naam} vraagt terug te zetten naar {o.verzoek.status}
                  </div>
                  {o.verzoek.reden && <div style={{ fontSize: 12, color: '#c3cad1' }}>{o.verzoek.reden}</div>}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button disabled={bezig} onClick={() => doe(() => api.opdrachtStatus(o.id, o.verzoek!.status))}
                      style={{ ...chip(true), fontWeight: 700 }}>Terugzetten naar {o.verzoek.status}</button>
                    <button disabled={bezig} onClick={() => doe(() => api.verzoekAfwijzen(o.id))} style={chip(false)}>Afwijzen</button>
                  </div>
                </div>
              )}
              {o.status === 'Ingetrokken' ? (
                <div style={{ fontSize: 12, color: '#8a949e' }}>Ingetrokken{o.tijden.Ingetrokken ? ' om ' + tijd(o.tijden.Ingetrokken) : ''}</div>
              ) : (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                    {VOLGORDE.map(v => {
                      const i = VOLGORDE.indexOf(v), huidig = VOLGORDE.indexOf(o.status);
                      // De centralist mag ook terug (hij is de waarheid); het logboek
                      // houdt bij wat er was, dus het bewijs blijft staan.
                      return (
                        <button key={v} disabled={bezig || i === huidig} aria-pressed={o.status === v}
                          title={i < huidig ? `Terugzetten naar ${v}` : undefined}
                          onClick={() => doe(() => api.opdrachtStatus(o.id, v))}
                          style={{ ...chip(o.status === v, TSC[v]), cursor: i === huidig ? 'default' : 'pointer', opacity: i < huidig ? 0.5 : 1 }}>{v}</button>
                      );
                    })}
                  </div>
                  {o.status !== 'Afgerond' && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button disabled={bezig} aria-pressed={herverdeel?.id === o.id}
                        onClick={() => setHerverdeel(herverdeel?.id === o.id ? null : { id: o.id, aan: o.toegewezen.map(t => t.id) })}
                        style={chip(herverdeel?.id === o.id, '#e6e9ec')}>Herverdelen</button>
                      <button disabled={bezig} onClick={() => doe(() => api.opdrachtIntrekken(o.id))} style={chip(false)}>Intrekken</button>
                    </div>
                  )}
                  {herverdeel?.id === o.id && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {(team ?? []).map(p => {
                          const on = herverdeel.aan.includes(p.id);
                          return (
                            <button key={p.id} aria-pressed={on} style={chip(on, ROLKLEUR[p.rol] ?? '#e6e9ec')}
                              onClick={() => setHerverdeel({ ...herverdeel, aan: on ? herverdeel.aan.filter(x => x !== p.id) : [...herverdeel.aan, p.id] })}>
                              {p.naam}
                            </button>
                          );
                        })}
                      </div>
                      <button disabled={bezig || !herverdeel.aan.length}
                        onClick={async () => { await doe(() => api.herverdelen(o.id, herverdeel.aan)); setHerverdeel(null); }}
                        style={{ alignSelf: 'flex-start', ...chip(true), fontWeight: 700 }}>Opnieuw uitzetten naar {herverdeel.aan.length}</button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}

        {open && (
          <div data-uitzetten className="sak-kaart" style={{ border: '1px dashed #f2b33d', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            <input aria-label="Opdracht" value={titel} onChange={e => setTitel(e.target.value)} maxLength={200}
              placeholder="Opdracht (optioneel), bijv. Interventieteam naar bar beneden"
              style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '7px 8px', fontSize: 14, minWidth: 0 }} />
            {teamFout && <div role="alert" style={{ fontSize: 12, color: '#ff5f57' }}>Personeel niet geladen: {teamFout}</div>}
            {team !== null && team.length === 0 && (
              <div style={{ fontSize: 12, color: '#8a949e' }}>
                Er staat nog geen personeel met een rol in dit project. Geef mensen een rol in <a href="/sak/beheer" style={{ color: '#f2b33d' }}>Beheer</a>.
              </div>
            )}
            {groepen.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                <span style={{ fontSize: 12, color: '#8a949e', alignSelf: 'center', marginRight: 4 }}>Groep:</span>
                {groepen.map(([rol, ids, soort]) => {
                  const alle = ids.every(x => aan.includes(x));
                  return (
                    <button key={soort + rol} aria-pressed={alle} style={{ ...chip(alle, ROLKLEUR[rol] ?? '#e6e9ec'), ...(soort === 'groep' ? { fontWeight: 700 } : {}) }}
                      onClick={() => setAan(alle ? aan.filter(x => !ids.includes(x)) : [...new Set([...aan, ...ids])])}>
                      {rol} ({ids.length})
                    </button>
                  );
                })}
              </div>
            )}
            {team && team.length > 0 && rijen.map(([kop, ps]) => (
              <div key={kop ?? 'alle'} data-werkplek={kop ?? undefined} style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {kop && <span style={{ fontSize: 12, color: '#8a949e', alignSelf: 'center', marginRight: 4, minWidth: 78 }}>{kop}:</span>}
                {ps.map(p => {
                  const on = aan.includes(p.id);
                  return (
                    <button key={p.id} aria-pressed={on} title={`${p.roepnaam ? p.roepnaam + ' · ' : ''}${p.rol}${p.groep ? ' · ' + p.groep : ''}${p.post ? ' · ' + p.post : ''} · ${p.status}`}
                      onClick={() => setAan(on ? aan.filter(x => x !== p.id) : [...aan, p.id])} style={chip(on, ROLKLEUR[p.rol] ?? '#e6e9ec')}>
                      {p.naam}{p.roepnaam && <span style={{ opacity: .75, fontFamily: "'JetBrains Mono',monospace" }}> · {p.roepnaam}</span>}{p.status !== 'Vrij' && <span style={{ opacity: .75 }}> · {p.status.toLowerCase()}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
            <button disabled={bezig || !aan.length} onClick={() => zetUit()}
              style={{ alignSelf: 'flex-start', border: 0, background: aan.length ? '#f2b33d' : '#5b646d', color: '#0a0c0e', padding: '8px 14px', cursor: aan.length ? 'pointer' : 'default', font: "700 13px Barlow, sans-serif" }}>
              Uitzetten
            </button>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: '#8a949e', lineHeight: 1.45 }}>
              {ms('settings_input_antenna', 16)}
              <span>Geef de opdracht ook door via de portofoon. De app legt hem vast en vraagt om ontvangst. Zonder ontvangst binnen 3 minuten gaat hij naar de teamleider.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
