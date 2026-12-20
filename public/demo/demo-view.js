// Demo-only views. Everything here is sample content: the entry point (demo.js)
// passes fixtures in as arguments, so this module imports no data itself.
import { escapeHtml } from '../shared/format.js';
import { renderBoard } from '../shared/board.js';
import { buildDemoBoardModel } from './demo-board.js';
import {
  BRAND_NAME,
  icon,
  brandLink,
  statusDot,
  actionButton,
  optionsHtml,
  siteHeader,
  navLinks,
  tvShell,
} from '../shared/ui.js';

/**
 * @typedef {Object} DemoSettings
 * @property {string} name
 * @property {string} store
 * @property {number} goal  euros per week
 * @property {boolean} showTraffic
 * @property {boolean} showAttention
 * @property {boolean} showOrders
 * @property {'light'|'dark'} theme
 * @property {'sample'|'simulated'} connection
 *
 * @typedef {Object} DemoData
 * @property {{label: string, revenue: number, orders: number}[]} days
 * @property {{id: string, product: string, amount: number, country: string, time: string, status: string}[]} orders
 * @property {{id: string, title: string, description: string, action: string, tone: string}[]} attention
 */

const demoBrand = () => brandLink({ href: '#/', label: `${BRAND_NAME} home` });

function prototypeNotice() {
  return `<div class="prototype-notice">${statusDot('amber')} Interactive prototype <span class="notice-divider">/</span> Sample data only. No store is connected.</div>`;
}

function demoHeader(activePage = '') {
  if (!activePage) {
    return siteHeader({
      brandHtml: demoBrand(),
      navHtml: `<a href="#/dashboard">Explore the demo</a>
        ${actionButton({ action: 'source', label: 'About the source', className: 'text-button desktop-only' })}`,
      trailingHtml: `<a class="button small secondary" href="#/setup">Create your board ${icon('arrow')}</a>`,
    });
  }
  const links = [
    { href: '#/dashboard', label: 'Overview', current: activePage === 'dashboard' },
    { href: '#/connections', label: 'Connections', current: activePage === 'connections' },
    { href: '#/settings', label: 'Settings', current: activePage === 'settings' },
  ];
  return siteHeader({
    brandHtml: demoBrand(),
    navHtml: navLinks(links),
    trailingHtml: `<span class="sample-badge">${statusDot('amber')} Demo workspace</span>`,
  });
}

function demoFooter() {
  return `<footer class="site-footer">
    <span>Shopify sales and orders on your TV.</span>
    <div>
      ${actionButton({ action: 'source', label: 'Project notes' })}
      <button class="text-button" data-action="support">${icon('heart')} Support the project</button>
      <span class="footer-prototype">Prototype 0.1</span>
    </div>
  </footer>`;
}

function pageFrame(activePage, mainHtml) {
  return `${demoHeader(activePage)}${prototypeNotice()}${mainHtml}${demoFooter()}`;
}

function checkbox(name, label, checked) {
  return `<label class="checkbox-row"><input type="checkbox" name="${escapeHtml(name)}" ${checked ? 'checked' : ''}><span>${escapeHtml(label)}</span></label>`;
}

const PRINCIPLES = [
  {
    number: '01 / SALES',
    title: 'How are sales this week?',
    text: 'Compare sales with last week and see which days were busiest.',
  },
  {
    number: '02 / ORDERS',
    title: 'What still needs packing?',
    text: 'See the latest orders and how long they’ve been waiting, without putting customer names on the TV.',
  },
  {
    number: '03 / TV',
    title: 'How do I get it on the wall?',
    text: 'Open Selloview in the TV browser and enter the code on your phone or laptop. The board updates automatically.',
  },
];

function renderPrinciples() {
  const articles = PRINCIPLES.map(
    (principle) => `<article>
        <span class="principle-number">${escapeHtml(principle.number)}</span>
        <h2>${escapeHtml(principle.title)}</h2>
        <p>${escapeHtml(principle.text)}</p>
      </article>`,
  );
  return `<section class="principles" aria-label="Why ${BRAND_NAME}">
      ${articles.join('\n      ')}
    </section>`;
}

