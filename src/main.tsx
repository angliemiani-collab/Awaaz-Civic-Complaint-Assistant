import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { UiLanguageProvider } from './lib/i18n.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <UiLanguageProvider>
    <App />
  </UiLanguageProvider>,
);
