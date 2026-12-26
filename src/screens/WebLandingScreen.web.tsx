import { useLanguageStore } from '../store/useLanguageStore';
import React, { useEffect, useRef, useState } from 'react';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { useThemeStore, syncWebScrollbarVars } from '../store/useThemeStore';
import { getThemeColors } from '../config/theme';
import { COLORS } from '../config/theme';
import { ENV } from '../config/env';
import { formatCurrency } from '../utils/formatCurrency';

const APK_RELEASE_VERSION = (ENV.APP_VERSION || '1.2.0').replace(/^v/i, '');
const APK_ASSET_FILENAME = 'quota-pay.apk';
const GITHUB_RELEASES_LATEST_API = 'https://api.github.com/repos/efekankati/quota-pay/releases/latest';
const GITHUB_RELEASES_PAGE = 'https://github.com/efekankati/quota-pay/releases';

function formatApkVersionCaption(rawVersion?: string): string {
  const cleaned = String(rawVersion || APK_RELEASE_VERSION)
    .trim()
    .replace(/-android-d+$/i, '')
    .replace(/^v/i, '');
  const version = cleaned || APK_RELEASE_VERSION;
  return `v${version} · Android`;
}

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

const buildCards = (t: (key: string) => string): CardSpec[] => [
  {
    id: 'dinner',
    total: 74.0,
    friends: 4,
    splitLabel: `4 · €18.50 ${t('eachUnit')}`,
    meta: `// OCR · 0.4s · 4 ${t('participantsPlural')}`,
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
        <div class="q-stages"><span class="active">${t('landingRead')}</span><span>${t('ocrStageItems')}</span><span>${t('landingSend')}</span></div>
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
          <span class="dinner-lbl">${t('landingSpeed')}</span>
        </div>
        <div class="dinner-stat">
          <span class="dinner-num">99%</span>
          <span class="dinner-lbl">${t('landingAccuracy')}</span>
        </div>
      </div>
      <div class="dinner-caption">${t('landingSplit')}</div>
    `,
  },
  {
    id: 'groceries',
    total: 118.4,
    friends: 3,
    splitLabel: `3 · €39.47 ${t('eachUnit')}`,
    meta: `// OCR · 0.5s · 3 ${t('participantsPlural')}`,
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
        <div class="q-stages"><span>${t('landingRead')}</span><span>${t('ocrStageItems')}</span><span class="active">${t('landingSend')}</span></div>
      </div>
      <div class="groc-figure"><span class="eur">€</span>118.40</div>
      <div class="groc-sub">${t('landingRoommates')}</div>
      <div class="groc-list">
        <div class="groc-row"><span>${t('landingPantry')}</span><span>€54.00</span></div>
        <div class="groc-row"><span>Marco</span><span>€24.80</span></div>
        <div class="groc-row"><span>Elena</span><span>€39.60</span></div>
      </div>
      <div class="groc-pill">${t('landingSettle')}</div>
    `,
  },
  {
    id: 'drinks',
    total: 68.0,
    friends: 4,
    splitLabel: `4 · €17.00 ${t('eachUnit')}`,
    meta: `// OCR · 0.3s · 4 ${t('participantsPlural')}`,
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
        <div class="q-stages"><span>${t('landingRead')}</span><span class="active">${t('ocrStageItems')}</span><span>${t('landingSend')}</span></div>
      </div>
      <div class="drinks-kicker">${t('categoryRestaurant')}</div>
      <div class="drinks-title">${t('landingDrinks')}</div>
      <div class="drinks-stats">
        <div class="drinks-col"><span class="drinks-num">6</span><span class="drinks-lbl">${t('items')}</span></div>
        <div class="drinks-col"><span class="drinks-num">4</span><span class="drinks-lbl">${t('participantsPlural')}</span></div>
        <div class="drinks-col"><span class="drinks-num">€0</span><span class="drinks-lbl">${t('landingCharges')}</span></div>
      </div>
    `,
  },
  {
    id: 'trip',
    total: 103.0,
    friends: 3,
    splitLabel: `3 · €34.33 ${t('eachUnit')}`,
    meta: `// OCR · 0.4s · 3 ${t('participantsPlural')}`,
    parsed: `MILANO → ROMA TRIP
Autostrade A1          €38.20
Q8 Unleaded 34L        €64.80
${t('feeSplitEqual')}
─────────────────────────────
Driver      -€68.66 owed
Passenger A  €34.33
Passenger B  €34.33`,
    stage: 'SPLIT',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>${t('landingRead')}</span><span>${t('ocrStageItems')}</span><span class="active">${t('landingSend')}</span></div>
      </div>
      <div class="trip-tiles">
        <div class="trip-tile trip-tile-1">
          <span class="trip-kicker">${t('landingToll')}</span>
          <span class="trip-big">€38.20</span>
          <span class="trip-route">MILANO → ROMA</span>
        </div>
        <div class="trip-tile trip-tile-2">
          <span class="trip-kicker">${t('landingFuel')}</span>
          <span class="trip-big">€64.80</span>
          <span class="trip-route">34.1 L</span>
        </div>
        <div class="trip-quote">
          <blockquote class="qp-quote">${t('landingTravel')}</blockquote>
        </div>
      </div>
      <div class="trip-footer">
        <span>Milano → Roma · 3 ${t('participantsPlural')}</span>
        <span>${t('feeSplitEqual')}</span>
      </div>
    `,
  },
  {
    id: 'brunch',
    total: 57.0,
    friends: 4,
    splitLabel: `4 · €14.25 ${t('eachUnit')}`,
    meta: `// OCR · 0.3s · 4 ${t('participantsPlural')}`,
    parsed: `PAVÉ MILANO
Cappuccino x4          €12.00
Brioche x4             €14.00
Avocado Toast x2       €22.00
Fresh Juice x2          €9.00
─────────────────────────────
4 × · €14.25 ${t('eachUnit')}`,
    stage: 'SCAN',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span class="active">${t('landingRead')}</span><span>${t('ocrStageItems')}</span><span>${t('landingSend')}</span></div>
      </div>
      <div class="brunch-title">${t('landingSplit')}</div>
      <div class="brunch-specs">
        <div class="brunch-row"><span>${t('landingVenue')}</span><span>Pavé Milano</span></div>
        <div class="brunch-row"><span>${t('landingOcr')}</span><span>7 ${t('items')}</span></div>
        <div class="brunch-row"><span>${t('myConsumedShare')}</span><span>€14.25 ${t('eachUnit')} ↗</span></div>
      </div>
    `,
  },
  {
    id: 'shared',
    total: 138.0,
    friends: 3,
    splitLabel: `3 · €46.00 ${t('eachUnit')}`,
    meta: `// OCR · 0.4s · 3 ${t('participantsPlural')}`,
    parsed: `${t('landingShared')}
Esselunga              €62.40
${t('landingFriday')}         €48.00
${t('landingCleaning')}           €27.60
─────────────────────────────
${t('settled')}`,
    stage: 'ITEMS',
    render: () => `
      <div class="q-nav">
        <div class="q-brand">${LOGO_SVG}<span>QuotaPay</span></div>
        <div class="q-stages"><span>${t('landingRead')}</span><span class="active">${t('ocrStageItems')}</span><span>${t('landingSend')}</span></div>
      </div>
      <div class="shared-title">${t('landingRecent')}<br /><em>${t('landingShared')}</em></div>
      <div class="shared-grid">
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w2"></div><span class="shared-status">2/2 ${t('settled')} · 100%</span></div>
          <span class="shared-kicker">${t('categoryGrocery')}</span>
          <span class="shared-name">${t('landingWeekly')} · €62.40</span>
        </div>
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w3"></div><span class="shared-status">75% · €36.00 / €48.00</span></div>
          <span class="shared-kicker">${t('landingDelivery')}</span>
          <span class="shared-name">${t('landingFriday')} · €48.00</span>
        </div>
        <div class="shared-card">
          <div class="shared-thumb"><div class="shared-bar w1"></div><div class="shared-bar w2"></div><span class="shared-status">50% · €13.80 / €27.60</span></div>
          <span class="shared-kicker">${t('landingHouse')}</span>
          <span class="shared-name">${t('landingCleaning')} · €27.60</span>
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
  --bg: #F7F2EE;
  --surface: #FCF9F6;
  --surface-elevated: #EFE8E2;
  --border: #D5C8BE;
  --border-subtle: rgba(42, 23, 14, 0.09);
  --ink: #1A110C;
  --body: #46352B;
  --muted: #78655A;
  --code: #6A584E;
  --comment: #9B897E;
  --hot: #FF5A1F;
  --hot-soft: #FFE3D5;
  --hot-ink: #C43B0A;
  --shadow-rgb: 36, 18, 9;
  --rail-pad: clamp(20px, 6.5vw, 88px);
  --rail-max: 1240px;
  --cw: 46vw;
  --ch: 52svh;
  --gap: 4.75vw;
  --top: 40.2svh;
}
.qp-root {
  background: var(--bg);
  color: var(--ink);
  font-family: var(--sans);
  min-height: 100svh;
  width: 100%;
  overflow-x: clip;
  -webkit-font-smoothing: antialiased;
}
.qp-root.qp-dark {
  --bg: #140C08;
  --surface: #211612;
  --surface-elevated: #2D1E18;
  --border: #4D352B;
  --border-subtle: rgba(255, 226, 208, 0.12);
  --ink: #FFFDFB;
  --body: #F2E7E1;
  --muted: #B8ABA5;
  --code: #D2C7C1;
  --comment: #8D7E77;
  --hot: #FF6B2C;
  --hot-soft: #3B1D11;
  --hot-ink: #FFB088;
  --shadow-rgb: 14, 7, 3;
}
.qp-root.qp-christmas {
  --bg: #0B1410;
  --surface: #111E18;
  --surface-elevated: #172920;
  --border: #243D31;
  --border-subtle: rgba(232, 197, 116, 0.14);
  --ink: #F8FAF9;
  --body: #A8BEB4;
  --muted: #6F897D;
  --code: #A8BEB4;
  --comment: #6F897D;
  --hot: #D93848;
  --hot-soft: #2B1418;
  --hot-ink: #E8C574;
  --shadow-rgb: 7, 14, 11;
}
.qp-root.qp-christmas-light {
  --bg: #F5F8F6;
  --surface: #FFFFFF;
  --surface-elevated: #EBF1ED;
  --border: #D5E1DA;
  --border-subtle: rgba(15, 31, 24, 0.08);
  --ink: #0F1F18;
  --body: #476055;
  --muted: #738B80;
  --code: #476055;
  --comment: #738B80;
  --hot: #C82D3D;
  --hot-soft: #FCECEF;
  --hot-ink: #9B1C2A;
  --shadow-rgb: 15, 31, 24;
}
.qp-root :focus-visible {
  outline: 2px solid var(--hot);
  outline-offset: 2px;
  border-radius: 6px;
}
.qp-root.qp-dark .qp-pill-web {
  border-color: var(--border);
  background: rgba(255, 240, 230, 0.08);
  color: var(--ink);
}
.qp-root.qp-dark .qp-pill-web:hover {
  opacity: 0.88;
}
.qp-root.qp-dark .qp-badge-split {
  color: var(--hot-ink);
}
.qp-root.qp-dark .qp-section,
.qp-root.qp-dark .qp-footer {
  border-top-color: var(--border-subtle);
}
.qp-root.qp-dark .qp-step-card {
  background: var(--surface);
  border-color: var(--border);
}
.qp-root.qp-dark .qp-step-card::after {
  box-shadow: 0 14px 30px rgba(10, 5, 2, 0.45);
}
.qp-root.qp-dark .qp-dark-band {
  background: var(--surface);
  border: 1px solid var(--border);
}
.qp-root.qp-dark .qp-faq-item {
  border-top-color: var(--border-subtle);
}
.qp-root *, .qp-root *::before, .qp-root *::after {
  box-sizing: border-box;
}
.qp-stage {
  position: relative;
  width: 100%;
  height: auto;
  min-height: 100svh;
  display: flex;
  flex-direction: column;
  overflow-x: clip;
  isolation: isolate;
  background: var(--bg);
}
.qp-nav {
  height: 56px;
  width: 100%;
  max-width: var(--rail-max);
  margin-inline: auto;
  padding: 0 var(--rail-pad);
  display: flex;
  align-items: center;
  gap: 44px;
  position: relative;
  z-index: 10;
  min-width: 0;
}
.qp-logo {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  text-decoration: none;
  font-family: var(--sans);
  font-weight: 600;
  font-size: 22px;
  letter-spacing: -0.035em;
  line-height: 1;
  flex-shrink: 0;
  white-space: nowrap;
  cursor: pointer;
}
.qp-logo-img {
  width: 28px;
  height: 28px;
  object-fit: contain;
  display: block;
  flex-shrink: 0;
}
.qp-logo-img-sm {
  width: 20px;
  height: 20px;
  object-fit: contain;
  display: block;
  flex-shrink: 0;
}
@keyframes qpSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.qp-apk-spinner {
  width: 13px;
  height: 13px;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #FFFFFF;
  animation: qpSpin 0.75s linear infinite;
  flex-shrink: 0;
  margin-right: 7px;
}
.qp-apk-fallback {
  margin: 10px 0 0;
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--muted);
}
.qp-apk-fallback a {
  color: var(--hot-ink);
  font-weight: 600;
  text-decoration: underline;
}
.qp-nav-links {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}
.qp-nav-links button, .qp-nav-links a {
  background: transparent;
  border: 0;
  padding: 6px 12px;
  border-radius: 999px;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 13px;
  color: var(--body);
  text-decoration: none;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}
.qp-nav-links button:hover, .qp-nav-links a:hover,
.qp-nav-links button:focus-visible, .qp-nav-links a:focus-visible {
  background: var(--hot-soft);
  color: var(--hot-ink);
}
.qp-nav-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 12.5px;
  min-width: 0;
  flex-shrink: 0;
}
.qp-nav-signin {
  height: 32px;
  background: transparent;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 0 14px;
  font-family: inherit;
  font-weight: 600;
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}
.qp-nav-signin:hover {
  background: var(--surface);
  border-color: var(--border);
}
.qp-pill-web {
  height: 32px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-weight: 600;
  font-size: 12.5px;
  text-decoration: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), border-color 0.2s ease, color 0.2s ease;
}
.qp-pill-web:hover {
  transform: translateY(-1px);
  border-color: var(--hot);
  color: var(--hot-ink);
}
.qp-pill-apk {
  height: 32px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid var(--hot);
  background: var(--hot);
  color: #FFFFFF;
  font-weight: 600;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease;
}
.qp-pill-apk:hover { transform: translateY(-1px); opacity: 0.94; }

.qp-hero {
  width: 100%;
  max-width: var(--rail-max);
  margin-inline: auto;
  display: grid;
  grid-template-columns: 1fr 34vw;
  gap: 4vw;
  padding: 28px var(--rail-pad) 0;
  position: relative;
  z-index: 5;
}
.qp-hero > * {
  min-width: 0;
}
.qp-eyebrow {
  font-family: var(--mono);
  font-weight: 500;
  font-size: 11.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--hot-ink);
  margin: 0;
}
.qp-headline {
  margin: 14px 0 0;
  font-family: var(--sans);
  font-weight: 700;
  font-size: clamp(30px, 3vw, 54px);
  line-height: 1.06;
  letter-spacing: -0.03em;
  color: var(--ink);
}
.qp-headline em { font-style: normal; color: var(--hot); }
.qp-hero-right { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
.qp-hero-copy {
  margin: 0;
  font-family: var(--sans);
  font-weight: 400;
  font-size: clamp(14px, 1vw, 17px);
  line-height: 1.55;
  color: var(--muted);
  max-width: 34vw;
}
.qp-highlight {
  background: var(--hot-soft);
  color: var(--hot-ink);
  font-weight: 500;
  padding: 0.06em 0.34em;
  margin: 0 -0.14em;
  border-radius: 0.28em;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
.qp-cta-row {
  margin-top: 22px;
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.qp-cta-btn {
  position: relative;
  min-height: 50px;
  padding: 14px 28px;
  border: 0;
  border-radius: 999px;
  background: var(--hot);
  color: #FFFFFF;
  font-family: var(--sans);
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  box-shadow: 0 10px 26px rgba(255, 90, 31, 0.28);
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease, box-shadow 0.3s ease;
}
.qp-cta-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 4px;
  font-family: var(--sans);
  font-weight: 500;
  font-size: 13px;
  color: var(--muted);
  text-decoration: none;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 0.2s ease;
}
.qp-cta-secondary:hover {
  color: var(--ink);
  text-decoration: underline;
}
.qp-cta-btn::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: 0 8px 22px rgba(255, 90, 31, 0.34);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.qp-cta-btn:hover {
  transform: translateY(-2px);
}
.qp-cta-btn:hover::after {
  opacity: 1;
}
.qp-apk-unit {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  flex-shrink: 0;
}
.qp-version-caption {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--muted);
  white-space: nowrap;
}
.qp-ocr-stage {
  position: relative;
  width: 100%;
  margin-top: clamp(28px, 4vw, 56px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  flex: 1;
}
.qp-belt-frame {
  position: relative;
  width: 100%;
  height: calc(var(--ch) + 140px);
}
.qp-belt {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
  isolation: isolate;
  z-index: 2;
}
.qp-belt.dragging { cursor: grabbing; }
.qp-codes, .qp-cards {
  position: absolute;
  inset: 0;
  pointer-events: none;
  isolation: isolate;
}
.qp-codes {
  -webkit-mask-image: linear-gradient(
    90deg,
    rgba(0, 0, 0, 0) 0vw,
    rgba(0, 0, 0, 0.05) 4vw,
    rgba(0, 0, 0, 0.2) 8vw,
    rgba(0, 0, 0, 0.5) 12vw,
    rgba(0, 0, 0, 0.8) 16vw,
    rgba(0, 0, 0, 0.95) 20vw,
    rgba(0, 0, 0, 1) 24vw
  );
  mask-image: linear-gradient(
    90deg,
    rgba(0, 0, 0, 0) 0vw,
    rgba(0, 0, 0, 0.05) 4vw,
    rgba(0, 0, 0, 0.2) 8vw,
    rgba(0, 0, 0, 0.5) 12vw,
    rgba(0, 0, 0, 0.8) 16vw,
    rgba(0, 0, 0, 0.95) 20vw,
    rgba(0, 0, 0, 1) 24vw
  );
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
  isolation: isolate;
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
  font-weight: 500;
  font-size: 1.52cqw;
  line-height: 1.52;
}
.qp-belt .code-left { left: 0; color: var(--ink); }
.qp-belt .code-meta { left: 53%; color: var(--hot-ink); }

.qp-scan {
  position: absolute;
  left: 50%;
  top: 56px;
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
  background: linear-gradient(
    180deg,
    rgba(255, 138, 77, 0.85) 0%,
    #ff7433 6%,
    #FF5A1F 16%,
    #FF5A1F 84%,
    #ff7433 94%,
    rgba(255, 138, 77, 0.85) 100%
  );
  box-shadow: 0 0 10px 2px rgba(255, 90, 31, 0.85), 0 0 34px 10px rgba(255, 90, 31, 0.38);
}
.qp-scan b {
  position: absolute;
  top: 4%;
  bottom: 4%;
  left: 0;
  width: 48px;
  background: linear-gradient(
    90deg,
    rgba(255, 110, 50, 0.52) 0%,
    rgba(255, 110, 50, 0.38) 18%,
    rgba(255, 110, 50, 0.2) 38%,
    rgba(255, 110, 50, 0.08) 62%,
    rgba(255, 110, 50, 0.02) 82%,
    rgba(255, 110, 50, 0) 100%
  );
  filter: blur(6px);
}
.qp-badge {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
  isolation: isolate;
  min-width: 0;
  z-index: 7;
}
.qp-badge-label {
  font-family: var(--sans);
  font-weight: 500;
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1;
  white-space: nowrap;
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
  white-space: nowrap;
}
.qp-badge-split {
  background: var(--hot-soft);
  color: var(--hot-ink);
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
.card-groceries .q-logo-cut { stroke: #C43B0A; }
.card-dinner .q-logo-cut, .card-drinks .q-logo-cut, .card-trip .q-logo-cut, .card-brunch .q-logo-cut { stroke: #FFB06A; }
.card-shared .q-logo-cut { stroke: #FF5A1F; }
.q-stages { display: inline-flex; align-items: center; gap: 3.2cqw; font-family: var(--sans); font-weight: 500; font-size: 1.32cqw; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.85; }
.q-stages span { white-space: nowrap; }
.q-stages .active { padding: 0.55cqw 1.3cqw; border-radius: 999px; border: 1px solid rgba(255, 250, 244, 0.6); }

.card-dinner { background: radial-gradient(110% 100% at 75% 20%, #3E2417 0%, #22140D 45%, #17100C 75%, #120B08 100%); }
.dinner-viewfinder { position: absolute; right: 5cqw; top: 16cqw; width: 28cqw; height: 22cqw; transform: rotate(3deg); }
.vf-corner { position: absolute; width: 2.2cqw; height: 2.2cqw; border-color: rgba(255, 90, 31, 0.75); border-style: solid; }
.vf-tl { top: 0; left: 0; border-width: 0.28cqw 0 0 0.28cqw; }
.vf-tr { top: 0; right: 0; border-width: 0.28cqw 0.28cqw 0 0; }
.vf-bl { bottom: 0; left: 0; border-width: 0 0 0.28cqw 0.28cqw; }
.vf-br { bottom: 0; right: 0; border-width: 0 0.28cqw 0.28cqw 0; }
.mini-slip { position: absolute; inset: 1.6cqw 2cqw; background: rgba(255, 252, 248, 0.98); color: #140C08; border-radius: 0.9cqw; padding: 2.3cqw 2.5cqw; font-family: var(--mono); font-size: 1.35cqw; line-height: 1.7; box-shadow: 0 1.4cqw 3.2cqw rgba(20, 12, 8, 0.45); }
.mini-slip-title { font-weight: 600; letter-spacing: 0.04em; border-bottom: 1px dashed rgba(20, 12, 8, 0.28); padding-bottom: 0.9cqw; margin-bottom: 1cqw; }
.mini-slip-line { display: flex; justify-content: space-between; gap: 1cqw; opacity: 0.9; }
.dinner-stats { position: absolute; left: 4.4cqw; bottom: 4.4cqw; display: flex; align-items: flex-end; gap: 4cqw; }
.dinner-stat { display: flex; flex-direction: column; gap: 0.9cqw; }
.dinner-stat + .dinner-stat { padding-left: 4cqw; border-left: 1px solid rgba(255, 245, 236, 0.35); }
.dinner-num { font-family: var(--sans); font-weight: 400; font-size: 8.6cqw; line-height: 0.9; letter-spacing: -0.04em; }
.dinner-lbl { font-size: 1.9cqw; opacity: 0.82; }
.dinner-caption { position: absolute; right: 4.4cqw; bottom: 4.6cqw; width: 26cqw; font-size: 2.2cqw; line-height: 1.35; color: rgba(255, 250, 244, 0.9); }

.card-groceries { background: radial-gradient(120% 90% at 20% 110%, #FF6A1F 0%, #FF9344 26%, #F9B87E 50%, #F4CEAA 74%, #EFDEC9 100%); color: #2A1406; }
.card-groceries .q-stages .active { border-color: rgba(42, 20, 6, 0.55); }
.groc-figure { position: absolute; left: 4.4cqw; top: 38%; font-weight: 400; font-size: 11.5cqw; line-height: 0.95; letter-spacing: -0.05em; }
.groc-figure .eur { font-size: 0.45em; vertical-align: top; margin-right: 0.12em; display: inline-block; margin-top: 0.18em; }
.groc-sub { position: absolute; left: 4.4cqw; top: 62%; font-family: var(--mono); font-size: 1.55cqw; letter-spacing: 0.04em; opacity: 0.78; }
.groc-list { position: absolute; right: 4.4cqw; top: 34%; width: 36cqw; }
.groc-row { display: flex; justify-content: space-between; padding: 1.5cqw 0; border-top: 1px solid rgba(42, 20, 6, 0.25); font-size: 2.1cqw; }
.groc-row span:last-child { font-family: var(--mono); font-weight: 500; }
.groc-pill { position: absolute; left: 4.4cqw; bottom: 4.4cqw; background: #2A1406; color: #FCF9F6; padding: 1.4cqw 2.6cqw; border-radius: 999px; font-size: 1.85cqw; font-weight: 500; white-space: nowrap; }

.card-drinks {
  background:
    radial-gradient(circle at 20% 80%, rgba(255, 90, 31, 0.34) 0%, rgba(255, 90, 31, 0.2) 18%, rgba(255, 90, 31, 0.07) 36%, rgba(255, 90, 31, 0) 56%),
    linear-gradient(135deg, #271711 0%, #231510 22%, #1D120E 48%, #180F0C 75%, #140C08 100%);
}
.drinks-kicker { position: absolute; left: 4.4cqw; top: 17%; font-family: var(--mono); font-size: 1.4cqw; letter-spacing: 0.06em; opacity: 0.76; }
.drinks-title { position: absolute; left: 4.4cqw; top: 24%; width: 58cqw; font-family: var(--sans); font-weight: 700; font-size: 4.2cqw; line-height: 1.12; letter-spacing: -0.025em; }
.drinks-stats { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: grid; grid-template-columns: repeat(3, 1fr); gap: 3cqw; }
.drinks-col { border-top: 1px solid rgba(255, 245, 236, 0.3); padding-top: 1.6cqw; display: flex; flex-direction: column; gap: 0.5cqw; }
.drinks-num { font-weight: 400; font-size: 6cqw; line-height: 1; letter-spacing: -0.03em; }
.drinks-lbl { font-size: 1.75cqw; opacity: 0.78; }

.card-trip { background: #1B1311; }
.trip-tiles { position: absolute; left: 4.4cqw; right: 4.4cqw; top: 21%; height: 46%; display: grid; grid-template-columns: 1fr 1fr 1.25fr; gap: 2cqw; }
.trip-tile { border-radius: 1.4cqw; padding: 2.2cqw; display: flex; flex-direction: column; justify-content: space-between; min-width: 0; }
.trip-tile-1 { background: #2B1C16; }
.trip-tile-2 { background: #241915; }
.trip-kicker { font-family: var(--mono); font-size: 1.35cqw; letter-spacing: 0.05em; opacity: 0.76; }
.trip-big { font-weight: 400; font-size: 5.2cqw; letter-spacing: -0.04em; line-height: 1; }
.trip-route { font-family: var(--mono); font-size: 1.35cqw; opacity: 0.7; }
.trip-quote { display: flex; align-items: center; font-family: var(--serif); font-size: 3.2cqw; line-height: 1.18; padding-left: 1.4cqw; min-width: 0; }
.trip-quote .qp-quote { margin: 0; font-style: italic; color: rgba(255, 250, 244, 0.9); hanging-punctuation: first last; text-indent: -0.42em; }
.trip-footer { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: flex; justify-content: space-between; font-size: 1.6cqw; opacity: 0.74; }

.card-brunch {
  background:
    radial-gradient(80% 70% at 85% 30%, rgba(255, 107, 44, 0.28) 0%, rgba(255, 107, 44, 0.16) 24%, rgba(255, 107, 44, 0.05) 48%, rgba(255, 107, 44, 0) 68%),
    #140C08;
}
.brunch-title { position: absolute; left: 4.4cqw; bottom: 4.4cqw; font-family: var(--sans); font-weight: 700; font-size: 6.8cqw; line-height: 1; letter-spacing: -0.03em; }
.brunch-title em { font-style: normal; color: #FF8A4D; }
.brunch-specs { position: absolute; right: 4.4cqw; bottom: 4.4cqw; width: 32cqw; }
.brunch-row { display: flex; justify-content: space-between; padding: 1.4cqw 0; border-top: 1px solid rgba(255, 245, 236, 0.28); font-size: 1.85cqw; }
.brunch-row span:first-child { opacity: 0.72; }

.card-shared { background: #F4ECE6; color: #1A110C; }
.card-shared .q-stages .active { border-color: rgba(26, 17, 12, 0.35); }
.shared-title { position: absolute; left: 4.4cqw; top: 22%; font-family: var(--sans); font-weight: 700; font-size: 5.2cqw; line-height: 1.04; letter-spacing: -0.025em; }
.shared-title em { font-style: normal; color: #C43B0A; }
.shared-grid { position: absolute; left: 4.4cqw; right: 4.4cqw; bottom: 4.4cqw; display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 2cqw; }
.shared-card { display: flex; flex-direction: column; gap: 1.1cqw; min-width: 0; }
.shared-thumb { aspect-ratio: 4 / 3; border-radius: 1.2cqw; background: #FCF9F6; border: 1px solid #E5D9D0; padding: 1.8cqw; display: flex; flex-direction: column; justify-content: center; gap: 1.1cqw; }
.shared-status { font-family: var(--mono); font-size: 1.25cqw; font-weight: 500; color: #5C493E; margin-top: 0.4cqw; }
.shared-bar { height: 0.7cqw; border-radius: 999px; background: #E5D9D0; }
.shared-bar.w1 { width: 78%; background: #D5C8BE; }
.shared-bar.w2 { width: 55%; }
.shared-bar.w3 { width: 66%; }
.shared-kicker { font-family: var(--mono); font-size: 1.25cqw; color: #78655A; letter-spacing: 0.05em; }
.shared-name { font-size: 1.7cqw; line-height: 1.3; font-weight: 500; }

/* Below-the-fold sections aligned strictly to the shared page rail */
.qp-section {
  width: 100%;
  max-width: var(--rail-max);
  margin-inline: auto;
  padding: 88px var(--rail-pad);
  border-top: 1px solid var(--border-subtle);
}
.qp-section-kicker {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--hot-ink);
  margin: 0 0 12px;
}
.qp-section-title {
  font-family: var(--sans);
  font-weight: 700;
  font-size: clamp(28px, 2.6vw, 42px);
  line-height: 1.1;
  letter-spacing: -0.025em;
  margin: 0 0 40px;
  color: var(--ink);
}
.qp-steps-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
}
.qp-steps-grid > *,
.qp-dark-band > *,
.qp-faq-list > * {
  min-width: 0;
}
.qp-step-card {
  position: relative;
  isolation: isolate;
  background: var(--surface);
  border: 1px solid var(--border-subtle);
  border-radius: 20px;
  padding: 28px;
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.qp-step-card::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: 0 14px 30px rgba(var(--shadow-rgb), 0.1);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.qp-step-card:hover {
  transform: translateY(-3px);
}
.qp-step-card:hover::after {
  opacity: 1;
}
.qp-step-num {
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 500;
  color: var(--hot);
  margin-bottom: 14px;
  display: block;
}
.qp-step-card h3 {
  font-family: var(--sans);
  font-weight: 600;
  font-size: 22px;
  margin: 0 0 10px;
  color: var(--ink);
}
.qp-step-card p {
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--body);
  margin: 0;
}
.qp-pullquote {
  margin: 36px 0 0;
  padding: 0;
  font-family: var(--serif);
  font-style: italic;
  font-size: clamp(20px, 1.8vw, 26px);
  line-height: 1.35;
  color: var(--ink);
  hanging-punctuation: first last;
  text-indent: -0.44em;
  max-width: 680px;
}
.qp-pullquote-cite {
  display: block;
  margin-top: 8px;
  font-family: var(--mono);
  font-style: normal;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
  text-indent: 0;
}
.qp-dark-band {
  isolation: isolate;
  background: #140C08;
  color: #FFFDFB;
  border: 1px solid #4D352B;
  border-radius: 24px;
  padding: 52px;
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 40px;
  align-items: center;
}
.qp-dark-band h2 {
  font-family: var(--sans);
  font-weight: 700;
  font-size: clamp(26px, 2.4vw, 38px);
  line-height: 1.12;
  letter-spacing: -0.025em;
  margin: 0 0 16px;
}
.qp-dark-band p {
  color: #F2E7E1;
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
  gap: 12px;
  padding: 14px 0;
  border-top: 1px solid rgba(255, 226, 208, 0.16);
  font-size: 14px;
}
.qp-spec-item span:first-child { color: #B8ABA5; font-family: var(--mono); font-size: 12.5px; }
.qp-faq-list {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
}
.qp-faq-item {
  border-top: 1px solid var(--border-subtle);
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
  width: 100%;
  max-width: var(--rail-max);
  margin-inline: auto;
  padding: 40px var(--rail-pad) 56px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 20px;
  min-width: 0;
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
  font-weight: 500;
  font-size: 13px;
  color: var(--muted);
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: opacity 0.2s ease;
}
.qp-footer-links button:hover { opacity: 0.72; }

@media (max-width: 767px) {
  :root {
    --cw: 84vw;
    --ch: 54vw;
    --gap: 7vw;
    --top: 54svh;
    --rail-pad: 20px;
  }
  .qp-nav { padding: 0 20px; gap: 0; }
  .qp-nav-links, .qp-nav-signin, .qp-pill-web { display: none; }
  .qp-pill-apk { height: 32px; padding: 0 14px; font-size: 12px; }
  .qp-hero { grid-template-columns: 1fr; gap: 14px; padding: 18px 20px 0; }
  .qp-headline { font-size: 34px; }
  .qp-hero-copy { font-size: 14px; max-width: none; }
  .qp-cta-row { margin-top: 14px; gap: 12px 16px; }
  .qp-ocr-stage { margin-top: 32px; gap: 12px; }
  .qp-codes {
    -webkit-mask-image: linear-gradient(
      90deg,
      rgba(0, 0, 0, 0) 0vw,
      rgba(0, 0, 0, 0.05) 5vw,
      rgba(0, 0, 0, 0.22) 10vw,
      rgba(0, 0, 0, 0.5) 15vw,
      rgba(0, 0, 0, 0.78) 20vw,
      rgba(0, 0, 0, 0.95) 25vw,
      rgba(0, 0, 0, 1) 30vw
    );
    mask-image: linear-gradient(
      90deg,
      rgba(0, 0, 0, 0) 0vw,
      rgba(0, 0, 0, 0.05) 5vw,
      rgba(0, 0, 0, 0.22) 10vw,
      rgba(0, 0, 0, 0.5) 15vw,
      rgba(0, 0, 0, 0.78) 20vw,
      rgba(0, 0, 0, 0.95) 25vw,
      rgba(0, 0, 0, 1) 30vw
    );
  }
  .qp-section { padding: 64px 20px; }
  .qp-steps-grid, .qp-dark-band, .qp-faq-list { grid-template-columns: 1fr; }
  .qp-dark-band { padding: 28px 22px; }
  .qp-footer { padding: 32px 20px 44px; }
}
@media (max-width: 767px) and (max-height: 700px) {
  :root { --top: 58svh; }
}
@media (prefers-reduced-motion: reduce) {
  .qp-cta-btn, .qp-cta-btn::after, .qp-pill-apk, .qp-pill-web, .qp-step-card, .qp-step-card::after { transition: none !important; }
}
.qp-headline, .qp-hero-copy, .qp-step-card, .qp-spec-item, .qp-cta-btn, .qp-pill-apk, .qp-pill-web {
  overflow-wrap: anywhere;
  white-space: normal;
  max-width: 100%;
}
.qp-spec-item { flex-wrap: wrap; gap: 8px; }
.qp-cta-btn { height: auto; min-height: 48px; padding-block: 12px; }
@media (max-width: 1150px) { .qp-nav-links { display: none; } }
`;

export const WebLandingScreen: React.FC<WebLandingScreenProps> = ({
  onSignIn,
  onOpenLegal,
}) => {
  const { t, language } = useLanguageStore();
  const { mode, isChristmasActive } = useThemeStore();
  const beltRef = useRef<HTMLDivElement>(null);
  const codesRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const badgeAmtRef = useRef<HTMLSpanElement>(null);
  const badgeSplitRef = useRef<HTMLSpanElement>(null);

  const [apkUrl, setApkUrl] = useState<string>('/api/download-apk');
  const [apkResolved, setApkResolved] = useState<boolean>(false);
  const [isResolvingApk, setIsResolvingApk] = useState<boolean>(false);
  const [apkError, setApkError] = useState<boolean>(false);
  const [versionCaption, setVersionCaption] = useState<string>(() => formatApkVersionCaption());

  // Inject Google Fonts + stylesheet
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const fontLinks = [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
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

    const existingStyle = document.getElementById('quotapay-landing-css');
    if (existingStyle) {
      existingStyle.textContent = LANDING_CSS;
    } else {
      const style = document.createElement('style');
      style.id = 'quotapay-landing-css';
      style.textContent = LANDING_CSS;
      document.head.appendChild(style);
    }

    const activePalette = isChristmasActive ? 'christmas' : 'amber';
    const bg = getThemeColors(mode, activePalette).background;
    const activeAccent = getThemeColors(mode, activePalette).accent;
    document.documentElement.style.backgroundColor = bg;
    document.documentElement.style.height = 'auto';
    document.documentElement.style.overflowX = 'clip';
    document.documentElement.style.overflowY = 'auto';
    document.body.style.backgroundColor = bg;
    document.body.style.height = 'auto';
    document.body.style.overflowX = 'clip';
    document.body.style.overflowY = 'auto';
    syncWebScrollbarVars(activeAccent);
    return () => {
      syncWebScrollbarVars(useThemeStore.getState().colors.accent);
    };
  }, [mode, isChristmasActive]);

  const resolveLatestApkUrl = async (): Promise<{ downloadUrl: string; version?: string } | null> => {
    // 1. Try backend resolver endpoint (supports GitHub Releases + server-side EAS fallback)
    try {
      const apiRes = await fetch('/api/download-apk?format=json', {
        headers: { Accept: 'application/json' },
      });
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (data?.ok && typeof data.downloadUrl === 'string' && data.downloadUrl) {
          return { downloadUrl: data.downloadUrl, version: data.version };
        }
      }
    } catch {
      // Fallback to direct GitHub Releases API for static edge hosting
    }

    // 2. Direct GitHub Releases latest lookup
    try {
      const ghRes = await fetch(GITHUB_RELEASES_LATEST_API, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (ghRes.ok) {
        const release = await ghRes.json();
        const assets = Array.isArray(release?.assets) ? release.assets : [];
        const apkAsset =
          assets.find((a: any) => String(a?.name || '').toLowerCase() === APK_ASSET_FILENAME) ||
          assets.find((a: any) => String(a?.name || '').toLowerCase().endsWith('.apk'));
        if (apkAsset?.browser_download_url) {
          return {
            downloadUrl: apkAsset.browser_download_url,
            version: release?.tag_name || undefined,
          };
        }
      }
    } catch {
      // Handled by caller
    }

    return null;
  };

  const triggerApkDownload = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', APK_ASSET_FILENAME);
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleGetApkClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (isResolvingApk) return;

    setApkError(false);
    if (apkResolved && apkUrl.startsWith('http')) {
      triggerApkDownload(apkUrl);
      return;
    }

    setIsResolvingApk(true);
    try {
      const resolved = await resolveLatestApkUrl();
      if (resolved?.downloadUrl) {
        setApkUrl(resolved.downloadUrl);
        setApkResolved(true);
        if (resolved.version) {
          setVersionCaption(`${resolved.version} · Android`);
        }
        triggerApkDownload(resolved.downloadUrl);
      } else {
        setApkError(true);
      }
    } catch {
      setApkError(true);
    } finally {
      setIsResolvingApk(false);
    }
  };

  // Pre-resolve latest APK build on mount
  useEffect(() => {
    let active = true;
    resolveLatestApkUrl().then((resolved) => {
      if (!active || !resolved?.downloadUrl) return;
      setApkUrl(resolved.downloadUrl);
      setApkResolved(true);
      if (resolved.version) {
        setVersionCaption(`${resolved.version} · Android`);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Belt + 2D Canvas Particle-Dissolve Engine
  useEffect(() => {
    const CARDS = buildCards(t);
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

    function drawFx(x: number, _cut: number, _cardIndex: number, _t: number) {
      if (!ctx) return;
      const hazeW = Math.min(180, x + cw - Lx);
      if (hazeW > 0) {
        const grad = ctx.createLinearGradient(Lx, 0, Lx + 180, 0);
        grad.addColorStop(0, 'rgba(255, 96, 40, 0.24)');
        grad.addColorStop(0.16, 'rgba(255, 96, 40, 0.17)');
        grad.addColorStop(0.35, 'rgba(255, 96, 40, 0.1)');
        grad.addColorStop(0.58, 'rgba(255, 96, 40, 0.045)');
        grad.addColorStop(0.8, 'rgba(255, 96, 40, 0.014)');
        grad.addColorStop(1, 'rgba(255, 96, 40, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(Lx, 70, hazeW, ch);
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
            const mask = `linear-gradient(90deg, rgba(0, 0, 0, 0) ${cut}px, rgba(0, 0, 0, 0.08) ${cut + 5}px, rgba(0, 0, 0, 0.28) ${cut + 10}px, rgba(0, 0, 0, 0.62) ${cut + 16}px, rgba(0, 0, 0, 0.88) ${cut + 21}px, rgba(0, 0, 0, 1) ${cut + 26}px)`;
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
          badgeAmtRef.current.textContent = formatCurrency(displayedEuro, 'EUR');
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
  }, [language, t]);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const rootClassName = isChristmasActive
    ? mode === 'dark'
      ? 'qp-root qp-dark qp-christmas'
      : 'qp-root qp-christmas-light'
    : mode === 'dark'
    ? 'qp-root qp-dark'
    : 'qp-root';
  const christmasPayColor = mode === 'dark' ? '#E8C574' : '#C82D3D';

  return (
    <div className={rootClassName}>
      <main className="qp-stage">
        <nav className="qp-nav" aria-label={t('mainNavigationLabel')}>
          <a className="qp-logo" href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
            <img
              src={isChristmasActive ? '/quota-mark-christmas.png' : '/quota-mark-amber.png'}
              alt="Quota Pay"
              width={28}
              height={28}
              className="qp-logo-img"
            />
            <span>Quota<span style={{ color: isChristmasActive ? christmasPayColor : 'var(--hot)' }}>Pay</span></span>
          </a>

          <div className="qp-nav-links">
            <button type="button" onClick={() => scrollToSection('how-it-works')}>{t('landingHow')}</button>
            <button type="button" onClick={() => scrollToSection('ocr-engine')}>{t('landingOcr')}</button>
            <button type="button" onClick={() => scrollToSection('android-beta')}>Android Beta</button>
            <button type="button" onClick={() => scrollToSection('faq')}>FAQ</button>
          </div>

          <div className="qp-nav-right">
            <button type="button" className="qp-nav-signin" onClick={onSignIn}>{t('authTabSignIn')}</button>
            <button type="button" className="qp-pill-web" onClick={onSignIn}>{t('landingOpen')}</button>
            <a
              className="qp-pill-apk"
              href={apkUrl}
              download={APK_ASSET_FILENAME}
              onClick={handleGetApkClick}
              aria-busy={isResolvingApk}
            >
              {isResolvingApk ? (
                <>
                  <span className="qp-apk-spinner" aria-hidden="true" />
                  <span>{t('landingLoading')}</span>
                </>
              ) : (
                t('landingDownload')
              )}
            </a>
          </div>
        </nav>

        <section className="qp-hero" aria-label="Quota Pay">
          <div>
            <p className="qp-eyebrow">{t('landingOcr')}</p>
            <h1 className="qp-headline">
              {t('landingHero')}<br />
              <em>{t('landingSplit')}</em>
            </h1>
          </div>

          <div className="qp-hero-right">
            <p className="qp-hero-copy">
              {t('landingIntro')}
            </p>
            <div className="qp-cta-row">
              <button type="button" className="qp-cta-btn" onClick={onSignIn}>
                {t('landingStart')}
              </button>
              <div className="qp-apk-unit">
                <a
                  className="qp-cta-secondary"
                  href={apkUrl}
                  download={APK_ASSET_FILENAME}
                  onClick={handleGetApkClick}
                  aria-busy={isResolvingApk}
                >
                  {isResolvingApk ? (
                    <>
                      <span className="qp-apk-spinner" aria-hidden="true" />
                      <span>{t('landingLoading')}</span>
                    </>
                  ) : (
                    <>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      <span>{t('landingOr')}</span>
                    </>
                  )}
                </a>
                {versionCaption ? <span className="qp-version-caption">{versionCaption}</span> : null}
              </div>
            </div>
            {apkError ? (
              <p className="qp-apk-fallback" role="status">
                {t('landingUnavailable')}{' '}
                <a href={GITHUB_RELEASES_PAGE} target="_blank" rel="noopener noreferrer">
                  {t('landingReleases')}
                </a>
                .
              </p>
            ) : null}
          </div>
        </section>

        <div className="qp-ocr-stage">
          <div className="qp-badge" aria-live="polite">
            <span className="qp-badge-label">{t('landingLive')}</span>
            <div className="qp-badge-pill">
              <span className="qp-badge-amt" ref={badgeAmtRef}>€74.00</span>
              <span className="qp-badge-split" ref={badgeSplitRef}>4 · €18.50 {t('eachUnit')}</span>
            </div>
          </div>

          <div className="qp-belt-frame">
            <div className="qp-scan" aria-hidden="true">
              <i />
              <b />
            </div>

            <div className="qp-belt" ref={beltRef}>
              <div className="qp-codes" ref={codesRef} />
              <div className="qp-cards" ref={cardsRef} />
              <canvas className="qp-fx" ref={canvasRef} />
            </div>
          </div>
        </div>
      </main>

      <section id="how-it-works" className="qp-section">
        <p className="qp-section-kicker">{t('landingHow')}</p>
        <h2 className="qp-section-title">{t('landingThree')}</h2>
        <div className="qp-steps-grid">
          <div className="qp-step-card">
            <span className="qp-step-num">01 / {t('landingRead')}</span>
            <h3>{t('landingHero')}</h3>
            <p>{t('landingReadDesc')}</p>
          </div>
          <div className="qp-step-card">
            <span className="qp-step-num">02 / {t('landingSelect')}</span>
            <h3>{t('guestChoosePrompt')}</h3>
            <p>{t('landingSelectDesc')}</p>
          </div>
          <div className="qp-step-card">
            <span className="qp-step-num">03 / {t('landingSend')}</span>
            <h3>{t('shareTableLink')}</h3>
            <p>{t('landingSendDesc')}</p>
          </div>
        </div>
        <blockquote className="qp-pullquote">
          “Four of us split a €74 Trattoria bill — coperto, shared wine, and all — before the espresso cups were cleared.”
          <cite className="qp-pullquote-cite">— Marco R. · Milan group dinner</cite>
        </blockquote>
      </section>

      <section id="ocr-engine" className="qp-section">
        <div className="qp-dark-band">
          <div>
            <p className="qp-section-kicker" style={{ color: 'var(--hot)' }}>{t('landingOcr')}</p>
            <h2>{t('landingReview')}</h2>
            <p>{t('landingReviewDesc')}</p>
          </div>
          <div className="qp-spec-list">
            <div className="qp-spec-item"><span>{t('landingSpeed')}</span><span>{t('landingSpeedVal')}</span></div>
            <div className="qp-spec-item"><span>{t('landingAccuracy')}</span><span>{t('landingVerified')}</span></div>
            <div className="qp-spec-item"><span>{t('landingCharges')}</span><span>{t('landingAuto')}</span></div>
            <div className="qp-spec-item"><span>{t('landingOffline')}</span><span>{t('landingSync')}</span></div>
          </div>
        </div>
      </section>

      <section id="android-beta" className="qp-section">
        <p className="qp-section-kicker">{t('landingBuilds')}</p>
        <h2 className="qp-section-title">{t('landingPlatform')}</h2>
        <div className="qp-cta-row">
          <button type="button" className="qp-cta-btn" onClick={onSignIn}>
            {t('landingStart')}
          </button>
          <div className="qp-apk-unit">
            <a
              className="qp-pill-web"
              style={{ height: 40, padding: '0 22px' }}
              href={apkUrl}
              download={APK_ASSET_FILENAME}
              onClick={handleGetApkClick}
              aria-busy={isResolvingApk}
            >
              {isResolvingApk ? (
                <>
                  <span className="qp-apk-spinner" aria-hidden="true" />
                  <span>{t('landingLoading')}</span>
                </>
              ) : (
                t('landingAndroid')
              )}
            </a>
            {versionCaption ? <span className="qp-version-caption">{versionCaption}</span> : null}
          </div>
        </div>
        {apkError ? (
          <p className="qp-apk-fallback" role="status">
            {t('landingUnavailable')}{' '}
            <a href={GITHUB_RELEASES_PAGE} target="_blank" rel="noopener noreferrer">
              {t('landingReleases')}
            </a>
            .
          </p>
        ) : null}
      </section>

      <section id="faq" className="qp-section">
        <p className="qp-section-kicker">FAQ</p>
        <h2 className="qp-section-title">{t('landingQuestions')}</h2>
        <div className="qp-faq-list">
          <div className="qp-faq-item">
            <h4>{t('landingInstallQ')}</h4>
            <p>{t('landingInstallA')}</p>
          </div>
          <div className="qp-faq-item">
            <h4>{t('landingSplitQ')}</h4>
            <p>{t('landingSplitA')}</p>
          </div>
          <div className="qp-faq-item">
            <h4>{t('landingPrivacyQ')}</h4>
            <p>{t('landingPrivacyA')}</p>
          </div>
        </div>
      </section>

      <footer className="qp-footer">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 15 }}>
          <img
            src={isChristmasActive ? '/quota-mark-christmas.png' : '/quota-mark-amber.png'}
            alt="Quota Pay"
            width={20}
            height={20}
            className="qp-logo-img-sm"
          />
          <span>Quota<span style={{ color: isChristmasActive ? christmasPayColor : 'var(--hot)' }}>Pay</span></span>
        </span>
        <div className="qp-footer-links">
          <button type="button" onClick={() => onOpenLegal('privacy')}>{t('legal_privacy')}</button>
          <button type="button" onClick={() => onOpenLegal('terms')}>{t('legal_terms')}</button>
          <button type="button" onClick={() => onOpenLegal('cookies')}>{t('legal_cookies')}</button>
          <button type="button" onClick={() => onOpenLegal('refunds')}>{t('legal_refunds')}</button>
          <button type="button" onClick={() => onOpenLegal('legal')}>{t('legal_notice')}</button>
        </div>
      </footer>
    </div>
  );
};
