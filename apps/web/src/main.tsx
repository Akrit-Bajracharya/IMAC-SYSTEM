import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './app.js';
import './index.css';

try {
  const savedTheme = localStorage.getItem('imac-theme');
  if (savedTheme === 'dark' || savedTheme === 'light') {
    document.documentElement.setAttribute('data-theme', savedTheme);
    document.documentElement.classList.toggle('dark', savedTheme === 'dark');
  }
} catch {
  // Ignore storage access errors
}

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
