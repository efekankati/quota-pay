import React, { useEffect, useRef, useState } from 'react';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { useThemeStore } from '../store/useThemeStore';

interface WebLandingScreenProps {
  onSignIn: () => void;
  onOpenLegal: (page: LegalPageTarget) => void;
}

interface CardSpec {
  id: string;
  total: number;
  friends: number;
  splitLabel: string;
  meta: string;
  parsed: string;
  stage: string;
  render: () => string;
}

const LOGO_SVG = `<svg viewBox="0 0 20 22" fill="none" aria-hidden="true"><path d="M3 1.5C3 0.67 3.67 0 4.5 0H15.5C16.33 0 17 0.67 17 1.5V19.6L14.5 18L12 19.6L10 18.2L8 19.6L5.5 18L3 19.6V1.5Z" fill="currentColor" opacity="0.95"/><path class="q-logo-cut" d="M4.2 14.8L15.8 5.2" stroke="#FF5A1F" stroke-width="2.2" stroke-linecap="round"/></svg>`;

const CARDS: CardSpec[] = [
  {
    id: 'dinner',
    total: 74.0,
    friends: 4,
    splitLabel: '4 · €18.50 ea',
    meta: '// ocr: 0.4s · 6 items\n// split: 4 friends\n// quotapay.me/s/dinner',
    parsed: `DA MARCO PIZZERIA
Margherita x2          €24.00
Pistacchio             €16.50
Diavola                €13.50
Tiramisu                €8.00
Acqua                   €4.00
Coperto x4              €8.00
─────────────────────────────
EF €21.50 · LU €17.50
MA €18.50 · SO €16.50`,
    stage: 'SCAN',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span class="active">SCAN</span><span>ITEMS</span><span>SPLIT</span></div>
      </div>
      <div class="dinner-viewfinder">
        <span class="vf-corner vf-tl"></span>
        <span class="vf-corner vf-tr"></span>
        <span class="vf-corner vf-bl"></span>
        <span class="vf-corner vf-br"></span>
        <div class="mini-slip">
          <div class="mini-slip-title">DA MARCO · MILANO</div>
          <div class="mini-slip-line"><span>MARGHERITA x2</span><span>24.00</span></div>
          <div class="mini-slip-line"><span>PISTACCHIO</span><span>16.50</span></div>
          <div class="mini-slip-line"><span>DIAVOLA</span><span>13.50</span></div>
          <div class="mini-slip-line"><span>COPERTO x4</span><span>8.00</span></div>
        </div>
      </div>
      <div class="dinner-stats">
        <div class="dinner-stat">
          <span class="dinner-num">0.4s</span>
          <span class="dinner-lbl">OCR parse</span>
        </div>
        <div class="dinner-stat">
          <span class="dinner-num">99%</span>
          <span class="dinner-lbl">line accuracy</span>
        </div>
      </div>
      <div class="dinner-caption">Dinner with friends, split down to the last coperto.</div>
    `,
  },
  {
    id: 'groceries',
    total: 118.4,
    friends: 3,
    splitLabel: '3 · €39.47 ea',
    meta: '// ocr: 0.5s · 11 items\n// split: 3 roommates\n// quotapay.me/s/house',
    parsed: `ESSELUNGA MILANO
Olive Oil              €11.90
Pasta & Rice           €14.50
Chicken & Veg          €27.60
Espresso & Milk        €19.20
Personal Items         €45.20
─────────────────────────────
Marco  €38.40 · Elena €41.20
Luca   €38.80`,
    stage: 'SPLIT',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>SCAN</span><span>ITEMS</span><span class="active">SPLIT</span></div>
      </div>
      <div class="groc-figure"><span class="eur">€</span>118.40</div>
      <div class="groc-sub">SHARED HOUSE · 3 ROOMMATES</div>
      <div class="groc-list">
        <div class="groc-row"><span>Shared Pantry</span><span>€54.00</span></div>
        <div class="groc-row"><span>Marco</span><span>€24.80</span></div>
        <div class="groc-row"><span>Elena</span><span>€39.60</span></div>
      </div>
      <div class="groc-pill">Settle balances</div>
    `,
  },
  {
    id: 'drinks',
    total: 68.0,
    friends: 4,
    splitLabel: '4 · €17.00 ea',
    meta: '// ocr: 0.3s · 6 drinks\n// split: 4 friends\n// quotapay.me/s/navigli',
    parsed: `NAVIGLI COCKTAIL BAR
Negroni x2             €24.00
Gin Tonic x2           €22.00
Spritz x2              €16.00
Olives & Nuts           €6.00
─────────────────────────────
EF €19.00 · LU €18.00
MA €16.00 · SO €15.00`,
    stage: 'ITEMS',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>SCAN</span><span class="active">ITEMS</span><span>SPLIT</span></div>
      </div>
      <div class="drinks-kicker">NAVIGLI COCKTAIL BAR · 4 FRIENDS</div>
      <div class="drinks-title">Claim only the drinks you ordered — never subsidize the extra round</div>
      <div class="drinks-stats">
        <div class="drinks-col"><span class="drinks-num">6</span><span class="drinks-lbl">cocktails</span></div>
        <div class="drinks-col"><span class="drinks-num">4</span><span class="drinks-lbl">people</span></div>
        <div class="drinks-col"><span class="drinks-num">€0</span><span class="drinks-lbl">math errors</span></div>
      </div>
    `,
  },
  {
    id: 'trip',
    total: 103.0,
    friends: 3,
    splitLabel: '3 · €34.33 ea',
    meta: '// ocr: 0.4s · 2 receipts\n// split: 3 travelers\n// quotapay.me/s/rome',
    parsed: `MILANO → ROMA TRIP
Autostrade A1          €38.20
Q8 Unleaded 34L        €64.80
Equal 3-way split
─────────────────────────────
Driver      -€68.66 owed
Passenger A  €34.33
Passenger B  €34.33`,
    stage: 'SPLIT',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>SCAN</span><span>ITEMS</span><span class="active">SPLIT</span></div>
      </div>
      <div class="trip-tiles">
        <div class="trip-tile trip-tile-1">
          <span class="trip-kicker">AUTOSTRADE TOLL</span>
          <span class="trip-big">€38.20</span>
          <span class="trip-route">MILANO → ROMA</span>
        </div>
        <div class="trip-tile trip-tile-2">
          <span class="trip-kicker">FUEL · Q8</span>
          <span class="trip-big">€64.80</span>
          <span class="trip-route">34.1L UNLEADED</span>
        </div>
        <div class="trip-quote">
          <span>Group travel: <em>split fuel and tolls before you even unpack.</em></span>
        </div>
      </div>
      <div class="trip-footer">
        <span>Milan → Rome weekend / 3 travelers</span>
        <span>Equal 3-way split</span>
      </div>
    `,
  },
  {
    id: 'brunch',
    total: 57.0,
    friends: 4,
    splitLabel: '4 · €14.25 ea',
    meta: '// ocr: 0.3s · 7 items\n// split: 4 friends\n// quotapay.me/s/pave',
    parsed: `PAVÉ MILANO
Cappuccino x4          €12.00
Brioche x4             €14.00
Avocado Toast x2       €22.00
Fresh Juice x2          €9.00
─────────────────────────────
4 clean shares · €14.25 ea`,
    stage: 'SCAN',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span class="active">SCAN</span><span>ITEMS</span><span>SPLIT</span></div>
      </div>
      <div class="brunch-title">Zero&#8209;friction<br /><em>bill splits.</em></div>
      <div class="brunch-specs">
        <div class="brunch-row"><span>Venue</span><span>Pavé Milano</span></div>
        <div class="brunch-row"><span>Parsed</span><span>7 items</span></div>
        <div class="brunch-row"><span>Share</span><span>€14.25 ea ↗</span></div>
      </div>
    `,
  },
  {
    id: 'shared',
    total: 138.0,
    friends: 3,
    splitLabel: '3 · €46.00 ea',
    meta: '// ocr: 0.4s · 3 bills\n// split: 3 housemates\n// quotapay.me/s/weekly',
    parsed: `WEEKLY SUMMARY
Esselunga              €62.40
Sushi Delivery         €48.00
Cleaning Kit           €27.60
─────────────────────────────
Net settled in 2 taps`,
    stage: 'ITEMS',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>SCAN</span><span class="active">ITEMS</span><span>SPLIT</span></div>
      </div>
      <div class="shared-title">Recent<br /><em>shared receipts</em></div>
      <div class="shared-grid">
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w2"></div><div class="shared-bar w3"></div></div>
          <span class="shared-kicker">GROCERIES</span>
          <span class="shared-name">Esselunga weekly run · €62.40</span>
        </div>
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w3"></div><div class="shared-bar w2"></div></div>
          <span class="shared-kicker">DELIVERY</span>
          <span class="shared-name">Friday sushi order · €48.00</span>
        </div>
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w2"></div><div class="shared-bar w3"></div></div>
          <span class="shared-kicker">HOUSEHOLD</span>
          <span class="shared-name">Parquet &amp; cleaning supplies · €27.60</span>
        </div>
      </div>
    `,
  },
];

