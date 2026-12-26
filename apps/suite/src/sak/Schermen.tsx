// Schermen: de meldkamer heeft vier tot zes monitoren (Boaz 24-12-2026). Elk scherm krijgt
// een vaste rol; deze computer onthoudt per evenement wat waar staat. Dit venster is scherm 1.
import { useEffect, useState } from 'react';
import { Icoon } from './icoon';
import { kopKnop, Uitklap } from './MeldkamerMenu';

type Rol = 'muur' | 'porto' | 'dashboard' | 'afhandelen' | 'onveilig' | 'werkplek' | 'leeg';
const ROLLEN: Record<Rol, [string, (p: string) => string]> = {
  muur: ['Beeldmuur', p => `/sak/beeld?project=${p}&muur=1`],
  porto: ['Portolog', p => `/sak/portoverkeer?project=${p}`],
  dashboard: ['Dashboard', p => `/sak/dashboard?project=${p}`],
  afhandelen: ['Afhandelen (incidenten)', p => `/sak/incidenten?project=${p}`],
  onveilig: ['Onveilige situaties', p => `/sak/onveilig?project=${p}`],
  werkplek: ['Tweede werkplek', p => `/sak/meldkamer?project=${p}`],
  leeg: ['Niet gebruiken', () => ''],
};
const STANDAARD: Rol[] = ['muur', 'porto', 'dashboard', 'muur', 'afhandelen'];   // scherm 2 t/m 6

/** De naam van zo'n venster: `sak-scherm-<nr>-<project>`. Daaraan herkent de noodbalk het. */
export const SCHERMNAAM = /^sak-scherm-(\d)-([0-9a-f-]{36})$/;
const KANAAL = 'sak-meldkamer';

/** Wijs een melding aan op de werkplek (zelfde computer, ander scherm). */
export function toonOpWerkplek(project: string, melding: string) {
  const k = new BroadcastChannel(KANAAL);
  k.postMessage({ soort: 'toon', project, melding });
  k.close();
}
export function luisterToon(toon: (project: string, melding: string) => void): () => void {
  const k = new BroadcastChannel(KANAAL);
  k.onmessage = e => { if (e.data?.soort === 'toon') toon(e.data.project, e.data.melding); };
  return () => k.close();
}

// Chrome en Edge weten waar de monitoren staan, na toestemming. Andere browsers niet: dan sleep je de vensters.
type Monitor = { availLeft: number; availTop: number; availWidth: number; availHeight: number };
type MetMonitoren = Window & { getScreenDetails?: () => Promise<{ screens: Monitor[]; currentScreen: Monitor }> };
async function toestemming(): Promise<'kan-niet' | PermissionState> {
  if (!('getScreenDetails' in window)) return 'kan-niet';
  try { return (await navigator.permissions.query({ name: 'window-management' as PermissionName })).state; } catch { return 'kan-niet'; }
}
async function monitoren(): Promise<Monitor[]> {
  const s = await (window as MetMonitoren).getScreenDetails!();
  // Scherm 1 is waar dit venster staat; de rest van links naar rechts.
  return [s.currentScreen, ...s.screens.filter(x => x !== s.currentScreen).sort((a, b) => a.availLeft - b.availLeft || a.availTop - b.availTop)];
}

function lees(project: string): Rol[] {
  try {
    const x = JSON.parse(localStorage.getItem('sak-mk-schermen:' + project) ?? '') as Rol[];
    return STANDAARD.map((r, i) => x[i] in ROLLEN ? x[i] : r);
  } catch { return STANDAARD; }
}

export function Schermen({ project }: { project: string | null }) {
  return (
    <Uitklap label="Schermen" breed={360} rechts data-schermen="" stijl={open => ({ ...kopKnop, borderColor: open ? '#f2b33d' : '#2c343c' })}
      knop={() => <><Icoon n="desktop_windows" />Schermen</>}>
      {() => project ? <Keuze key={project} project={project} />
        : <div style={{ padding: 10, fontSize: 13, color: '#8a949e' }}>Kies eerst één evenement bovenaan: de schermen horen bij één evenement.</div>}
    </Uitklap>
  );
}

