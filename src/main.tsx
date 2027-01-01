import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { engineRegistry } from './engines/engineRegistry';

// Expose engineRegistry solely for --self-test-isolation / --self-test-transcribe verification
(window as unknown as { __voxvaultEngineRegistry?: typeof engineRegistry }).__voxvaultEngineRegistry = engineRegistry;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