const LANDING_CSS = `
:root {
  --sans: "Inter", system-ui, sans-serif;
  --serif: "Newsreader", Georgia, serif;
  --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
  --bg: #EEF0F2;
  --ink: #0F1115;
  --body: #2A2E35;
  --muted: #8B9098;
  --code: #7A7F88;
  --comment: #B3B8BF;
  --hot: #FF5A1F;
  --hot-soft: #FFE1D3;
  --cw: 46vw;
  --ch: 52vh;
  --gap: 4.75vw;
  --top: 40.2vh;
}
.qp-root {
  background: var(--bg);
  color: var(--ink);
  font-family: var(--sans);
  min-height: 100vh;
  width: 100%;
  overflow-x: hidden;
  -webkit-font-smoothing: antialiased;
  transition: background-color 0.25s ease, color 0.2s ease;
}
.qp-root.qp-dark {
  --bg: #140C08;
  --ink: #FFFFFF;
  --body: #F2E7E1;
  --muted: #B8ABA5;
  --code: #D2C7C1;
  --comment: #8D7E77;
  --hot: #FF6B2C;
  --hot-soft: #3B1D11;
}
.qp-root.qp-dark .qp-pill-web {
  border-color: #4D352B;
  background: rgba(255, 255, 255, 0.08);
  color: #FFFFFF;
}
.qp-root.qp-dark .qp-pill-web:hover {
  background: rgba(255, 255, 255, 0.16);
  border-color: #6B4B3D;
}
.qp-root.qp-dark .qp-badge-split {
  color: #FFB088;
}
.qp-root.qp-dark .qp-section,
.qp-root.qp-dark .qp-footer {
  border-top-color: rgba(255, 255, 255, 0.12);
}
.qp-root.qp-dark .qp-step-card {
  background: #211612;
  border-color: #4D352B;
}
.qp-root.qp-dark .qp-step-card:hover {
  box-shadow: 0 14px 30px rgba(0, 0, 0, 0.35);
}
.qp-root.qp-dark .qp-dark-band {
  background: #211612;
  border: 1px solid #4D352B;
}
.qp-root.qp-dark .qp-faq-item {
  border-top-color: rgba(255, 255, 255, 0.16);
}
.qp-root *, .qp-root *::before, .qp-root *::after {
  box-sizing: border-box;
}
.qp-stage {
  position: relative;
  width: 100%;
  height: 100svh;
  overflow: hidden;
  background: var(--bg);
}
.qp-nav {
  height: 56px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  gap: 56px;
  position: relative;
  z-index: 10;
}
.qp-logo {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  text-decoration: none;
  font-family: var(--sans);
  font-weight: 600;
  font-size: 23px;
  letter-spacing: -0.035em;
  line-height: 1;
  flex-shrink: 0;
  cursor: pointer;
}
.qp-nav-links {
  display: flex;
  align-items: center;
  gap: 38px;
}
.qp-nav-links button, .qp-nav-links a {
  background: none;
  border: 0;
  padding: 0;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 13px;
  color: var(--body);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.2s ease;
}
.qp-nav-links button:hover, .qp-nav-links a:hover {
  color: var(--ink);
}
.qp-nav-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 20px;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 12.5px;
}
.qp-nav-signin {
  background: none;
  border: 0;
  padding: 0;
  font-family: inherit;
  font-weight: 500;
  font-size: 12.5px;
  color: var(--body);
  cursor: pointer;
  white-space: nowrap;
}
.qp-nav-signin:hover { color: var(--ink); }
.qp-pill-web {
  height: 32px;
  padding: 0 17px;
  border-radius: 999px;
  border: 1px solid #C4C9CF;
  background: rgba(255, 255, 255, 0.35);
  color: var(--ink);
  font-family: inherit;
  font-weight: 500;
  font-size: 12.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: background 0.2s ease, border-color 0.2s ease;
}
.qp-pill-web:hover { background: rgba(255, 255, 255, 0.7); border-color: #AEB4BC; }
.qp-pill-apk {
  height: 32px;
  padding: 0 17px;
  border-radius: 999px;
  background: var(--hot);
  color: #FFFFFF;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), filter 0.2s ease;
}
.qp-pill-apk:hover { transform: translateY(-1px); filter: brightness(1.04); }

.qp-hero {
  display: grid;
  grid-template-columns: 1fr 34vw;
  gap: 4vw;
  padding: 30px 8.9vw 0;
  position: relative;
  z-index: 5;
}
.qp-eyebrow {
  font-family: var(--mono);
  font-weight: 500;
  font-size: 11.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--body);
  margin: 0;
}
.qp-headline {
  margin: 14px 0 0;
  font-family: var(--serif);
  font-weight: 400;
  font-size: clamp(30px, 3vw, 58px);
  line-height: 1.05;
  letter-spacing: -0.025em;
  color: var(--ink);
}
.qp-headline em { font-style: italic; }
.qp-hero-right { display: flex; flex-direction: column; align-items: flex-start; }
.qp-hero-copy {
  margin: 0;
  font-family: var(--sans);
  font-weight: 400;
  font-size: clamp(14px, 1.05vw, 19px);
  line-height: 1.55;
  color: var(--body);
  max-width: 34vw;
}
.qp-cta-row {
  margin-top: 20px;
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.qp-cta-btn {
  height: 40px;
  padding: 0 22px;
  border-radius: 999px;
  background: var(--hot);
  color: #FFFFFF;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 13px;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.qp-cta-btn:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 22px rgba(255, 90, 31, 0.28);
}
.qp-version-caption {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--muted);
}

.qp-belt {
  position: absolute;
  left: 0;
  width: 100%;
  top: calc(var(--top) - 70px);
  height: calc(var(--ch) + 140px);
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
  z-index: 2;
}
.qp-belt.dragging { cursor: grabbing; }
.qp-codes, .qp-cards {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.qp-codes {
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 24vw);
  mask-image: linear-gradient(90deg, transparent 0, #000 24vw);
}
canvas.qp-fx {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 3;
}
.qp-belt .card, .qp-belt .code {
  position: absolute;
  top: 70px;
  left: 0;
  width: var(--cw);
  height: var(--ch);
  will-change: transform, clip-path;
  container-type: inline-size;
  user-select: none;
}
.qp-belt .card {
  border-radius: 1.6vw;
  overflow: hidden;
  color: #FFFFFF;
  font-family: var(--sans);
}
.qp-belt .code {
  white-space: pre;
  overflow: hidden;
  visibility: hidden;
}
.qp-belt .code-left, .qp-belt .code-meta {
  position: absolute;
  top: 0;
  margin: 0;
  font-family: var(--mono);
  font-weight: 400;
  font-size: 1.56cqw;
  line-height: 1.39;
}
.qp-belt .code-left { left: 0; color: var(--code); }
.qp-belt .code-meta { left: 53%; color: var(--comment); }

.qp-scan {
  position: absolute;
  left: 50%;
  top: calc(var(--top) - 14px);
  height: calc(var(--ch) + 40px);
  width: 0;
  pointer-events: none;
  z-index: 6;
}
.qp-scan i {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -2px;
  width: 4px;
  border-radius: 4px;
  background: linear-gradient(180deg, #ff7a3c 0%, #FF5A1F 12%, #FF5A1F 88%, #ff7a3c 100%);
  box-shadow: 0 0 10px 2px rgba(255, 90, 31, 0.85), 0 0 34px 10px rgba(255, 90, 31, 0.38);
}
.qp-scan b {
  position: absolute;
  top: 4%;
  bottom: 4%;
  left: 0;
  width: 42px;
  background: linear-gradient(90deg, rgba(255, 110, 50, 0.55) 0%, transparent 100%);
  filter: blur(6px);
}
.qp-badge {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  top: calc(var(--top) - 60px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  pointer-events: none;
  z-index: 7;
}
.qp-badge-label {
  font-family: var(--sans);
  font-weight: 400;
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1;
}
.qp-badge-pill {
  height: 26px;
  border-radius: 999px;
  overflow: hidden;
  display: inline-flex;
  align-items: stretch;
  box-shadow: 0 0 18px rgba(255, 90, 31, 0.35);
  font-family: var(--mono);
  font-weight: 500;
  font-size: 12.5px;
}
.qp-badge-amt {
  background: var(--hot);
  color: #FFFFFF;
  padding: 0 11px 0 13px;
  min-width: 7.6ch;
  text-align: right;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
}
.qp-badge-split {
  background: var(--hot-soft);
  color: #D9430F;
  font-size: 11px;
  padding: 0 12px 0 10px;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
}

/* Card internals */
.q-nav { position: absolute; left: 4.4cqw; right: 4.4cqw; top: 4cqw; display: flex; justify-content: space-between; align-items: center; z-index: 2; }
.q-brand { display: inline-flex; align-items: center; gap: 1.2cqw; font-family: var(--sans); font-weight: 500; font-size: 4.2cqw; letter-spacing: -0.03em; }
.q-brand svg { width: 4.2cqw; height: 4.2cqw; flex-shrink: 0; }
.card-groceries .q-logo-cut { stroke: #D9430F; }
.card-dinner .q-logo-cut, .card-drinks .q-logo-cut, .card-trip .q-logo-cut, .card-brunch .q-logo-cut { stroke: #FFB06A; }
.card-shared .q-logo-cut { stroke: #FF5A1F; }
.q-stages { display: inline-flex; align-items: center; gap: 3.2cqw; font-family: var(--sans); font-weight: 500; font-size: 1.32cqw; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.85; }
.q-stages .active { padding: 0.55cqw 1.3cqw; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.6); }

.card-dinner { background: radial-gradient(110% 100% at 75% 20%, #3E2417 0%, #171210 60%, #0E0C0B 100%); }
.dinner-viewfinder { position: absolute; right: 5cqw; top: 16cqw; width: 28cqw; height: 22cqw; transform: rotate(3deg); }
.vf-corner { position: absolute; width: 2.2cqw; height: 2.2cqw; border-color: rgba(255, 90, 31, 0.75); border-style: solid; }
.vf-tl { top: 0; left: 0; border-width: 0.28cqw 0 0 0.28cqw; }
.vf-tr { top: 0; right: 0; border-width: 0.28cqw 0.28cqw 0 0; }
.vf-bl { bottom: 0; left: 0; border-width: 0 0 0.28cqw 0.28cqw; }
.vf-br { bottom: 0; right: 0; border-width: 0 0.28cqw 0.28cqw 0; }
.mini-slip { position: absolute; inset: 2cqw 2.4cqw; background: rgba(255, 250, 244, 0.94); color: #1B1613; border-radius: 0.8cqw; padding: 2cqw 2.2cqw; font-family: var(--mono); font-size: 1.35cqw; line-height: 1.55; box-shadow: 0 1.4cqw 3.2cqw rgba(0, 0, 0, 0.45); }
.mini-slip-title { font-weight: 500; letter-spacing: 0.04em; border-bottom: 1px dashed rgba(27, 22, 19, 0.25); padding-bottom: 0.8cqw; margin-bottom: 0.9cqw; }
.mini-slip-line { display: flex; justify-content: space-between; opacity: 0.72; }
.dinner-stats { position: absolute; left: 4.4cqw; bottom: 4.4cqw; display: flex; align-items: flex-end; gap: 4cqw; }
.dinner-stat { display: flex; flex-direction: column; gap: 0.9cqw; }
.dinner-stat + .dinner-stat { padding-left: 4cqw; border-left: 1px solid rgba(255, 255, 255, 0.35); }
.dinner-num { font-family: var(--sans); font-weight: 300; font-size: 8.6cqw; line-height: 0.9; letter-spacing: -0.04em; }
.dinner-lbl { font-size: 1.9cqw; opacity: 0.78; }
.dinner-caption { position: absolute; right: 4.4cqw; bottom: 4.6cqw; width: 26cqw; font-size: 2.2cqw; line-height: 1.35; color: rgba(255, 255, 255, 0.88); }

.card-groceries { background: radial-gradient(120% 90% at 20% 110%, #FF6A1F 0, #FF9A4A 35%, #F7C79A 62%, #EFD9C4 100%); color: #2A1406; }
.card-groceries .q-stages .active { border-color: rgba(42, 20, 6, 0.55); }
.groc-figure { position: absolute; left: 4.4cqw; top: 38%; font-weight: 300; font-size: 11.5cqw; line-height: 0.95; letter-spacing: -0.05em; }
.groc-figure .eur { font-size: 0.45em; vertical-align: top; margin-right: 0.12em; display: inline-block; margin-top: 0.18em; }
.groc-sub { position: absolute; left: 4.4cqw; top: 62%; font-family: var(--mono); font-size: 1.55cqw; letter-spacing: 0.04em; opacity: 0.75; }
.groc-list { position: absolute; right: 4.4cqw; top: 34%; width: 36cqw; }
.groc-row { display: flex; justify-content: space-between; padding: 1.5cqw 0; border-top: 1px solid rgba(42, 20, 6, 0.25); font-size: 2.1cqw; }
.groc-row span:last-child { font-family: var(--mono); font-weight: 500; }
.groc-pill { position: absolute; left: 4.4cqw; bottom: 4.4cqw; background: #2A1406; color: #F7E6D6; padding: 1.4cqw 2.6cqw; border-radius: 999px; font-size: 1.85cqw; font-weight: 500; }

.card-drinks { background: radial-gradient(circle at 20% 80%, rgba(255, 90, 31, 0.35), transparent 55%), linear-gradient(135deg, #211510 0%, #140E0C 100%); }
.drinks-kicker { position: absolute; left: 4.4cqw; top: 17%; font-family: var(--mono); font-size: 1.4cqw; letter-spacing: 0.06em; opacity: 0.72; }
.drinks-title { position: absolute; left: 4.4cqw; top: 24%; width: 58cqw; font-family: var(--serif); font-weight: 400; font-size: 4.4cqw; line-height: 1.12; letter-spacing: -0.02em; }
.drinks-stats { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: grid; grid-template-columns: repeat(3, 1fr); gap: 3cqw; }
.drinks-col { border-top: 1px solid rgba(255, 255, 255, 0.3); padding-top: 1.6cqw; display: flex; flex-direction: column; gap: 0.5cqw; }
.drinks-num { font-weight: 300; font-size: 6cqw; line-height: 1; letter-spacing: -0.03em; }
.drinks-lbl { font-size: 1.75cqw; opacity: 0.75; }

.card-trip { background: #1B1311; }
.trip-tiles { position: absolute; left: 4.4cqw; right: 4.4cqw; top: 21%; height: 46%; display: grid; grid-template-columns: 1fr 1fr 1.25fr; gap: 2cqw; }
.trip-tile { border-radius: 1.4cqw; padding: 2.2cqw; display: flex; flex-direction: column; justify-content: space-between; }
.trip-tile-1 { background: #2B1C16; }
.trip-tile-2 { background: #231B19; }
.trip-kicker { font-family: var(--mono); font-size: 1.35cqw; letter-spacing: 0.05em; opacity: 0.72; }
.trip-big { font-weight: 300; font-size: 5.2cqw; letter-spacing: -0.04em; line-height: 1; }
.trip-route { font-family: var(--mono); font-size: 1.35cqw; opacity: 0.65; }
.trip-quote { display: flex; align-items: center; font-family: var(--serif); font-size: 3.3cqw; line-height: 1.15; padding-left: 1cqw; }
.trip-quote em { font-style: italic; opacity: 0.75; }
.trip-footer { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: flex; justify-content: space-between; font-size: 1.6cqw; opacity: 0.7; }

.card-brunch { background: radial-gradient(80% 70% at 85% 30%, rgba(255, 107, 44, 0.28), transparent 65%), #140C08; }
.brunch-title { position: absolute; left: 4.4cqw; bottom: 4.4cqw; font-family: var(--serif); font-weight: 400; font-size: 7.2cqw; line-height: 0.98; letter-spacing: -0.025em; }
.brunch-title em { font-style: italic; }
.brunch-specs { position: absolute; right: 4.4cqw; bottom: 4.4cqw; width: 32cqw; }
.brunch-row { display: flex; justify-content: space-between; padding: 1.4cqw 0; border-top: 1px solid rgba(255, 255, 255, 0.28); font-size: 1.85cqw; }
.brunch-row span:first-child { opacity: 0.68; }

.card-shared { background: #E9ECF1; color: #121A2A; }
.card-shared .q-stages .active { border-color: rgba(18, 26, 42, 0.35); }
.shared-title { position: absolute; left: 4.4cqw; top: 22%; font-family: var(--serif); font-weight: 400; font-size: 5.4cqw; line-height: 1.02; letter-spacing: -0.02em; }
.shared-title em { font-style: italic; color: #46618E; }
.shared-grid { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 2cqw; }
.shared-card { display: flex; flex-direction: column; gap: 1.1cqw; }
.shared-thumb { aspect-ratio: 4 / 3; border-radius: 1.2cqw; background: #FFFFFF; border: 1px solid #D6DBE2; padding: 1.8cqw; display: flex; flex-direction: column; justify-content: center; gap: 1.1cqw; }
.shared-bar { height: 0.7cqw; border-radius: 999px; background: #D6DBE2; }
.shared-bar.w1 { width: 78%; background: #B8C2D1; }
.shared-bar.w2 { width: 55%; }
.shared-bar.w3 { width: 66%; }
.shared-kicker { font-family: var(--mono); font-size: 1.25cqw; color: #6A7891; letter-spacing: 0.05em; }
.shared-name { font-size: 1.7cqw; line-height: 1.3; font-weight: 500; }

/* Below-the-fold sections */
.qp-section {
  padding: 96px 8.9vw;
  border-top: 1px solid rgba(15, 17, 21, 0.08);
}
.qp-section-kicker {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 12px;
}
.qp-section-title {
  font-family: var(--serif);
  font-weight: 400;
  font-size: clamp(28px, 2.6vw, 44px);
  line-height: 1.08;
  letter-spacing: -0.02em;
  margin: 0 0 40px;
  color: var(--ink);
}
.qp-steps-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
}
.qp-step-card {
  background: #FFFFFF;
  border: 1px solid rgba(15, 17, 21, 0.08);
  border-radius: 20px;
  padding: 28px;
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.qp-step-card:hover {
  transform: translateY(-3px);
  box-shadow: 0 14px 30px rgba(15, 17, 21, 0.06);
}
.qp-step-num {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--hot);
  margin-bottom: 14px;
  display: block;
}
.qp-step-card h3 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: 26px;
  margin: 0 0 10px;
  color: var(--ink);
}
.qp-step-card p {
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--body);
  margin: 0;
}
.qp-dark-band {
  background: #140C08;
  color: #FFFFFF;
  border-radius: 24px;
  padding: 52px;
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 40px;
  align-items: center;
}
.qp-dark-band h2 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: clamp(26px, 2.4vw, 40px);
  line-height: 1.1;
  margin: 0 0 16px;
}
.qp-dark-band p {
  color: rgba(255, 255, 255, 0.78);
  font-size: 15px;
  line-height: 1.6;
  margin: 0;
}
.qp-spec-list {
  display: flex;
  flex-direction: column;
}
.qp-spec-item {
  display: flex;
  justify-content: space-between;
  padding: 14px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.16);
  font-size: 14px;
}
.qp-spec-item span:first-child { color: rgba(255, 255, 255, 0.65); font-family: var(--mono); font-size: 12.5px; }
.qp-faq-list {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
}
.qp-faq-item {
  border-top: 1px solid rgba(15, 17, 21, 0.14);
  padding-top: 18px;
}
.qp-faq-item h4 {
  font-family: var(--sans);
  font-weight: 600;
  font-size: 15px;
  margin: 0 0 8px;
  color: var(--ink);
}
.qp-faq-item p {
  font-size: 14px;
  line-height: 1.55;
  color: var(--body);
  margin: 0;
}
.qp-footer {
  padding: 40px 8.9vw 56px;
  border-top: 1px solid rgba(15, 17, 21, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 20px;
}
.qp-footer-links {
  display: flex;
  align-items: center;
  gap: 22px;
  flex-wrap: wrap;
}
.qp-footer-links button {
  background: none;
  border: 0;
  padding: 0;
  font-family: var(--sans);
  font-size: 13px;
  color: var(--muted);
  cursor: pointer;
}
.qp-footer-links button:hover { color: var(--ink); }

@media (max-width: 767px) {
  :root {
    --cw: 84vw;
    --ch: 54vw;
    --gap: 7vw;
    --top: 54svh;
  }
  .qp-nav { padding: 0 16px; gap: 0; }
  .qp-nav-links, .qp-nav-signin, .qp-pill-web { display: none; }
  .qp-pill-apk { height: 30px; padding: 0 13px; font-size: 12px; }
  .qp-hero { grid-template-columns: 1fr; gap: 14px; padding: 18px 20px 0; }
  .qp-headline { font-size: 34px; }
  .qp-hero-copy { font-size: 14px; max-width: none; }
  .qp-cta-row { margin-top: 14px; }
  .qp-codes { -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 30vw); mask-image: linear-gradient(90deg, transparent 0, #000 30vw); }
  .qp-section { padding: 64px 20px; }
  .qp-steps-grid, .qp-dark-band, .qp-faq-list { grid-template-columns: 1fr; }
  .qp-dark-band { padding: 28px 22px; }
  .qp-footer { padding: 32px 20px 44px; }
}
@media (max-width: 767px) and (max-height: 700px) {
  :root { --top: 58svh; }
}
@media (prefers-reduced-motion: reduce) {
  .qp-cta-btn, .qp-pill-apk, .qp-step-card { transition: none !important; }
}
`;

