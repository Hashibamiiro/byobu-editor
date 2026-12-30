import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initI18n, translateText } from './i18n/runtime';
import './store/nativePlayers';
import { PwaNotice } from './components/PwaParts';
import { startPwa } from './pwa/pwa';

// Native dialogs aren't part of the DOM. Never translate the entered value.
const nativeConfirm = window.confirm.bind(window);
const nativeAlert = window.alert.bind(window);
const nativePrompt = window.prompt.bind(window);
window.confirm = message => nativeConfirm(translateText(message ?? ''));
window.alert = message => nativeAlert(typeof message === 'string' ? translateText(message) : message);
window.prompt = (message, value) => nativePrompt(translateText(message ?? ''), value);
import './styles/tokens.css';
import './styles/layout.css';
import './styles/fuf-pane.css';
import './styles/range.css';
import './components/RightPane/soundEditor.css';
import './components/RightPane/soundTimeline.css';
import './components/RightPane/assetBatch.css';
import './styles/lazy.css';

initI18n();
startPwa();
// A selection ending outside a dialog can produce a click on its backdrop.
let pressedDialog: Element | null = null;
window.addEventListener('pointerdown', e=>{
  pressedDialog=e.target instanceof Element ? e.target.closest('[role="dialog"], [aria-modal="true"], dialog') : null;
},true);
window.addEventListener('pointercancel',()=>{pressedDialog=null},true);
window.addEventListener('click',e=>{
  const panel=pressedDialog;
  pressedDialog=null;
  if(e.detail && panel?.isConnected && e.target instanceof Element && e.target.contains(panel) && e.target!==panel){
    e.stopImmediatePropagation();
  }
},true);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <PwaNotice />
  </React.StrictMode>,
);