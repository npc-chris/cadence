/**
 * Cadence Application Bootstrapper & Global Shell Controller.
 */

import {
  closeModal,
  initToasts,
  isModalOpen,
  openQuickCaptureModal,
  openSettingsModal,
} from './components/modals.js';
import { hydrateIcons, icon } from './icons.js';
import {
  escapeHtml,
  formatClock,
  getDayMeta,
  getTimerDisplaySeconds,
  getTodayDayOfWeek,
  loadBootstrap,
  notify,
  onTimerTick,
  pauseTimer,
  refreshAnalytics,
  refreshGemmaRuns,
  refreshGemmaStatus,
  showToast,
  startTimer,
  state,
  subscribe,
  toggleTheme,
} from './state.js';
import { renderAnalyticsView } from './views/analytics.js';
import { renderGemmaView } from './views/gemma.js';
import { renderTasksView } from './views/tasks.js';
import { renderTimetableView } from './views/timetable.js';
import { renderTodayView, updateTodayTimerDom } from './views/today.js';

const VIEW_KEYS = ['today', 'timetable', 'tasks', 'analytics', 'gemma'];

function navigate(view) {
  if (!VIEW_KEYS.includes(view)) return;
  state.activeView = view;
  if (view === 'analytics') {
    refreshAnalytics().catch(() => {});
  } else if (view === 'gemma') {
    refreshGemmaRuns().catch(() => {});
  }
  notify('view');
  document.getElementById('main-content')?.focus({ preventScroll: true });
}

function updateLiveClock() {
  const now = new Date();
  const dayEl = document.getElementById('sidebar-day-label');
  const clockEl = document.getElementById('sidebar-clock');
  if (dayEl) dayEl.textContent = getDayMeta(getTodayDayOfWeek(now)).full;
  if (clockEl) {
    clockEl.textContent = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
}

function syncShellChrome() {
  // Active nav buttons (desktop & mobile)
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === state.activeView);
  });

  // Open tasks count badge
  const badge = document.getElementById('nav-tasks-count');
  if (badge) {
    const openCount = state.tasks.filter((t) => t.status !== 'done').length;
    badge.textContent = String(openCount);
    badge.hidden = openCount === 0;
  }

  // Theme icons
  const themeGlyph = icon(state.theme === 'dark' ? 'sun' : 'moon', 15);
  const desktopThemeIcon = document.getElementById('theme-toggle-icon');
  const mobileThemeBtn = document.getElementById('mobile-theme-btn');
  const mobileSettingsBtn = document.getElementById('mobile-settings-btn');
  if (desktopThemeIcon) desktopThemeIcon.innerHTML = themeGlyph;
  if (mobileThemeBtn) mobileThemeBtn.innerHTML = themeGlyph;
  if (mobileSettingsBtn) mobileSettingsBtn.innerHTML = icon('sliders', 17);

  // Gemma Status Pill (passive display — never polls!)
  const gs = state.gemmaStatus;
  const dot = document.getElementById('gemma-pill-dot');
  const stateText = document.getElementById('gemma-pill-state');
  if (dot && stateText) {
    const label = gs?.status_label || 'sleeping';
    dot.className = `status-dot status-${label}`;
    if (!gs) {
      stateText.textContent = 'Checking…';
    } else if (label === 'loaded') {
      stateText.textContent = 'Ready · Loaded';
    } else if (label === 'cloud_ready') {
      stateText.textContent = 'Ready · Cloud';
    } else if (label === 'offline') {
      stateText.textContent = 'Offline · Fallback';
    } else {
      stateText.textContent = 'Sleeping · 0 MB';
    }
  }

  // Sidebar Mini Timer Widget (shown when timer is active & user is browsing another view)
  syncMiniTimerWidget();
}

function syncMiniTimerWidget() {
  const widget = document.getElementById('sidebar-timer-widget');
  if (!widget) return;
  const t = state.timer;
  const show = (t.running || t.elapsedSeconds > 0) && state.activeView !== 'today';
  widget.hidden = !show;
  if (!show) return;

  const labelEl = document.getElementById('mini-timer-label');
  const clockEl = document.getElementById('mini-timer-clock');
  const toggleBtn = document.getElementById('mini-timer-toggle');
  if (labelEl) labelEl.textContent = t.activeLabel || 'Focus Session';
  if (clockEl) clockEl.textContent = formatClock(getTimerDisplaySeconds());
  if (toggleBtn) toggleBtn.innerHTML = icon(t.running ? 'pause' : 'play', 12);
}

