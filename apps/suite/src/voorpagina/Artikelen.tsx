// Praktijk & Artikelen: kaarten op de voorpagina, en per artikel een eigen
// pagina op /artikelen/<slug> (te delen via LinkedIn of WhatsApp).
import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ARTIKELEN } from './artikelen';
import { I } from './gedeeld';
import { Schil } from './Schil';

export function ArtikelKaarten() {
  return (
    <div className="vp-breed vp-blok">
      <p className="vp-eyebrow">Praktijk &amp; Artikelen</p>
      <h2>Uit de praktijk van de meldkamer</h2>
      <ul className="vp-artikelen">
        {ARTIKELEN.map(a => (
          <li key={a.slug}>
            <Link to={'/artikelen/' + a.slug} className="vp-artikel-kaart">
              <span className="vp-artikel-rubriek">{a.rubriek}</span>
              <strong>{a.titel}</strong>
              <span className="vp-artikel-intro">{a.intro}</span>
              <span className="vp-artikel-lees" aria-hidden="true">Lees verder <I n="arrow_forward" s={18} /></span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ArtikelPagina() {
  const { slug } = useParams();
  const a = ARTIKELEN.find(x => x.slug === slug);
  useEffect(() => {
    if (!a) return;
    document.title = a.titel + ' · SAK Security Assistance Kit';
    window.scrollTo(0, 0);
    const meta = document.querySelector('meta[name="description"]');
    const oud = meta?.getAttribute('content') ?? null;
    meta?.setAttribute('content', a.intro);
    return () => { if (oud !== null) meta?.setAttribute('content', oud); };
  }, [a]);
  if (!a) return <Navigate to="/#artikelen" replace />;
  const anderen = ARTIKELEN.filter(x => x.slug !== a.slug).slice(0, 3);

  return (
    <Schil opVoorpagina={false}>
      <article className="vp-breed vp-artikel">
        <Link to="/" className="vp-terug"><I n="arrow_back" s={18} /> Terug naar de voorpagina</Link>
        <p className="vp-eyebrow">{a.rubriek}</p>
        <h1>{a.titel}</h1>
        <p className="vp-lead">{a.intro}</p>
        {a.alineas.map((p, i) => <p key={i}>{p}</p>)}
        <div className="vp-artikel-cta">
          <strong>Zien hoe dit in SAK werkt?</strong>
          <a className="vp-knop vp-knop-oranje" href="/#contact">Plan een live demo</a>
        </div>
      </article>
      <section className="vp-zacht">
        <div className="vp-breed vp-blok">
          <h2>Meer uit de praktijk</h2>
          <ul className="vp-artikelen">
            {anderen.map(x => (
              <li key={x.slug}>
                <Link to={'/artikelen/' + x.slug} className="vp-artikel-kaart">
                  <span className="vp-artikel-rubriek">{x.rubriek}</span>
                  <strong>{x.titel}</strong>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </Schil>
  );
}
