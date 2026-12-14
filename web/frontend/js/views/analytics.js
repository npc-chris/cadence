/**
 * View 4: Analytics & Adherence
 * KPI strip, handcrafted SVG Planned vs. Actual Category Chart,
 * 14-Day Focus Activity SVG Bar Chart, Core vs Flexible split,
 * and Recent Focus Sessions log table with delete.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  categoryPillHtml,
  escapeHtml,
  formatMinutesShort,
  formatRelativeTime,
  getCategory,
  refreshAnalytics,
  showToast,
  state,
} from '../state.js';

function normalizeCategoryMap(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      const slug = item.category_slug || item.slug;
      if (slug) out[slug] = Number(item.hours ?? item.value ?? 0);
    });
  } else if (typeof raw === 'object') {
    Object.entries(raw).forEach(([k, v]) => {
      out[k] = Number(v) || 0;
    });
  }
  return out;
}

function normalizeDaily14d(raw) {
  if (Array.isArray(raw) && raw.length) {
    return raw.map((d) => ({
      date: d.date || d.day || '',
      minutes: Number(d.minutes ?? d.focus_minutes ?? d.value ?? 0),
    }));
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, minutes]) => ({ date, minutes: Number(minutes) || 0 }));
  }
  // Fallback empty 14-day window
  const arr = [];
  for (let i = 13; i >= 0; i--) {
    const dt = new Date();
    dt.setDate(dt.getDate() - i);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    arr.push({ date: `${y}-${m}-${d}`, minutes: 0 });
  }
  return arr;
}

export function renderAnalyticsView(root) {
  const a = state.analytics || {
    planned_hours_by_category: {},
    actual_hours_by_category: {},
    total_planned_hours: 0,
    total_actual_hours: 0,
    adherence_pct: 0,
    current_streak_days: 0,
    focus_sessions_count: 0,
    avg_focus_rating: 0,
    daily_focus_minutes_14d: [],
    flexible_hours: 0,
    core_hours: 0,
  };

  const plannedMap = normalizeCategoryMap(a.planned_hours_by_category);
  const actualMap = normalizeCategoryMap(a.actual_hours_by_category);
  const daily14 = normalizeDaily14d(a.daily_focus_minutes_14d);

  const categoryRows = state.categories
    .map((c) => ({
      slug: c.slug,
      name: c.name,
      planned: plannedMap[c.slug] || 0,
      actual: actualMap[c.slug] || 0,
    }))
    .filter((r) => r.planned > 0 || r.actual > 0)
    .sort((x, y) => y.planned + y.actual - (x.planned + x.actual));

  const coreHours = Number(a.core_hours) || 0;
  const flexHours = Number(a.flexible_hours) || 0;
  const splitTotal = Math.max(0.01, coreHours + flexHours);
  const corePct = Math.round((coreHours / splitTotal) * 100);
  const flexPct = 100 - corePct;

  const totalPlanned = Number(a.total_planned_hours) || 0;
  const totalActual = Number(a.total_actual_hours) || 0;
  const adherence = Math.round(Number(a.adherence_pct) || 0);
  const streak = Number(a.current_streak_days) || 0;
  const avgRating = a.avg_focus_rating ? Number(a.avg_focus_rating).toFixed(1) : '—';

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title"><span class="serif-accent">Analytics</span> &amp; Adherence</h1>
        <p class="page-subtitle">Compare your weekly planned timetable allocation against logged deep-work hours.</p>
      </div>
      <div class="header-actions">
        <button type="button" id="analytics-refresh-btn" class="btn btn-sm">${icon('refresh', 13)} Refresh</button>
      </div>
    </div>

    <!-- 4-Metric KPI Strip -->
    <section class="kpi-strip" aria-label="Key adherence metrics">
      <div class="kpi-cell">
        <span class="kpi-label">Weekly Adherence</span>
        <span class="kpi-value">${adherence}%</span>
        <span class="kpi-sub">Logged vs. planned focus</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Focus Hours Logged</span>
        <span class="kpi-value">${totalActual.toFixed(1)}h</span>
        <span class="kpi-sub">of <span class="tabular-nums">${totalPlanned.toFixed(1)}h</span> planned weekly</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Current Streak</span>
        <span class="kpi-value">${streak}d</span>
        <span class="kpi-sub"><span class="tabular-nums">${a.focus_sessions_count || state.sessions.length}</span> total sessions</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Average Focus Rating</span>
        <span class="kpi-value">${avgRating}<span style="font-size:0.9rem;color:var(--ink-muted);"> / 5</span></span>
        <span class="kpi-sub">Self-rated session depth</span>
      </div>
    </section>

    <!-- Primary Charts Row -->
    <div class="analytics-grid">
      <!-- SVG Planned vs Actual Category Chart -->
      <section class="panel" aria-label="Planned versus actual hours by category">
        <div class="panel-header">
          <h2 class="panel-title">Planned vs. Actual by Category</h2>
          <div style="display:flex;align-items:center;gap:12px;font-size:11.5px;color:var(--ink-muted);">
            <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:6px;border-radius:2px;background:var(--border-strong);display:inline-block;"></span>Planned</span>
            <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:6px;border-radius:2px;background:var(--accent);display:inline-block;"></span>Logged</span>
          </div>
        </div>
        <div class="panel-body">
          <div class="chart-wrap" id="cat-chart-wrap">
            ${renderCategorySvgChart(categoryRows)}
            <div class="chart-tooltip" id="cat-chart-tooltip"></div>
          </div>
        </div>
      </section>

      <!-- Right Column: 14-Day Activity + Core vs Flexible Split -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <section class="panel" aria-label="14-day focus activity">
          <div class="panel-header">
            <h2 class="panel-title">14-Day Focus Activity</h2>
            <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);">${formatMinutesShort(
              daily14.reduce((sum, d) => sum + d.minutes, 0)
            )} total</span>
          </div>
          <div class="panel-body">
            <div class="chart-wrap" id="daily-chart-wrap">
              ${renderDaily14SvgChart(daily14)}
              <div class="chart-tooltip" id="daily-chart-tooltip"></div>
            </div>
          </div>
        </section>

        <section class="panel" aria-label="Core versus flexible schedule split">
          <div class="panel-header">
            <h2 class="panel-title">Core (Mon–Thu) vs. Flex Weekend</h2>
            <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);">${(coreHours + flexHours).toFixed(1)}h / wk</span>
          </div>
          <div class="panel-body">
            <div class="split-bar-track" role="img" aria-label="Core ${corePct} percent, Flexible ${flexPct} percent">
              <div class="split-bar-core" style="width:${corePct}%"></div>
              <div class="split-bar-flex" style="width:${flexPct}%"></div>
            </div>
            <div class="split-legend">
              <span><strong>Core Mon–Thu:</strong> <span class="tabular-nums">${coreHours.toFixed(1)}h (${corePct}%)</span></span>
              <span><strong>Flex Fri–Sun:</strong> <span class="tabular-nums">${flexHours.toFixed(1)}h (${flexPct}%)</span></span>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- Recent Focus Sessions Table -->
    <section class="panel" aria-label="Recent focus sessions">
      <div class="panel-header">
        <h2 class="panel-title">Recent Focus Sessions</h2>
        <span class="tabular-nums" style="font-size:12px;color:var(--ink-muted);">${state.sessions.length} logged</span>
      </div>
      ${
        state.sessions.length
          ? `
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Mode</th>
                <th>Duration</th>
                <th>Rating</th>
                <th>Notes</th>
                <th>Logged</th>
                <th style="width:44px;"></th>
              </tr>
            </thead>
            <tbody>
              ${state.sessions
                .map(
                  (s) => `
                <tr>
                  <td>${categoryPillHtml(s.category_slug)}</td>
                  <td style="text-transform:capitalize;color:var(--ink-secondary);">${escapeHtml(s.mode || 'block')}</td>
                  <td class="tabular-nums">${formatMinutesShort(s.duration_minutes)}</td>
                  <td class="tabular-nums">${s.focus_rating ? `${s.focus_rating} / 5` : '—'}</td>
                  <td style="color:var(--ink-secondary);max-width:300px;">${escapeHtml(s.notes || '—')}</td>
                  <td class="tabular-nums" style="color:var(--ink-muted);white-space:nowrap;">${escapeHtml(formatRelativeTime(s.ended_at || s.started_at))}</td>
                  <td>
                    <button type="button" class="icon-btn icon-btn-subtle" data-del-session="${s.id}" aria-label="Delete session">${icon('trash', 14)}</button>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
          : `
        <div class="empty-state">
          <p class="empty-state-title">No focus sessions logged yet</p>
          <p class="empty-state-text">Run the Deep Work Timer on the Today view and click Complete &amp; Log to build your adherence history.</p>
        </div>
      `
      }
    </section>
  `;

  root.querySelector('#analytics-refresh-btn')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      await refreshAnalytics();
      showToast('Analytics refreshed.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelectorAll('[data-del-session]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.delSession);
      try {
        await api.deleteSession(id);
        await refreshAnalytics();
        showToast('Focus session removed.', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  bindSvgTooltips(root, '#cat-chart-wrap', '#cat-chart-tooltip', '[data-cat-tip]');
  bindSvgTooltips(root, '#daily-chart-wrap', '#daily-chart-tooltip', '[data-day-tip]');
}

function renderCategorySvgChart(rows) {
  if (!rows.length) {
    return `<div class="empty-state"><p class="field-hint" style="margin:0;">No category hours available yet.</p></div>`;
  }
  const rowH = 38;
  const labelW = 132;
  const valW = 88;
  const chartW = 560;
  const barAreaW = chartW - labelW - valW;
  const totalH = rows.length * rowH + 8;
  const maxVal = Math.max(1, ...rows.map((r) => Math.max(r.planned, r.actual)));

  const items = rows
    .map((r, idx) => {
      const y = idx * rowH + 4;
      const plannedW = Math.max(2, (r.planned / maxVal) * barAreaW);
      const actualW = r.actual > 0 ? Math.max(3, (r.actual / maxVal) * barAreaW) : 0;
      const tip = `${r.name}: ${r.actual.toFixed(1)}h logged / ${r.planned.toFixed(1)}h planned`;
      return `
        <g data-cat-tip="${escapeHtml(tip)}" style="cursor:default;">
          <rect x="0" y="${y}" width="${chartW}" height="${rowH - 4}" rx="4" fill="transparent"></rect>
          <text x="0" y="${y + 18}" fill="var(--ink-secondary)" font-size="11.5" font-weight="500">${escapeHtml(
            r.name.length > 18 ? `${r.name.slice(0, 17)}…` : r.name
          )}</text>
          <rect x="${labelW}" y="${y + 5}" width="${barAreaW}" height="9" rx="4" fill="var(--bg-subtle)"></rect>
          <rect x="${labelW}" y="${y + 5}" width="${plannedW.toFixed(1)}" height="9" rx="4" fill="var(--border-strong)"></rect>
          <rect x="${labelW}" y="${y + 17}" width="${barAreaW}" height="9" rx="4" fill="var(--bg-subtle)"></rect>
          ${
            actualW > 0
              ? `<rect x="${labelW}" y="${y + 17}" width="${actualW.toFixed(1)}" height="9" rx="4" fill="var(--cat-${escapeHtml(
                  r.slug
                )}-accent, var(--accent))"></rect>`
              : ''
          }
          <text x="${chartW}" y="${y + 19}" text-anchor="end" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">${r.actual.toFixed(
        1
      )}/${r.planned.toFixed(0)}h</text>
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${chartW} ${totalH}" style="display:block;width:100%;height:auto;" role="img" aria-label="Planned versus actual hours chart">${items}</svg>`;
}

function renderDaily14SvgChart(days) {
  const width = 420;
  const height = 166;
  const padTop = 14;
  const padBottom = 26;
  const plotH = height - padTop - padBottom;
  const maxMins = Math.max(60, ...days.map((d) => d.minutes));
  const step = width / Math.max(1, days.length);
  const barW = Math.max(10, step - 7);

  const bars = days
    .map((d, idx) => {
      const h = d.minutes > 0 ? Math.max(5, (d.minutes / maxMins) * plotH) : 3;
      const x = idx * step + (step - barW) / 2;
      const y = padTop + (plotH - h);
      const shortDate = d.date ? d.date.slice(5) : `D${idx + 1}`;
      const showLabel = idx === 0 || idx === days.length - 1 || (idx % 3 === 0 && idx < days.length - 2);
      const tip = `${d.date}: ${formatMinutesShort(d.minutes)}`;
      return `
        <g data-day-tip="${escapeHtml(tip)}">
          <rect x="${x.toFixed(1)}" y="${padTop}" width="${barW.toFixed(1)}" height="${plotH}" rx="4" fill="var(--bg-subtle)"></rect>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${
        d.minutes > 0 ? 'var(--accent)' : 'var(--border-hairline)'
      }"></rect>
          ${
            showLabel
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="10">${escapeHtml(
                  shortDate
                )}</text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" style="display:block;width:100%;height:auto;" role="img" aria-label="14-day focus minutes bar chart">${bars}</svg>`;
}

function bindSvgTooltips(root, wrapSel, tipSel, attrSel) {
  const wrap = root.querySelector(wrapSel);
  const tip = root.querySelector(tipSel);
  if (!wrap || !tip) return;

  wrap.querySelectorAll(attrSel).forEach((node) => {
    node.addEventListener('mouseenter', () => {
      const text = node.getAttribute(attrSel.slice(1, -1));
      if (!text) return;
      tip.textContent = text;
      tip.classList.add('is-visible');
    });
    node.addEventListener('mousemove', (e) => {
      const rect = wrap.getBoundingClientRect();
      tip.style.left = `${e.clientX - rect.left}px`;
      tip.style.top = `${e.clientY - rect.top - 10}px`;
    });
    node.addEventListener('mouseleave', () => {
      tip.classList.remove('is-visible');
    });
  });
}
