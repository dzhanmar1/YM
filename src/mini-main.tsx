import React from 'react';
import ReactDOM from 'react-dom/client';
import { MiniPlayerWindow } from './components/MiniPlayerWindow';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/mini.css';

ReactDOM.createRoot(document.getElementById('mini-root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <MiniPlayerWindow />
    </ErrorBoundary>
  </React.StrictMode>
);