/** @param {{data: DemoData, settings: DemoSettings, period: string, connectionError: boolean}} state */
export function renderHome(state) {
  const previewModel = buildDemoBoardModel({ ...state, period: 'week', connectionError: false });
  return `${demoHeader()}${prototypeNotice()}
  <main id="main" class="landing" tabindex="-1">
    <section class="hero">
      <div>
        <span class="eyebrow"><span class="tiny-line"></span> SELLOVIEW DEMO</span>
        <h1>Your Shopify sales,<br>on your TV<span class="heading-dot">.</span></h1>
      </div>
      <div class="hero-copy">
        <p>See how much you've sold, what just came in and which orders need attention without picking up your phone.</p>
        <div class="hero-actions">
          <a class="button primary" href="#/setup">Create your board ${icon('arrow')}</a>
          <a class="quiet-link" href="#/dashboard">Take a look first</a>
        </div>
        <div class="hero-note">No account or Shopify store needed.</div>
      </div>
    </section>
    <section class="preview-frame" aria-label="Sample business dashboard">
      <div class="preview-topline">
        <div><span></span><span></span><span></span></div>
        <span>Sunday Supply / Overview</span>
        <a href="#/dashboard">Explore this board ${icon('arrow')}</a>
      </div>
      ${renderBoard(previewModel, { preview: true })}
    </section>
    ${renderPrinciples()}
    <section class="project-strip">
      <div>
        <h2>Run Selloview on your own server</h2>
        <p>The code and setup instructions are on GitHub. This demo uses a fictional store.</p>
      </div>
      ${actionButton({ action: 'source', label: 'About the project', iconName: 'arrow', className: 'button secondary' })}
    </section>
  </main>${demoFooter()}`;
}

const SETUP_STEPS = ['Your store', 'Permissions', 'Your board'];

function renderStepIndicator(currentStep) {
  const stepsHtml = SETUP_STEPS.map((label, index) => {
    const stepNumber = index + 1;
    let stateClass = '';
    if (currentStep === stepNumber) stateClass = 'current';
    else if (currentStep > stepNumber) stateClass = 'complete';
    const ariaCurrent = currentStep === stepNumber ? ' aria-current="step"' : '';
    const marker = currentStep > stepNumber ? icon('check') : `0${stepNumber}`;
    return `<li class="${stateClass}"${ariaCurrent}><span>${marker}</span>${label}</li>`;
  }).join('');
  return `<ol class="steps" aria-label="Setup progress">${stepsHtml}</ol>`;
}

function renderStoreStep(storeText) {
  return `<span class="eyebrow">START WITH THE BASICS</span>
    <h1>Which store do you want to use?</h1>
    <p class="setup-description">Try the setup with a sample store. This demo won’t connect to Shopify.</p>
    <form id="store-form">
      <label for="store-domain">Shopify store address</label>
      <input id="store-domain" name="store" type="text" autocomplete="off" placeholder="your-store.myshopify.com" value="${escapeHtml(storeText)}" aria-describedby="store-hint store-error" required maxlength="80">
      <p id="store-hint" class="field-hint">Use your .myshopify.com address, not your custom domain.</p>
      <p id="store-error" class="field-error" aria-live="polite"></p>
      <button class="button primary full-width" type="submit">Continue ${icon('arrow')}</button>
      ${actionButton({ action: 'sample-store', label: 'Use the sample store instead', className: 'text-button centered' })}
    </form>
    <div class="setup-disclosure">${icon('bag')}<p><strong>This is a practice run.</strong> The address stays in your browser. No request is sent to Shopify.</p></div>`;
}

function renderPermissionsStep(storeText) {
  return `<span class="eyebrow">A READ-ONLY CONNECTION</span>
    <h1>What can Selloview read?</h1>
    <p class="setup-description">In the real product, Shopify would ask you to approve access to <strong>${escapeHtml(storeText)}</strong>.</p>
    <div class="permission-box">
      <div class="permission-heading">${icon('bag')}<strong>${BRAND_NAME} would like to read</strong></div>
      <ul>
        <li>${icon('check')} Orders and sales information</li>
        <li>${icon('check')} Products and available inventory</li>
        <li>${icon('check')} Fulfillment status</li>
      </ul>
      <p>Selloview can’t change anything in your store.</p>
    </div>
    <div class="inline-notice">${statusDot('amber')} Simulated authorisation, not a Shopify login.</div>
    ${actionButton({ action: 'approve', label: 'Approve sample connection', iconName: 'arrow', className: 'button primary full-width' })}
    <button class="text-button centered" data-action="back-setup">${icon('arrow', 'reverse')} Back to store details</button>`;
}

