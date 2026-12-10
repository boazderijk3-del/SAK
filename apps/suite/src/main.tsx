import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { SessieProvider } from './sessie/sessie';
import { App } from './App';
import { NieuweVersie } from './versie';
import './stijl/basis.css';
import './stijl/sak-modern.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessieProvider>
        <App />
        <NieuweVersie />
      </SessieProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Offline schil (public/sw.js): de app opent ook zonder bereik. Alleen in de
// gebouwde versie; tijdens ontwikkelen zou hij oude code vasthouden.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
