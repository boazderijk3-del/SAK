// Het menu in de kop van de meldkamer: vier groepen in plaats van vijftien regels links
// (herindeling stap 3, Boaz 25-12-2026). Plus het uitklapvak dat ook Schermen gebruikt.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icoon } from './icoon';

export type MenuItem = {
  naam: string; icoon: string; uitleg?: string; data?: string; hier?: boolean;
  /** null: hoort bij één evenement en er is er geen gekozen. */
  naar?: string | null; href?: string; doe?: (() => void) | null;
};
export type MenuGroep = { naam: string; hier?: boolean; items: MenuItem[] };

export const kopKnop: CSSProperties = { display: 'flex', alignItems: 'center', gap: 5, minHeight: 34, border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '0 10px', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap', fontFamily: 'inherit' };

/** Dicht bij een klik erbuiten, bij Escape, en als `sluit` wordt aangeroepen. */
export function Uitklap({ knop, stijl, label, breed = 240, rechts, children, ...data }: {
  knop: (open: boolean) => ReactNode; stijl: (open: boolean) => CSSProperties; label: string; breed?: number; rechts?: boolean;
  children: (sluit: () => void) => ReactNode; [data: `data-${string}`]: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const vak = useRef<HTMLDivElement>(null);
  const kn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const buiten = (e: PointerEvent) => { if (!vak.current?.contains(e.target as Node)) setOpen(false); };
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); kn.current?.focus(); } };
    document.addEventListener('pointerdown', buiten);
    document.addEventListener('keydown', toets);
    return () => { document.removeEventListener('pointerdown', buiten); document.removeEventListener('keydown', toets); };
  }, [open]);
  return (
    <div ref={vak} style={{ position: 'relative' }}>
      <button ref={kn} aria-expanded={open} onClick={() => setOpen(!open)} style={stijl(open)} {...data}>{knop(open)}</button>
      {open && (
        <div role="region" aria-label={label} className="sak-kaart sak-menu"
          style={{ position: 'absolute', top: 'calc(100% + 6px)', [rechts ? 'right' : 'left']: 0, width: breed, maxWidth: '92vw', maxHeight: '80vh', overflowY: 'auto', zIndex: 30, background: '#181d22', border: '1px solid #2c343c', padding: 6, display: 'flex', flexDirection: 'column', gap: 2, boxShadow: '0 16px 40px rgba(0,0,0,.5)' }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const regel: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, padding: '4px 10px', border: 0, background: 'transparent', color: '#e6e9ec', textDecoration: 'none', fontSize: 14, textAlign: 'left', cursor: 'pointer', width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' };

export function KopMenu({ groepen }: { groepen: MenuGroep[] }) {
  return (
    <nav aria-label="Meldkamer" style={{ display: 'flex', gap: 2 }}>
      {groepen.map(g => (
        <Uitklap key={g.naam} label={g.naam} data-menu={g.naam}
          stijl={open => ({ ...kopKnop, gap: 2, border: 0, fontSize: 14, background: open || g.hier ? '#232a31' : 'transparent', color: open || g.hier ? '#e6e9ec' : '#c3cad1', fontWeight: g.hier ? 700 : 400 })}
          knop={open => <>{g.naam}<Icoon n={open ? 'expand_less' : 'expand_more'} s={17} /></>}>
          {sluit => g.items.map(i => {
            const data = i.data ? { ['data-link-' + i.data]: '' } : {};
            const binnen = <><Icoon n={i.icoon} s={19} /><span style={{ flex: 1 }}>{i.naam}</span></>;
            if (i.hier) return <button key={i.naam} aria-current="page" onClick={sluit} style={{ ...regel, color: '#f2b33d' }}>{binnen}</button>;
            if (i.href) return <a key={i.naam} href={i.href} target="_blank" rel="noreferrer" onClick={sluit} style={regel}>{binnen}<Icoon n="open_in_new" s={14} st={{ color: '#8a949e' }} /></a>;
            if (i.naar) return <Link key={i.naam} to={i.naar} title={i.uitleg} onClick={sluit} style={regel} {...data}>{binnen}</Link>;
            if (i.doe) return <button key={i.naam} onClick={() => { sluit(); i.doe!(); }} style={regel}>{binnen}</button>;
            return <button key={i.naam} disabled title="Kies eerst één evenement bovenaan" style={{ ...regel, color: '#5b646d', cursor: 'default' }}>{binnen}</button>;
          })}
        </Uitklap>
      ))}
    </nav>
  );
}