function renderBoardDetailsStep(settings) {
  return `<span class="eyebrow">SAMPLE DASHBOARD</span>
    <h1>What goes on your TV?</h1>
    <p class="setup-description">Name your board and try a weekly goal with the sample sales figures.</p>
    <form id="board-form">
      <label for="board-name">Business name</label>
      <input id="board-name" name="name" maxlength="60" value="${escapeHtml(settings.name)}" required>
      <label for="board-goal">Weekly sales goal <span class="muted">(EUR)</span></label>
      <input id="board-goal" name="goal" type="number" min="1" max="100000000" step="1" value="${escapeHtml(settings.goal)}" required>
      <fieldset class="widget-options">
        <legend>Also show on my board</legend>
        ${checkbox('attention', 'Things that need attention', true)}
        ${checkbox('orders', 'Recent orders', true)}
        ${checkbox('traffic', 'Optional traffic connection', false)}
      </fieldset>
      <button class="button primary full-width" type="submit">Open my sample board ${icon('arrow')}</button>
      <p class="field-hint centered-text">You can change these choices in Settings.</p>
    </form>
    <button class="text-button centered" data-action="back-setup">${icon('arrow', 'reverse')} Back to permissions</button>`;
}

/** @param {{step: 1|2|3, storeText: string, settings: DemoSettings}} state */
export function renderSetup({ step, storeText, settings }) {
  const stepRenderers = {
    1: () => renderStoreStep(storeText),
    2: () => renderPermissionsStep(storeText),
    3: () => renderBoardDetailsStep(settings),
  };
  const contentHtml = stepRenderers[step]();
  // Setup sits inside the sample workspace, so it keeps the same header as its other pages.
  return `${demoHeader('setup')}${prototypeNotice()}
  <main id="main" class="setup-layout" tabindex="-1">
    <aside class="setup-sidebar">
      ${renderStepIndicator(step)}
      <div class="setup-side-note">
        <div class="drawn-board"><span></span><span></span><span></span><span></span></div>
        <h2>Less noise.<br>More perspective.</h2>
        <p>Your first board starts with Shopify. Everything else can wait.</p>
        <a href="#/dashboard" class="quiet-link">Skip setup and explore ${icon('arrow')}</a>
      </div>
    </aside>
    <section class="setup-content">${contentHtml}</section>
  </main>${demoFooter()}`;
}

/** @param {{data: DemoData, settings: DemoSettings, period: string, connectionError: boolean, tv?: boolean}} state */
export function renderDashboard(state) {
  const model = buildDemoBoardModel(state);
  if (state.tv) {
    const controlsHtml = `<span class="sample-badge">Demo · Sample data</span>
        <button class="text-button" data-action="fullscreen">${icon('screen')} Full screen</button>
        <a href="#/dashboard" class="text-button">${icon('close')} Exit TV mode</a>`;
    return tvShell({
      brandHtml: demoBrand(),
      controlsHtml,
      dark: state.settings.theme === 'dark',
      boardHtml: renderBoard(model, { tv: true }),
    });
  }
  const trafficNote = state.settings.showTraffic
    ? `<div class="traffic-note">${icon('link')}<div><strong>Traffic not connected</strong></div><a href="#/connections" class="text-button">View connections ${icon('arrow')}</a></div>`
    : '';
  const toolsAction = state.connectionError
    ? actionButton({ action: 'restore', label: 'Restore sample connection', iconName: 'arrow' })
    : actionButton({ action: 'offline', label: 'Preview a connection issue', iconName: 'arrow' });
  return pageFrame(
    'dashboard',
    `<main id="main" class="workspace" tabindex="-1">
    ${renderBoard(model, { detailsHtml: trafficNote })}
    <div class="demo-tools"><span>Explore the less perfect moments, too.</span>${toolsAction}</div>
  </main>`,
  );
}

