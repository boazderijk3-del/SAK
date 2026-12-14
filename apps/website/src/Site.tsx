import { useEffect, useState, type ReactNode } from 'react';
import { MELDEN } from './instellingen';
import { Home } from './paginas/Home';
import { Kaart } from './paginas/Kaart';
import { Werkwijzen } from './paginas/Werkwijzen';
import { VeiligUit } from './paginas/VeiligUit';
import { Producten } from './paginas/Producten';
import { Contact } from './paginas/Contact';
import { Privacy } from './paginas/Privacy';
import sakSchild from './beeld/sak-schild-licht.svg';

export const MENU: [string, string][] = [
  ['/kaart', 'Meldkaart'],
  ['/werkwijzen', 'Werkwijzen'],
  ['/veilig-uit', 'Veilig uit'],
  ['/producten', 'Wat we bouwen'],
  ['/contact', 'Contact'],
];

const PAGINAS: Record<string, () => ReactNode> = {
  '/': () => <Home />,
  '/kaart': () => <Kaart />,
  '/werkwijzen': () => <Werkwijzen />,
  '/veilig-uit': () => <VeiligUit />,
  '/producten': () => <Producten />,
  '/contact': () => <Contact />,
  '/privacy': () => <Privacy />,
};

/** Interne link: wisselt van pagina zonder de site opnieuw te laden. */
export function Link({ naar, className, children }: { naar: string; className?: string; children: ReactNode }) {
  return (
    <a href={naar} className={className} onClick={e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      history.pushState(null, '', naar);
      window.dispatchEvent(new PopStateEvent('popstate'));
      window.scrollTo(0, 0);
    }}>{children}</a>
  );
}

export function MeldKnop({ groot }: { groot?: boolean }) {
  return <a className={groot ? 'knop knop-melden groot' : 'knop knop-melden'} href={MELDEN}>Nu melden</a>;
}

export function Site() {
  const [pad, zetPad] = useState(location.pathname.replace(/\/+$/, '') || '/');
  const [menuOpen, zetMenuOpen] = useState(false);
  useEffect(() => {
    const bij = () => { zetPad(location.pathname.replace(/\/+$/, '') || '/'); zetMenuOpen(false); };
    window.addEventListener('popstate', bij);
    return () => window.removeEventListener('popstate', bij);
  }, []);
  const pagina = PAGINAS[pad];

  return (
    <>
      <header className="kop">
        <div className="breed kop-binnen">
          {/* De naam moet overeenkomen met de WhatsApp-weergavenaam "SAK Security Assistance Kit" (Meta-verificatie). */}
          <Link naar="/" className="merk">
            <img src={sakSchild} alt="" width={24} height={28} className="merk-logo" />
            <span>SAK <span className="merk-vol">Security Assistance Kit</span></span>
          </Link>
          <button className="menuknop" aria-expanded={menuOpen} onClick={() => zetMenuOpen(o => !o)}>Menu</button>
          <nav className={menuOpen ? 'menu open' : 'menu'} aria-label="Hoofdmenu">
            {MENU.map(([p, t]) => (
              <Link key={p} naar={p} className={p === pad ? 'actief' : undefined}>{t}</Link>
            ))}
            <MeldKnop />
          </nav>
        </div>
      </header>
      <main>
        {pagina ? pagina() : (
          <section className="smal blok">
            <h1>Deze pagina bestaat niet</h1>
            <p><Link naar="/">Terug naar de voorpagina</Link></p>
          </section>
        )}
      </main>
      <footer className="voet">
        <div className="breed voet-binnen">
          <div>
            <strong>Direct gevaar? Bel 112.</strong> Geen spoed: 0900-8844 (politie).
            <br />Wij zijn geen hulpdienst.
          </div>
          <div className="voet-links">
            <Link naar="/contact">Contact</Link>
            <Link naar="/privacy">Privacy</Link>
          </div>
          <div className="voet-klein">SAK, Security Assistance Kit. Veilig Uit, Veilig Thuis is een initiatief van het team achter SAK (stichting in oprichting).</div>
        </div>
      </footer>
    </>
  );
}