function Keuze({ project }: { project: string }) {
  const [rol, setRol] = useState<Rol[]>(() => lees(project));
  const [mag, setMag] = useState<'kan-niet' | PermissionState>('kan-niet');
  const [uitslag, setUitslag] = useState<{ fout: boolean; tekst: string } | null>(null);
  useEffect(() => { void toestemming().then(setMag); }, []);
  const kies = (i: number, r: Rol) => {
    const n = rol.map((x, j) => j === i ? r : x);
    setRol(n); localStorage.setItem('sak-mk-schermen:' + project, JSON.stringify(n));
  };
  async function open(welke: number[]) {
    const m = mag === 'granted' ? await monitoren().catch(() => []) : [];
    let dicht = 0, open_ = 0;
    for (const i of welke) {
      const plek = m[i + 1];
      const maat = plek ? `left=${plek.availLeft},top=${plek.availTop},width=${plek.availWidth},height=${plek.availHeight}` : 'width=1280,height=800';
      if (window.open(ROLLEN[rol[i]][1](project), `sak-scherm-${i + 2}-${project}`, 'popup,' + maat)) open_++; else dicht++;
    }
    const zonder = mag === 'granted' ? welke.filter(i => !m[i + 1]).length : 0;
    setUitslag(dicht ? { fout: true, tekst: `De browser hield ${dicht} van de ${welke.length} vensters tegen. Sta pop-ups toe voor deze site (icoon rechts in de adresbalk) en klik nog een keer.` }
      : { fout: false, tekst: `${open_} ${open_ === 1 ? 'venster' : 'vensters'} geopend.${zonder ? ` Voor ${zonder} is geen monitor gevonden: sleep ze zelf op hun plek.` : ''}` });
  }
  const gebruikt = rol.map((r, i) => r === 'leeg' ? -1 : i).filter(i => i >= 0);
  const knop = { ...kopKnop, minHeight: 32 };
  return (
    <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
      <div style={{ color: '#8a949e', lineHeight: 1.45 }}>Elk scherm een vaste rol. Hulpknoppen staan op elk scherm bovenaan. Deze computer onthoudt de keuze.</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}><b style={{ width: 62 }}>Scherm 1</b><span>Werkplek (dit venster)</span></div>
      {rol.map((r, i) => (
        <div key={i} data-scherm={i + 2} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <b style={{ width: 62, flex: 'none' }}>Scherm {i + 2}</b>
          <select aria-label={`Scherm ${i + 2}`} value={r} onChange={e => kies(i, e.target.value as Rol)}
            style={{ flex: 1, minWidth: 0, minHeight: 32, background: '#0a0c0e', border: '1px solid #2c343c', color: r === 'leeg' ? '#8a949e' : '#e6e9ec', padding: '0 8px', fontSize: 13 }}>
            {(Object.keys(ROLLEN) as Rol[]).map(k => <option key={k} value={k}>{ROLLEN[k][0]}</option>)}
          </select>
          <button disabled={r === 'leeg'} aria-label={`Open scherm ${i + 2}`} onClick={() => void open([i])} style={{ ...knop, color: r === 'leeg' ? '#5b646d' : '#c3cad1' }}>Open</button>
        </div>
      ))}
      <button disabled={!gebruikt.length} onClick={() => void open(gebruikt)}
        style={{ ...knop, justifyContent: 'center', border: 0, background: gebruikt.length ? '#f2b33d' : '#5b646d', color: '#0a0c0e', fontWeight: 700 }}>
        Alle schermen openen ({gebruikt.length})
      </button>
      {mag === 'prompt' && (
        <button onClick={() => void monitoren().then(() => setMag('granted')).catch(() => void toestemming().then(setMag))} style={{ ...knop, justifyContent: 'center' }}>
          Zet elk venster vanzelf op zijn monitor
        </button>
      )}
      {(mag === 'kan-niet' || mag === 'denied') && <div style={{ color: '#8a949e', lineHeight: 1.45 }}>Deze browser zet vensters niet vanzelf op een monitor. Sleep elk venster één keer op zijn plek.</div>}
      {uitslag && <div role={uitslag.fout ? 'alert' : 'status'} style={{ color: uitslag.fout ? '#ff5f57' : '#c3cad1', lineHeight: 1.45 }}>{uitslag.tekst}</div>}
    </div>
  );
}
