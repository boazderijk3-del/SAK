import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Lettertypen en iconen uit de eigen bundel, niet van Google: een melder laat
// zo geen spoor achter bij een derde partij ("alleen strikt noodzakelijk", 09-…).
import '@fontsource/ubuntu/400.css';
import '@fontsource/ubuntu/500.css';
import '@fontsource/ubuntu/700.css';
import './iconen/iconen.css';
import 'leaflet/dist/leaflet.css';
import './basis.css';
import { Pagina } from './Pagina';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Pagina />
  </StrictMode>,
);