export const WebLandingScreen: React.FC<WebLandingScreenProps> = ({
  onSignIn,
  onOpenLegal,
}) => {
  const { mode } = useThemeStore();
  const beltRef = useRef<HTMLDivElement>(null);
  const codesRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const badgeAmtRef = useRef<HTMLSpanElement>(null);
  const badgeSplitRef = useRef<HTMLSpanElement>(null);

  const [apkUrl, setApkUrl] = useState<string>('#android-beta');
  const [versionCaption, setVersionCaption] = useState<string>('');

  // Inject Google Fonts + stylesheet
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const fontLinks = [
      'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&display=swap',
      'https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap',
      'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&display=swap',
    ];
    fontLinks.forEach((href) => {
      if (!document.querySelector(`link[href="${href}"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.appendChild(link);
      }
    });

    if (!document.getElementById('quotapay-landing-css')) {
      const style = document.createElement('style');
      style.id = 'quotapay-landing-css';
      style.textContent = LANDING_CSS;
      document.head.appendChild(style);
    }

    const bg = mode === 'dark' ? '#140C08' : '#EEF0F2';
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;
    document.body.style.overflowY = 'auto';
  }, [mode]);

  // Silent /app-version.json check
  useEffect(() => {
    fetch('/app-version.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.apkUrl && data.versionName) {
          setApkUrl(data.apkUrl);
          setVersionCaption(`v${data.versionName} · Android`);
        }
      })
      .catch(() => {});
  }, []);

  // Belt + 2D Canvas Particle-Dissolve Engine
  useEffect(() => {
    const belt = beltRef.current;
    const codesEl = codesRef.current;
    const cardsEl = cardsRef.current;
    const canvas = canvasRef.current;
    if (!belt || !codesEl || !cardsEl || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    codesEl.innerHTML = '';
    cardsEl.innerHTML = '';

    const cardEls: HTMLDivElement[] = [];
    const codeEls: HTMLDivElement[] = [];

    CARDS.forEach((c) => {
      const card = document.createElement('div');
      card.className = `card card-${c.id}`;
      card.innerHTML = c.render();
      cardsEl.appendChild(card);
      cardEls.push(card);

      const code = document.createElement('div');
      code.className = 'code';
      const left = document.createElement('pre');
      left.className = 'code-left';
      left.textContent = c.parsed;
      const meta = document.createElement('pre');
      meta.className = 'code-meta';
      meta.textContent = c.meta;
      code.appendChild(left);
      code.appendChild(meta);
      codesEl.appendChild(code);
      codeEls.push(code);
    });

    const PALETTE = ['#FF4A12', '#FF5A1F', '#FF6B2C', '#FF8A3D', '#FFB06A', '#FFD9B5', '#FFF3E6'];
    const sparks: Array<{ x: number; y: number; vx: number; vy: number; size: number; color: string; life: number }> = [];
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = mq.matches;
    const onMqChange = (e: MediaQueryListEvent) => { reducedMotion = e.matches; };
    mq.addEventListener?.('change', onMqChange);

    let cw = 0;
    let ch = 0;
    let gap = 0;
    let Lx = window.innerWidth / 2;
    let off = 0;
    let initialized = false;

    const cardVis = CARDS.map(() => 1);
    const cardScale = CARDS.map(() => 1);
    let vel = 0;

    const measure = () => {
      const firstCard = cardEls[0];
      if (!firstCard) return;
      const rect = firstCard.getBoundingClientRect();
      cw = rect.width;
      ch = rect.height;

      const gapRaw = getComputedStyle(document.documentElement).getPropertyValue('--gap').trim();
      gap = gapRaw.endsWith('vw')
        ? (parseFloat(gapRaw) / 100) * window.innerWidth
        : parseFloat(gapRaw) || 40;

      Lx = window.innerWidth / 2;
      const beltRect = belt.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(beltRect.width * dpr));
      canvas.height = Math.max(1, Math.floor(beltRect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (!initialized && cw > 0) {
        off = window.innerWidth / 2 - 0.62 * cw;
        vel = reducedMotion ? 0 : -0.075 * window.innerWidth;
        initialized = true;
      }
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(belt);
    window.addEventListener('resize', measure);

    let hover = 0;
    let isHovering = false;
    let dragging = false;
    let lastPointerX = 0;
    let lastPointerT = 0;

    const onEnter = () => { isHovering = true; };
    const onLeave = () => { isHovering = false; };
    const onDown = (e: PointerEvent) => {
      dragging = true;
      belt.classList.add('dragging');
      belt.setPointerCapture(e.pointerId);
      lastPointerX = e.clientX;
      lastPointerT = performance.now();
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const now = performance.now();
      const dx = e.clientX - lastPointerX;
      const dtMs = now - lastPointerT;
      off += dx;
      vel = (dx / Math.max(8, dtMs)) * 1000 * 0.8 + vel * 0.2;
      lastPointerX = e.clientX;
      lastPointerT = now;
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      belt.classList.remove('dragging');
      if (belt.hasPointerCapture(e.pointerId)) {
        belt.releasePointerCapture(e.pointerId);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        vel += -e.deltaX * 6;
      }
    };

    belt.addEventListener('pointerenter', onEnter);
    belt.addEventListener('pointerleave', onLeave);
    belt.addEventListener('pointerdown', onDown);
    belt.addEventListener('pointermove', onMove);
    belt.addEventListener('pointerup', onUp);
    belt.addEventListener('pointercancel', onUp);
    belt.addEventListener('wheel', onWheel, { passive: false });

    function hash(a: number, b: number, c: number) {
      let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function drawFx(x: number, cut: number, cardIndex: number, t: number) {
      if (!ctx) return;
      const hazeW = Math.min(150, x + cw - Lx);
      if (hazeW > 0) {
        const grad = ctx.createLinearGradient(Lx, 0, Lx + 150, 0);
        grad.addColorStop(0, 'rgba(255, 96, 40, 0.42)');
        grad.addColorStop(1, 'transparent');
        ctx.fillStyle = grad;
        ctx.fillRect(Lx, 70, hazeW, ch);
      }

      const R = 0.3 * cw;
      const gxStart = Math.floor(cut / 3);
      const gxEnd = Math.min(Math.ceil(cw / 3), Math.ceil((cut + R) / 3));
      const rows = Math.ceil(ch / 3);

      for (let gx = gxStart; gx <= gxEnd; gx++) {
        const sx = x + gx * 3;
        const d = sx - Lx;
        if (d < 0 || d > R) continue;
        const p = Math.pow(1 - d / R, 1.7);

        for (let row = -5; row <= rows + 5; row++) {
          const inside = row >= 0 && row < rows;
          if (inside) {
            if (hash(gx, row, cardIndex) >= p * 0.92) continue;
          } else {
            const distOutside = row < 0 ? -row : row - rows;
            if (hash(gx, row, cardIndex) >= p * 0.16 * (1 - distOutside / 5)) continue;
          }

          if (!reducedMotion && hash(gx, row, Math.floor(t * 9) + 97) < 0.22) continue;

          const h2 = hash(row, gx, cardIndex + 31);
          const colorIdx = d < 10 ? 4 + Math.floor(h2 * 3) : Math.floor(h2 * h2 * 7);
          const size = 1.1 + h2 * 1.7;
          const jx = reducedMotion ? 0 : (hash(gx, row, 11) - 0.5) * 1.6;
          const jy = reducedMotion ? 0 : (hash(row, gx, 23) - 0.5) * 1.6;

          ctx.fillStyle = PALETTE[colorIdx];
          ctx.fillRect(sx + jx, 70 + row * 3 + jy, size, size);
        }
      }
    }

    let activeCardIdx = -1;
    let displayedEuro = 74.0;
    let lastFrame = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrame) / 1000);
      lastFrame = now;
      const t = now / 1000;

      if (cw > 0) {
        const autoSpeed = reducedMotion ? 0 : -0.075 * window.innerWidth;
        hover += ((isHovering ? 1 : 0) - hover) * Math.min(1, 4 * dt);
        const targetVel = autoSpeed * (1 - 0.65 * hover);

        if (!dragging) {
          vel += (targetVel - vel) * (1 - Math.exp(-2.2 * dt));
          off += vel * dt;
        }

        const span = cw + gap;
        const period = span * CARDS.length;
        const beltRect = belt.getBoundingClientRect();
        ctx.clearRect(0, 0, beltRect.width, beltRect.height);

        let crossingIdx = -1;
        let crossingCut = 0;

        for (let i = 0; i < CARDS.length; i++) {
          const x = (((off + i * span + span) % period) + period) % period - span;
          const cut = Math.max(0, Math.min(cw, Lx - x));

          const cardEl = cardEls[i];
          const codeEl = codeEls[i];

          // Smoothly ease incoming cards as they enter from the right edge of the belt
          const viewW = beltRect.width || window.innerWidth;
          const enterSpan = Math.max(1, cw * 0.45);
          const rawEnter = reducedMotion ? 1 : Math.max(0, Math.min(1, (viewW - x) / enterSpan));
          const targetVis = 0.25 + 0.75 * rawEnter;
          const targetScale = reducedMotion ? 1 : 0.965 + 0.035 * rawEnter;
          const damp = 1 - Math.exp(-8 * dt);
          cardVis[i] += (targetVis - cardVis[i]) * damp;
          cardScale[i] += (targetScale - cardScale[i]) * damp;

          cardEl.style.transform = `translate3d(${x}px, 0, 0) scale(${cardScale[i].toFixed(4)})`;
          cardEl.style.opacity = cardVis[i].toFixed(3);
          if (cut > 0) {
            cardEl.style.clipPath = `inset(0 0 0 ${cut}px round 0 1.6vw 1.6vw 0)`;
            const mask = `linear-gradient(90deg, transparent ${cut}px, #000 ${cut + 26}px)`;
            cardEl.style.webkitMaskImage = mask;
            cardEl.style.maskImage = mask;
          } else {
            cardEl.style.clipPath = '';
            cardEl.style.webkitMaskImage = '';
            cardEl.style.maskImage = '';
          }

          codeEl.style.transform = `translate3d(${x}px, 0, 0)`;
          codeEl.style.clipPath = `inset(0 ${cw - cut}px 0 0)`;
          codeEl.style.visibility = cut > 0 ? 'visible' : 'hidden';

          if (cut > 0 && cut < cw) {
            crossingIdx = i;
            crossingCut = cut;
          }

          if (cut > 0 && x + cw > Lx) {
            drawFx(x, cut, i, t);
          }
        }

        if (crossingIdx !== -1 && badgeAmtRef.current && badgeSplitRef.current) {
          const cardData = CARDS[crossingIdx];
          const targetEuro = cardData.total * (crossingCut / cw);
          if (activeCardIdx !== crossingIdx) {
            activeCardIdx = crossingIdx;
            badgeSplitRef.current.textContent = cardData.splitLabel;
          }
          displayedEuro += (targetEuro - displayedEuro) * (1 - Math.exp(-12 * dt));
          badgeAmtRef.current.textContent = `€${displayedEuro.toFixed(2)}`;
        }

        if (!reducedMotion) {
          for (let s = 0; s < 3; s++) {
            if (Math.random() < 0.7 && sparks.length < 180) {
              sparks.push({
                x: Lx + Math.random() * 30,
                y: 60 + Math.random() * (ch + 20),
                vx: -30 + Math.random() * 70 + vel * 0.6,
                vy: -25 + Math.random() * 50,
                size: 0.8 + Math.random() * 1.8,
                color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
                life: 0.3 + Math.random() * 0.8,
              });
            }
          }
        }

        for (let k = sparks.length - 1; k >= 0; k--) {
          const sp = sparks[k];
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.life -= dt;
          if (sp.life <= 0) {
            sparks.splice(k, 1);
            continue;
          }
          ctx.globalAlpha = Math.min(1, sp.life * 2.2);
          ctx.fillStyle = sp.color;
          ctx.fillRect(sp.x, sp.y, sp.size, sp.size);
        }
        ctx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', measure);
      mq.removeEventListener?.('change', onMqChange);
      belt.removeEventListener('pointerenter', onEnter);
      belt.removeEventListener('pointerleave', onLeave);
      belt.removeEventListener('pointerdown', onDown);
      belt.removeEventListener('pointermove', onMove);
      belt.removeEventListener('pointerup', onUp);
      belt.removeEventListener('pointercancel', onUp);
      belt.removeEventListener('wheel', onWheel);
    };
  }, []);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className={`qp-root${mode === 'dark' ? ' qp-dark' : ''}`}>
      <main className="qp-stage">
        <nav className="qp-nav" aria-label="Primary">
          <a className="qp-logo" href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
            <svg width="20" height="22" viewBox="0 0 20 22" fill="none" aria-hidden="true">
              <path d="M3 1.5C3 0.671573 3.67157 0 4.5 0H15.5C16.3284 0 17 0.671573 17 1.5V19.6L14.5 18L12 19.6L10 18.2L8 19.6L5.5 18L3 19.6V1.5Z" fill="currentColor" opacity="0.95" />
              <path d="M4.2 14.8L15.8 5.2" stroke="var(--hot)" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            <span>Quota<span style={{ color: 'var(--hot)' }}>Pay</span></span>
          </a>

          <div className="qp-nav-links">
            <button type="button" onClick={() => scrollToSection('how-it-works')}>How it works</button>
            <button type="button" onClick={() => scrollToSection('ocr-engine')}>OCR Engine</button>
            <button type="button" onClick={() => scrollToSection('android-beta')}>Android Beta</button>
            <button type="button" onClick={() => scrollToSection('faq')}>FAQ</button>
          </div>

          <div className="qp-nav-right">
            <button type="button" className="qp-nav-signin" onClick={onSignIn}>Sign in</button>
            <button type="button" className="qp-pill-web" onClick={onSignIn}>Web app</button>
            <a className="qp-pill-apk" href={apkUrl} download={apkUrl !== '#android-beta' ? '' : undefined}>Get APK</a>
          </div>
        </nav>

        <section className="qp-hero" aria-label="QuotaPay Hero">
          <div>
            <p className="qp-eyebrow">AI RECEIPT OCR</p>
            <h1 className="qp-headline">
              Snap the receipt.<br />
              <em>Split in seconds.</em>
            </h1>
          </div>

          <div className="qp-hero-right">
            <p className="qp-hero-copy">
              QuotaPay scans any restaurant bill or grocery receipt in real&#8209;time, turns every line item into tap&#8209;to&#8209;claim shares, and settles the group with zero math.
            </p>
            <div className="qp-cta-row">
              <a className="qp-cta-btn" href={apkUrl} download={apkUrl !== '#android-beta' ? '' : undefined}>
                Download Android APK
              </a>
              {versionCaption ? <span className="qp-version-caption">{versionCaption}</span> : null}
            </div>
          </div>
        </section>

        <div className="qp-badge" aria-live="polite">
          <span className="qp-badge-label">Instant split</span>
          <div className="qp-badge-pill">
            <span className="qp-badge-amt" ref={badgeAmtRef}>€74.00</span>
            <span className="qp-badge-split" ref={badgeSplitRef}>4 · €18.50 ea</span>
          </div>
        </div>

        <div className="qp-scan" aria-hidden="true">
          <i />
          <b />
        </div>

        <div className="qp-belt" ref={beltRef}>
          <div className="qp-codes" ref={codesRef} />
          <div className="qp-cards" ref={cardsRef} />
          <canvas className="qp-fx" ref={canvasRef} />
        </div>
      </main>

      <section id="how-it-works" className="qp-section">
        <p className="qp-section-kicker">HOW IT WORKS</p>
        <h2 className="qp-section-title">From paper receipt to settled balances in three taps.</h2>
        <div className="qp-steps-grid">
          <div className="qp-step-card">
            <span className="qp-step-num">01 / SCAN</span>
            <h3>Snap any receipt</h3>
            <p>Point your camera at a restaurant bill or supermarket slip. QuotaPay extracts every line item, quantity, and price in under half a second.</p>
          </div>
          <div className="qp-step-card">
            <span className="qp-step-num">02 / CLAIM</span>
            <h3>Tap your items</h3>
            <p>Each friend claims what they ordered. Italian coperto, service charges, and shared plates divide automatically.</p>
          </div>
          <div className="qp-step-card">
            <span className="qp-step-num">03 / SETTLE</span>
            <h3>Share one link</h3>
            <p>Send a live table link so everyone sees their exact share and settles up without spreadsheets or mental math.</p>
          </div>
        </div>
      </section>

      <section id="ocr-engine" className="qp-section">
        <div className="qp-dark-band">
          <div>
            <p className="qp-section-kicker" style={{ color: '#FF5A1F' }}>OCR ENGINE</p>
            <h2>Built for Italian &amp; EU receipts.</h2>
            <p>Trained on crumpled thermal paper, multi-column pizzeria bills, coperto lines, and mixed VAT rates so you never have to re-type a total.</p>
          </div>
          <div className="qp-spec-list">
            <div className="qp-spec-item"><span>PARSE LATENCY</span><span>0.4s average</span></div>
            <div className="qp-spec-item"><span>LINE ACCURACY</span><span>99% verified</span></div>
            <div className="qp-spec-item"><span>COPERTO &amp; TAX</span><span>Auto-distributed</span></div>
            <div className="qp-spec-item"><span>OFFLINE QUEUE</span><span>Syncs on reconnect</span></div>
          </div>
        </div>
      </section>

      <section id="android-beta" className="qp-section">
        <p className="qp-section-kicker">ANDROID BETA &amp; WEB APP</p>
        <h2 className="qp-section-title">Use QuotaPay on Android or right in your browser.</h2>
        <div className="qp-cta-row">
          <a className="qp-cta-btn" href={apkUrl} download={apkUrl !== '#android-beta' ? '' : undefined}>
            Download Android APK
          </a>
          <button type="button" className="qp-pill-web" style={{ height: 40, padding: '0 22px' }} onClick={onSignIn}>
            Open Web App
          </button>
          {versionCaption ? <span className="qp-version-caption">{versionCaption}</span> : null}
        </div>
      </section>

      <section id="faq" className="qp-section">
        <p className="qp-section-kicker">FAQ</p>
        <h2 className="qp-section-title">Common questions</h2>
        <div className="qp-faq-list">
          <div className="qp-faq-item">
            <h4>Do my friends need the app?</h4>
            <p>No. Share a live table link and anyone can claim their items and view their share from any mobile browser.</p>
          </div>
          <div className="qp-faq-item">
            <h4>How does coperto work?</h4>
            <p>QuotaPay detects coperto and service lines automatically and splits them evenly across the people at the table.</p>
          </div>
          <div className="qp-faq-item">
            <h4>Is my receipt data private?</h4>
            <p>Receipts are parsed securely and only shared with the people you invite to your split session.</p>
          </div>
        </div>
      </section>

      <footer className="qp-footer">
        <span style={{ fontWeight: 600, fontSize: 15 }}>QuotaPay</span>
        <div className="qp-footer-links">
          <button type="button" onClick={() => onOpenLegal('privacy')}>Privacy</button>
          <button type="button" onClick={() => onOpenLegal('terms')}>Terms</button>
          <button type="button" onClick={() => onOpenLegal('cookies')}>Cookies</button>
          <button type="button" onClick={() => onOpenLegal('refunds')}>Refunds</button>
          <button type="button" onClick={() => onOpenLegal('legal')}>Legal</button>
        </div>
      </footer>
    </div>
  );
};