function renderActiveView() {
  const root = document.getElementById('view-root');
  if (!root || !state.ready) return;

  const ctx = { navigate };
  switch (state.activeView) {
    case 'timetable':
      renderTimetableView(root, ctx);
      break;
    case 'tasks':
      renderTasksView(root, ctx);
      break;
    case 'analytics':
      renderAnalyticsView(root, ctx);
      break;
    case 'gemma':
      renderGemmaView(root, ctx);
      break;
    case 'today':
    default:
      renderTodayView(root, ctx);
      break;
  }
}

function bindShellEvents() {
  // Navigation
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });

  document.getElementById('brand-home-btn')?.addEventListener('click', () => navigate('today'));

  // Sidebar collapse
  const shell = document.getElementById('app-shell');
  try {
    if (localStorage.getItem('cadence_sidebar_collapsed') === '1') {
      shell?.classList.add('is-collapsed');
    }
  } catch {
    // ignore
  }
  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    const collapsed = shell?.classList.toggle('is-collapsed');
    try {
      localStorage.setItem('cadence_sidebar_collapsed', collapsed ? '1' : '0');
    } catch {
      // ignore
    }
  });

  // Quick Capture & Settings & Theme
  document.getElementById('quick-capture-trigger')?.addEventListener('click', () => openQuickCaptureModal());
  document.getElementById('mobile-capture-btn')?.addEventListener('click', () => openQuickCaptureModal());
  document.getElementById('settings-open-btn')?.addEventListener('click', () => openSettingsModal());
  document.getElementById('mobile-settings-btn')?.addEventListener('click', () => openSettingsModal());
  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => toggleTheme());
  document.getElementById('mobile-theme-btn')?.addEventListener('click', () => toggleTheme());

  document.getElementById('gemma-status-pill')?.addEventListener('click', () => navigate('gemma'));

  // Mini timer actions
  document.getElementById('mini-timer-toggle')?.addEventListener('click', () => {
    if (state.timer.running) pauseTimer();
    else startTimer();
  });
  document.getElementById('mini-timer-open')?.addEventListener('click', () => navigate('today'));

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isModalOpen()) {
      e.preventDefault();
      closeModal();
      return;
    }

    const tag = (e.target?.tagName || '').toLowerCase();
    const isTyping =
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      Boolean(e.target?.isContentEditable);

    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      openQuickCaptureModal();
      return;
    }

    if (['1', '2', '3', '4', '5'].includes(e.key) && !isModalOpen()) {
      e.preventDefault();
      navigate(VIEW_KEYS[Number(e.key) - 1]);
    }
  });
}

async function init() {
  initToasts();
  hydrateIcons(document);
  bindShellEvents();
  updateLiveClock();
  window.setInterval(updateLiveClock, 30000);

  // Re-render on store updates
  subscribe((reason) => {
    syncShellChrome();
    if (reason !== 'theme' || state.activeView === 'analytics') {
      renderActiveView();
    }
  });

  // Lightweight 1-second timer DOM update without full view re-render
  onTimerTick(() => {
    syncMiniTimerWidget();
    if (state.activeView === 'today') {
      updateTodayTimerDom(document.getElementById('view-root'));
    }
  });

  syncShellChrome();

  try {
    await loadBootstrap();
    // Single non-blocking Gemma status check on initial load (no polling loop)
    refreshGemmaStatus(true);
  } catch (err) {
    const root = document.getElementById('view-root');
    if (root) {
      root.innerHTML = `
        <section class="panel empty-state" style="margin-top:40px;">
          <p class="empty-state-title">Unable to connect to Cadence API</p>
          <p class="empty-state-text">${escapeHtml(err.message)}</p>
          <button type="button" id="retry-boot-btn" class="btn btn-primary btn-sm" style="margin-top:8px;">Retry Connection</button>
        </section>
      `;
      root.querySelector('#retry-boot-btn')?.addEventListener('click', () => window.location.reload());
    }
    showToast(err.message, 'error', 6000);
  }
}

init();
