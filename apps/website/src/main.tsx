import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Lettertype uit de eigen bundel, niet van Google: een bezoeker laat zo geen
// spoor achter bij een derde partij.
import '@fontsource/ubuntu/400.css';
import '@fontsource/ubuntu/500.css';
import '@fontsource/ubuntu/700.css';
import 'leaflet/dist/leaflet.css';
import './site.css';
import { Site } from './Site';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Site />
  </StrictMode>,
);