/** @param {{settings: DemoSettings}} state */
export function renderConnections({ settings }) {
  const badge = settings.connection === 'simulated' ? 'Simulated connection' : 'Sample workspace';
  return pageFrame(
    'connections',
    `<main id="main" class="settings-layout" tabindex="-1">
    <div class="page-heading">
      <span class="eyebrow">DEMO WORKSPACE</span>
      <h1>Connections</h1>
      <p>See where the sample figures come from.</p>
    </div>
    <section class="connection-card">
      <div class="connection-icon shopify-icon">${icon('bag')}</div>
      <div class="connection-content">
        <div class="connection-title"><h2>Shopify</h2><span class="sample-badge">${badge}</span></div>
        <p>Sales, orders, inventory, and fulfillment.</p>
        <span class="connection-domain">${escapeHtml(settings.store)}</span>
        <div class="connection-scope">Read-only · No real token stored · Sample figures only</div>
      </div>
      <a class="button secondary small" href="#/setup">Try connection setup ${icon('arrow')}</a>
    </section>
    <section class="connection-card">
      <div class="connection-icon analytics-icon"><span></span><span></span><span></span></div>
      <div class="connection-content">
        <div class="connection-title"><h2>Google Analytics</h2><span class="outline-badge">Optional · not connected</span></div>
        <p>Traffic trends and active users, alongside your store.</p>
        <div class="connection-scope">Planned integration. Not available in this prototype.</div>
      </div>
      ${actionButton({ action: 'analytics', label: 'How it would work', iconName: 'arrow', className: 'button small secondary' })}
    </section>
    <div class="connection-principle">
      ${icon('link')}
      <div>
        <h3>A connection is a responsibility.</h3>
        <p>The connected product will request the minimum access it needs. Your TV gets the overview, never your store credentials.</p>
      </div>
    </div>
    <a href="#/dashboard" class="quiet-link">${icon('arrow', 'reverse')} Back to the overview</a>
  </main>`,
  );
}

const DEMO_THEME_OPTIONS = [
  { value: 'light', label: 'Light · paper and ink' },
  { value: 'dark', label: 'Dark · after hours' },
];

/** @param {{settings: DemoSettings}} state */
export function renderSettings({ settings }) {
  return pageFrame(
    'settings',
    `<main id="main" class="settings-layout" tabindex="-1">
    <div class="page-heading">
      <span class="eyebrow">DEMO WORKSPACE</span>
      <h1>Board settings</h1>
      <p>Choose what to show on the sample dashboard.</p>
    </div>
    <form id="settings-form" class="settings-form">
      <section class="settings-section">
        <div><h2>The basics</h2><p>Saved in this browser only.</p></div>
        <div class="settings-fields">
          <label for="settings-name">Business name</label>
          <input id="settings-name" name="name" value="${escapeHtml(settings.name)}" required maxlength="60">
          <label for="settings-goal">Weekly sales goal <span class="muted">(EUR)</span></label>
          <input id="settings-goal" name="goal" type="number" min="1" max="100000000" step="1" value="${escapeHtml(settings.goal)}" required>
          <p class="field-hint">Sample amounts use EUR. No currency conversion is performed.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>On your board</h2><p>Useful, not crowded.</p></div>
        <div class="settings-fields">
          ${checkbox('attention', 'Things that need attention', settings.showAttention)}
          ${checkbox('orders', 'Recent orders', settings.showOrders)}
          ${checkbox('traffic', 'Optional traffic connection', settings.showTraffic)}
        </div>
      </section>
      <section class="settings-section">
        <div><h2>The screen</h2><p>A comfortable view from across the room.</p></div>
        <div class="settings-fields">
          <label for="theme">TV appearance</label>
          <select id="theme" name="theme">${optionsHtml(DEMO_THEME_OPTIONS, settings.theme)}</select>
          <p class="field-hint">Applies in TV mode. The website stays light.</p>
        </div>
      </section>
      <div class="settings-actions">
        <button class="button primary" type="submit">Save changes ${icon('check')}</button>
        <a class="quiet-link" href="#/dashboard">Back to overview</a>
      </div>
    </form>
  </main>`,
  );
}
