/**
 * View 5: Gemma Studio (Wake-on-Demand AI Control Center)
 * Zero idle footprint control bar, 4 on-demand workspaces (Kitchen Rebalancer,
 * Brain-Dump Capture, Daily/Evening/Weekly Briefing, Schedule-Aware Coach),
 * and Recent AI Runs audit table.
 */

import { api } from '../api.js';
import { openSettingsModal } from '../components/modals.js';
import { icon } from '../icons.js';
import {
  categoryPillHtml,
  escapeHtml,
  formatRelativeTime,
  getBlock,
  getDayMeta,
  getSlotMeta,
  getSlots,
  notify,
  refreshGemmaRuns,
  refreshGemmaStatus,
  refreshTasks,
  showToast,
  state,
} from '../state.js';
import { bindRebalanceDiffActions, renderRebalanceDiff } from './timetable.js';

let studioCaptureState = {
  text: '',
  useLlm: false,
  result: null,
};

let studioBriefState = {
  kind: 'morning',
  useLlm: false,
};

let studioChatUseLlm = false;

export function renderGemmaView(root) {
  const gs = state.gemmaStatus;
  const s = state.settings;
  const activeTab = state.gemmaActiveTab || 'rebalance';

  const statusLabel = gs?.status_label || 'sleeping';
  const statusHuman =
    statusLabel === 'loaded'
      ? 'Loaded in memory'
      : statusLabel === 'cloud_ready'
      ? 'Cloud ready (0 MB local)'
      : statusLabel === 'offline'
      ? 'Offline — Local Fallback active'
      : 'Sleeping · 0 MB';

  const modelChoices = [
    s.model,
    ...(gs?.gemma_models || []),
    ...(gs?.available_models || []),
  ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title"><span class="serif-accent">Gemma</span> Studio</h1>
        <p class="page-subtitle">Wake-on-demand schedule intelligence. Zero background polling; models unload immediately on policy.</p>
      </div>
      <div class="header-actions">
        <button type="button" id="gs-open-settings" class="btn btn-sm">${icon('sliders', 13)} Provider Settings</button>
      </div>
    </div>

    <!-- Wake-on-Demand Control Panel -->
    <section class="panel gemma-control-bar" aria-label="Gemma wake-on-demand controls">
      <div class="gemma-status-readout">
        <div class="gemma-status-line">
          <span class="status-dot status-${escapeHtml(statusLabel)}"></span>
          <span>${escapeHtml(statusHuman)}</span>
        </div>
        <span class="field-hint">${escapeHtml(
          gs?.message || 'Click Check Status to query Ollama without loading weights.'
        )}</span>
      </div>

      <div class="field">
        <label class="field-label" for="gs-model-select">Active Model</label>
        <select id="gs-model-select" class="select select-sm" style="width:100%;">
          ${modelChoices
            .map((m) => `<option value="${escapeHtml(m)}" ${m === s.model ? 'selected' : ''}>${escapeHtml(m)}</option>`)
            .join('')}
        </select>
      </div>

      <div class="field">
        <label class="field-label" for="gs-keepalive-select">Keep-Alive Policy</label>
        <select id="gs-keepalive-select" class="select select-sm" style="width:100%;">
          <option value="0" ${String(s.keep_alive) === '0' ? 'selected' : ''}>0 — Unload Immediately</option>
          <option value="2m" ${s.keep_alive === '2m' ? 'selected' : ''}>2m — Unload after 2m</option>
          <option value="5m" ${s.keep_alive === '5m' ? 'selected' : ''}>5m — Unload after 5m</option>
        </select>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="gs-check-status" class="btn btn-sm">${icon('refresh', 13)} Check Status</button>
        <button type="button" id="gs-unload-now" class="btn btn-sm">${icon('power', 13)} Unload Model Now</button>
      </div>
    </section>

    <!-- 4 On-Demand Workspaces -->
    <section class="panel">
      <div class="gemma-tabs" role="tablist" aria-label="Gemma workspaces">
        <button type="button" class="gemma-tab ${activeTab === 'rebalance' ? 'is-active' : ''}" data-gs-tab="rebalance">Kitchen &amp; Schedule Rebalancer</button>
        <button type="button" class="gemma-tab ${activeTab === 'capture' ? 'is-active' : ''}" data-gs-tab="capture">Brain-Dump Capture</button>
        <button type="button" class="gemma-tab ${activeTab === 'briefing' ? 'is-active' : ''}" data-gs-tab="briefing">Daily / Weekly Briefing</button>
        <button type="button" class="gemma-tab ${activeTab === 'chat' ? 'is-active' : ''}" data-gs-tab="chat">Schedule-Aware Coach</button>
      </div>

      <div class="panel-body" id="gs-tab-body">
        ${
          activeTab === 'rebalance'
            ? renderRebalanceTab()
            : activeTab === 'capture'
            ? renderCaptureTab()
            : activeTab === 'briefing'
            ? renderBriefingTab()
            : renderChatTab()
        }
      </div>
    </section>

    <!-- Recent AI Runs Log -->
    <section class="panel" aria-label="Recent AI runs">
      <div class="panel-header">
        <h2 class="panel-title">Recent AI Runs</h2>
        <button type="button" id="gs-refresh-runs" class="btn btn-xs btn-ghost">${icon('refresh', 12)} Refresh</button>
      </div>
      ${
        state.gemmaRuns.length
          ? `
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>Engine</th>
                <th>Model</th>
                <th>Latency</th>
                <th>Summary</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              ${state.gemmaRuns
                .slice(0, 15)
                .map(
                  (r) => `
                <tr>
                  <td style="font-weight:600;text-transform:capitalize;">${escapeHtml(r.action)}</td>
                  <td>
                    <span class="priority-badge ${r.used_llm ? 'priority-medium' : 'priority-low'}">
                      ${r.used_llm ? 'Gemma LLM' : 'Local Fallback'}
                    </span>
                  </td>
                  <td class="tabular-nums" style="color:var(--ink-secondary);">${escapeHtml(r.model || '—')}</td>
                  <td class="tabular-nums">${r.latency_ms ?? 0} ms</td>
                  <td style="color:var(--ink-secondary);max-width:340px;">${escapeHtml(r.summary || '—')}</td>
                  <td class="tabular-nums" style="color:var(--ink-muted);white-space:nowrap;">${escapeHtml(formatRelativeTime(r.created_at))}</td>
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
          <p class="empty-state-title">No runs recorded yet</p>
          <p class="empty-state-text">Trigger any workspace above to see engine latency and Gemma vs. local fallback provenance.</p>
        </div>
      `
      }
    </section>
  `;

  // Control bar bindings
  root.querySelector('#gs-open-settings')?.addEventListener('click', () => openSettingsModal());

  root.querySelector('#gs-model-select')?.addEventListener('change', async (e) => {
    try {
      state.settings = await api.putSettings({ ...state.settings, model: e.target.value });
      showToast(`Active model set to ${state.settings.model}.`, 'success');
      notify('settings');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelector('#gs-keepalive-select')?.addEventListener('change', async (e) => {
    try {
      state.settings = await api.putSettings({ ...state.settings, keep_alive: e.target.value });
      showToast(`Keep-alive policy updated to "${state.settings.keep_alive}".`, 'success');
      notify('settings');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelector('#gs-check-status')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    const st = await refreshGemmaStatus(false);
    showToast(st.message || `Status: ${st.status_label}`, st.reachable ? 'success' : 'error');
    btn.disabled = false;
  });

  root.querySelector('#gs-unload-now')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const res = await api.gemmaUnload();
      await refreshGemmaStatus(true);
      showToast(res.message || 'Unloaded Gemma from memory.', res.unloaded ? 'success' : 'info');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelector('#gs-refresh-runs')?.addEventListener('click', () => refreshGemmaRuns());

  // Tab switchers
  root.querySelectorAll('[data-gs-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.gemmaActiveTab = tab.dataset.gsTab;
      notify('ui');
    });
  });

  // Bind active tab workspace
  if (activeTab === 'rebalance') bindRebalanceTab(root);
  else if (activeTab === 'capture') bindCaptureTab(root);
  else if (activeTab === 'briefing') bindBriefingTab(root);
  else bindChatTab(root);
}

// ============================================================================
// Tab 1: Kitchen & Schedule Rebalancer
// ============================================================================

function renderRebalanceTab() {
  const draft = state.rebalanceDraft;
  const slots = getSlots();
  const kitchenDayIndices =
    Array.isArray(state.settings.kitchen_days) && state.settings.kitchen_days.length
      ? state.settings.kitchen_days
      : [4, 5, 6];
  const kitchenDays = kitchenDayIndices.slice(0, 3).map((i) => getDayMeta(i));
  const isSelected = (d, s) => draft.kitchenWindows.some((w) => w.day_of_week === d && w.slot_index === s);

  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="today-grid" style="grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px;">
        <div style="display:flex;flex-direction:column;gap:8px;">
          <span class="field-label">Weekend Kitchen Duty Slots (${draft.kitchenWindows.length} selected)</span>
          <div class="kitchen-picker-grid">
            <div></div>
            ${kitchenDays.map((d) => `<div class="kitchen-picker-head">${d.short}</div>`).join('')}
            ${slots
              .map(
                (slot) => `
              <div class="tabular-nums" style="font-size:10.5px;color:var(--ink-muted);display:flex;align-items:center;">${escapeHtml(slot.label)}</div>
              ${kitchenDays
                .map((d) => {
                  const blk = getBlock(d.index, slot.slot_index);
                  const sel = isSelected(d.index, slot.slot_index);
                  return `<button type="button" class="kitchen-slot-btn ${sel ? 'is-selected' : ''}" data-gs-kwin="${d.index}:${slot.slot_index}">${
                    sel ? 'Kitchen' : escapeHtml(blk?.label || 'Slot')
                  }</button>`;
                })
                .join('')}
            `
              )
              .join('')}
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="field">
            <label class="field-label" for="gs-reb-instr">Rebalance Instructions</label>
            <textarea id="gs-reb-instr" class="textarea" rows="4" placeholder="e.g. Helping in the kitchen Saturday 12–4pm and Sunday 2–5pm. Protect my FYP and DFN Dev Mode hours by shifting them into evening buffers.">${escapeHtml(
              draft.instruction || ''
            )}</textarea>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <label class="toggle-switch">
              <input type="checkbox" id="gs-reb-llm" ${draft.useLlm ? 'checked' : ''} />
              <span>Wake Gemma</span>
            </label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input type="file" id="gs-import-file-input" accept=".pdf,.docx,.xlsx,.xls,.csv,.tsv,.txt" hidden />
              <button type="button" id="gs-import-file-btn" class="btn btn-sm">${icon('upload', 13)} Import File (PDF/Word/Excel/CSV)</button>
              <button type="button" id="gs-reb-undo" class="btn btn-sm">${icon('undo', 13)} Undo Last Apply</button>
              <button type="button" id="gs-reb-run" class="btn btn-sm btn-primary">${icon('sparkles', 13)} Preview Plan</button>
            </div>
          </div>
          <div id="gs-reb-status"></div>
        </div>
      </div>

      <div id="gs-reb-diff">${renderRebalanceDiff(draft.result)}</div>
    </div>
  `;
}

function bindRebalanceTab(root) {
  const draft = state.rebalanceDraft;
  root.querySelectorAll('[data-gs-kwin]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [d, s] = btn.dataset.gsKwin.split(':').map(Number);
      const idx = draft.kitchenWindows.findIndex((w) => w.day_of_week === d && w.slot_index === s);
      if (idx >= 0) draft.kitchenWindows.splice(idx, 1);
      else draft.kitchenWindows.push({ day_of_week: d, slot_index: s });
      notify('ui');
    });
  });

  root.querySelector('#gs-reb-instr')?.addEventListener('input', (e) => {
    draft.instruction = e.target.value;
  });

  root.querySelector('#gs-reb-llm')?.addEventListener('change', (e) => {
    draft.useLlm = e.target.checked;
  });

  const gsImportInput = root.querySelector('#gs-import-file-input');
  root.querySelector('#gs-import-file-btn')?.addEventListener('click', () => gsImportInput?.click());
  gsImportInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = root.querySelector('#gs-reb-status');
    const btn = root.querySelector('#gs-import-file-btn');
    if (btn) btn.disabled = true;
    if (statusEl) {
      statusEl.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>Importing ${escapeHtml(file.name)}…</span></div>`;
    }
    try {
      draft.result = await api.gemmaImportTimetable(file, draft.useLlm);
      if (statusEl) statusEl.innerHTML = '';
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      if (statusEl) statusEl.innerHTML = '';
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
      if (btn) btn.disabled = false;
    }
  });

  root.querySelector('#gs-reb-undo')?.addEventListener('click', async () => {
    try {
      const res = await api.undoBlocks();
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      notify('blocks');
      showToast('Reverted last timetable change.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelector('#gs-reb-run')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const statusEl = root.querySelector('#gs-reb-status');
    const instr =
      draft.instruction.trim() ||
      (draft.kitchenWindows.length ? `Mark ${draft.kitchenWindows.length} weekend slots for Kitchen Duty and rebalance.` : '');
    if (!instr && !draft.kitchenWindows.length) {
      showToast('Select weekend slots or describe the change first.', 'error');
      return;
    }
    btn.disabled = true;
    statusEl.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
      draft.useLlm ? 'Waking Gemma to compute rebalance diff…' : 'Running local schedule rebalancer…'
    }</span></div>`;
    try {
      draft.result = await api.gemmaRebalance(instr, draft.kitchenWindows, draft.useLlm);
      statusEl.innerHTML = '';
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      statusEl.innerHTML = '';
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });

  bindRebalanceDiffActions(root, draft);
}

// ============================================================================
// Tab 2: Brain-Dump Capture & Auto-Slotter
// ============================================================================

function renderCaptureTab() {
  const res = studioCaptureState.result;
  const tasks = Array.isArray(res?.proposed_tasks) ? res.proposed_tasks : [];

  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="field">
        <label class="field-label" for="gs-cap-text">Brain-Dump Everything On Your Mind</label>
        <textarea id="gs-cap-text" class="textarea" rows="4" placeholder="Paste messy notes, lecture deadlines, DFN sprint items, competition prep, or FYP chapters…">${escapeHtml(
          studioCaptureState.text
        )}</textarea>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <label class="toggle-switch">
          <input type="checkbox" id="gs-cap-llm" ${studioCaptureState.useLlm ? 'checked' : ''} />
          <span>Wake Gemma for semantic parsing &amp; slotting</span>
        </label>
        <button type="button" id="gs-cap-run" class="btn btn-primary btn-sm">${icon('sparkles', 13)} Extract &amp; Auto-Slot Tasks</button>
      </div>
      <div id="gs-cap-status"></div>
      ${
        res
          ? `
        <div class="proposed-list">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(res.summary || `${tasks.length} Proposed Tasks`)}</strong>
            <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);">${
              res.used_llm ? escapeHtml(res.model || 'Gemma') : 'Fast Local'
            } · ${res.latency_ms ?? 0} ms</span>
          </div>
          ${tasks
            .map((t, i) => {
              const slotStr =
                t.scheduled_day !== null && t.scheduled_day !== undefined && t.scheduled_slot !== null && t.scheduled_slot !== undefined
                  ? `${getDayMeta(t.scheduled_day).short} · ${getSlotMeta(t.scheduled_slot).label}`
                  : 'Backlog';
              return `
                <label class="proposed-item">
                  <input type="checkbox" data-gs-cap-idx="${i}" checked />
                  <div class="proposed-item-body">
                    <span class="proposed-item-title">${escapeHtml(t.title)}</span>
                    <div class="proposed-item-meta">
                      ${categoryPillHtml(t.category_slug)}
                      <span class="priority-badge priority-${escapeHtml(t.priority || 'medium')}">${escapeHtml(t.priority || 'medium')}</span>
                      <span class="tabular-nums">${t.estimate_minutes || 60}m</span>
                      <span>${escapeHtml(slotStr)}</span>
                      ${t.due_date ? `<span class="tabular-nums">Due ${escapeHtml(t.due_date)}</span>` : ''}
                    </div>
                    ${t.reason ? `<span class="field-hint">${escapeHtml(t.reason)}</span>` : ''}
                  </div>
                </label>
              `;
            })
            .join('')}
          ${
            tasks.length
              ? `<div style="display:flex;justify-content:flex-end;margin-top:6px;">
                  <button type="button" id="gs-cap-commit" class="btn btn-accent btn-sm">${icon('check', 13)} Create Selected Tasks</button>
                </div>`
              : ''
          }
        </div>
      `
          : ''
      }
    </div>
  `;
}

function bindCaptureTab(root) {
  root.querySelector('#gs-cap-text')?.addEventListener('input', (e) => {
    studioCaptureState.text = e.target.value;
  });
  root.querySelector('#gs-cap-llm')?.addEventListener('change', (e) => {
    studioCaptureState.useLlm = e.target.checked;
  });

  root.querySelector('#gs-cap-run')?.addEventListener('click', async (ev) => {
    if (!studioCaptureState.text.trim()) {
      showToast('Paste some notes or tasks first.', 'error');
      return;
    }
    const btn = ev.currentTarget;
    const statusEl = root.querySelector('#gs-cap-status');
    btn.disabled = true;
    statusEl.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
      studioCaptureState.useLlm ? 'Waking Gemma to parse brain dump…' : 'Parsing locally…'
    }</span></div>`;
    try {
      studioCaptureState.result = await api.gemmaCapture(studioCaptureState.text, studioCaptureState.useLlm);
      statusEl.innerHTML = '';
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      statusEl.innerHTML = '';
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });

  root.querySelector('#gs-cap-commit')?.addEventListener('click', async (ev) => {
    const tasks = studioCaptureState.result?.proposed_tasks || [];
    const picked = [...root.querySelectorAll('input[data-gs-cap-idx]:checked')].map(
      (cb) => tasks[Number(cb.dataset.gsCapIdx)]
    );
    if (!picked.length) return;
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      for (const item of picked) {
        await api.createTask({
          title: item.title,
          description: item.reason || '',
          category_slug: item.category_slug || 'study',
          status: 'todo',
          priority: item.priority || 'medium',
          estimate_minutes: item.estimate_minutes || 60,
          due_date: item.due_date || null,
          scheduled_day: item.scheduled_day ?? null,
          scheduled_slot: item.scheduled_slot ?? null,
          subtasks: [],
        });
      }
      studioCaptureState.result = null;
      studioCaptureState.text = '';
      await refreshTasks();
      showToast(`Created ${picked.length} tasks.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}

// ============================================================================
// Tab 3: Daily / Evening / Weekly Briefing
// ============================================================================

function renderBriefingTab() {
  const brief = state.lastBriefing;
  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div class="segmented" role="tablist">
          ${['morning', 'evening', 'weekly']
            .map(
              (k) =>
                `<button type="button" class="segmented-btn ${studioBriefState.kind === k ? 'is-active' : ''}" data-gs-brief-kind="${k}" style="text-transform:capitalize;">${k}</button>`
            )
            .join('')}
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <label class="toggle-switch">
            <input type="checkbox" id="gs-brief-llm" ${studioBriefState.useLlm ? 'checked' : ''} />
            <span>Wake Gemma</span>
          </label>
          <button type="button" id="gs-brief-run" class="btn btn-primary btn-sm">${icon('sparkles', 13)} Generate Brief</button>
        </div>
      </div>

      <div id="gs-brief-status"></div>

      ${
        brief
          ? `
        <div class="brief-output">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <h3 style="margin:0;font-size:15px;">${escapeHtml(brief.title || 'Briefing')}</h3>
            <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);">${
              brief.used_llm ? escapeHtml(brief.model || 'Gemma') : 'Fast Offline'
            } · ${brief.latency_ms ?? 0} ms</span>
          </div>
          <p style="margin:0;color:var(--ink-secondary);max-width:72ch;">${escapeHtml(brief.summary || '')}</p>
          <div class="form-grid-3">
            <div>
              <p class="brief-subhead">Top Priorities</p>
              <ul class="brief-list">${(brief.priorities || []).map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
            </div>
            <div>
              <p class="brief-subhead">Warnings &amp; Risks</p>
              <ul class="brief-list">${(brief.warnings || []).map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
            </div>
            <div>
              <p class="brief-subhead">Micro-Adjustments</p>
              <ul class="brief-list">${(brief.micro_adjustments || []).map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>
            </div>
          </div>
        </div>
      `
          : `<div class="empty-state"><p class="empty-state-title">No briefing generated yet</p><p class="empty-state-text">Pick Morning, Evening, or Weekly above to synthesize your timetable, active tasks, and adherence stats.</p></div>`
      }
    </div>
  `;
}

function bindBriefingTab(root) {
  root.querySelectorAll('[data-gs-brief-kind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      studioBriefState.kind = btn.dataset.gsBriefKind;
      notify('ui');
    });
  });

  root.querySelector('#gs-brief-llm')?.addEventListener('change', (e) => {
    studioBriefState.useLlm = e.target.checked;
  });

  root.querySelector('#gs-brief-run')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const statusEl = root.querySelector('#gs-brief-status');
    btn.disabled = true;
    statusEl.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
      studioBriefState.useLlm
        ? `Waking Gemma for ${studioBriefState.kind} briefing…`
        : `Generating offline ${studioBriefState.kind} briefing…`
    }</span></div>`;
    try {
      state.lastBriefing = await api.gemmaBriefing(studioBriefState.kind, studioBriefState.useLlm);
      statusEl.innerHTML = '';
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      statusEl.innerHTML = '';
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}

// ============================================================================
// Tab 4: Schedule-Aware Gemma Coach
// ============================================================================

function renderChatTab() {
  const history = state.gemmaChatHistory;
  const starters = [
    'How should I structure my DFN Dev Mode vs FYP blocks this week?',
    'I have kitchen duty Saturday 12–4pm — what should shift?',
    'Which overdue or high-priority tasks need a slot today?',
  ];

  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <label class="toggle-switch">
          <input type="checkbox" id="gs-chat-llm" ${studioChatUseLlm ? 'checked' : ''} />
          <span>Use Gemma (stays sleeping until you send a message)</span>
        </label>
        ${
          history.length
            ? `<button type="button" id="gs-chat-clear" class="btn btn-xs btn-ghost">Clear thread</button>`
            : ''
        }
      </div>

      <div class="chat-thread" id="gs-chat-thread">
        ${
          history.length
            ? history
                .map((m, idx) => {
                  const changes = Array.isArray(m.proposed_changes) ? m.proposed_changes : [];
                  const tasks = Array.isArray(m.proposed_tasks) ? m.proposed_tasks : [];
                  return `
                    <div class="chat-msg ${m.role === 'user' ? 'chat-msg-user' : 'chat-msg-assistant'}">
                      <div style="white-space:pre-wrap;">${escapeHtml(m.content)}</div>
                      ${
                        m.meta
                          ? `<span class="chat-msg-meta tabular-nums">${escapeHtml(m.meta)}</span>`
                          : ''
                      }
                      ${
                        changes.length
                          ? `
                        <div class="chat-action-box">
                          <span class="field-label">${changes.length} Proposed Timetable Change${changes.length === 1 ? '' : 's'}</span>
                          <ul class="brief-list">
                            ${changes
                              .map(
                                (c) =>
                                  `<li>${getDayMeta(c.day_of_week).short} ${escapeHtml(getSlotMeta(c.slot_index).label)}: ${escapeHtml(
                                    c.new_label || c.label
                                  )}</li>`
                              )
                              .join('')}
                          </ul>
                          <div>
                            <button type="button" class="btn btn-xs btn-accent" data-chat-apply-changes="${idx}">
                              ${icon('check', 12)} Apply Proposed Schedule Changes
                            </button>
                          </div>
                        </div>
                      `
                          : ''
                      }
                      ${
                        tasks.length
                          ? `
                        <div class="chat-action-box">
                          <span class="field-label">${tasks.length} Proposed Task${tasks.length === 1 ? '' : 's'}</span>
                          <ul class="brief-list">
                            ${tasks.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('')}
                          </ul>
                          <div>
                            <button type="button" class="btn btn-xs btn-accent" data-chat-add-tasks="${idx}">
                              ${icon('plus', 12)} Add Proposed Tasks
                            </button>
                          </div>
                        </div>
                      `
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')
            : `
          <div class="empty-state" style="margin:auto;">
            <p class="empty-state-title">Schedule-Aware Coach is sleeping</p>
            <p class="empty-state-text">Ask about your timetable, kitchen trade-offs, or task load. Gemma only wakes on your message.</p>
          </div>
        `
        }
      </div>

      ${
        !history.length
          ? `<div class="starter-chips">
              ${starters
                .map((s) => `<button type="button" class="starter-chip" data-starter="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
                .join('')}
            </div>`
          : ''
      }

      <div id="gs-chat-status"></div>

      <div class="chat-composer">
        <textarea id="gs-chat-input" class="textarea" rows="2" placeholder="Ask Cadence Coach about your week… (Enter to send, Shift+Enter for newline)"></textarea>
        <button type="button" id="gs-chat-send" class="btn btn-primary" style="height:44px;">
          ${icon('send', 14)} Send
        </button>
      </div>
    </div>
  `;
}

function bindChatTab(root) {
  const thread = root.querySelector('#gs-chat-thread');
  if (thread) thread.scrollTop = thread.scrollHeight;

  root.querySelector('#gs-chat-llm')?.addEventListener('change', (e) => {
    studioChatUseLlm = e.target.checked;
  });

  root.querySelector('#gs-chat-clear')?.addEventListener('click', () => {
    state.gemmaChatHistory = [];
    notify('ui');
  });

  const input = root.querySelector('#gs-chat-input');
  const sendBtn = root.querySelector('#gs-chat-send');
  const statusEl = root.querySelector('#gs-chat-status');

  const sendMessage = async (textOverride = null) => {
    const text = (textOverride ?? input.value).trim();
    if (!text) return;
    const priorHistory = state.gemmaChatHistory.map((m) => ({ role: m.role, content: m.content }));
    state.gemmaChatHistory.push({ role: 'user', content: text });
    if (input) input.value = '';
    notify('ui');

    const freshStatus = document.querySelector('#gs-chat-status');
    const freshSend = document.querySelector('#gs-chat-send');
    if (freshSend) freshSend.disabled = true;
    if (freshStatus) {
      freshStatus.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
        studioChatUseLlm ? 'Waking Gemma for schedule-aware reply…' : 'Composing fast offline coach response…'
      }</span></div>`;
    }

    try {
      const res = await api.gemmaChat(text, priorHistory, studioChatUseLlm);
      state.gemmaChatHistory.push({
        role: 'assistant',
        content: res.reply || 'Done.',
        meta: `${res.used_llm ? res.model || 'Gemma' : 'Fast Offline'} · ${res.latency_ms ?? 0} ms`,
        proposed_changes: res.proposed_changes || [],
        proposed_tasks: res.proposed_tasks || [],
      });
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      state.gemmaChatHistory.push({
        role: 'assistant',
        content: `Error: ${err.message}`,
      });
      showToast(err.message, 'error');
      notify('ui');
    }
  };

  sendBtn?.addEventListener('click', () => sendMessage());
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  root.querySelectorAll('[data-starter]').forEach((chip) => {
    chip.addEventListener('click', () => sendMessage(chip.dataset.starter));
  });

  root.querySelectorAll('[data-chat-apply-changes]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msg = state.gemmaChatHistory[Number(btn.dataset.chatApplyChanges)];
      const changes = msg?.proposed_changes || [];
      if (!changes.length) return;
      btn.disabled = true;
      try {
        const mapped = changes.map((c) => ({
          day_of_week: c.day_of_week,
          slot_index: c.slot_index,
          label: c.new_label || c.label,
          category_slug: c.new_category_slug || c.category_slug || 'study',
          notes: c.notes || c.reason || '',
          is_kitchen_override: Boolean(c.is_kitchen_override),
        }));
        const res = await api.bulkApplyBlocks(mapped, 'Gemma Coach Schedule Update');
        if (Array.isArray(res.blocks)) state.blocks = res.blocks;
        notify('blocks');
        showToast(`Applied ${mapped.length} schedule change(s). Undo available on Timetable.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });

  root.querySelectorAll('[data-chat-add-tasks]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msg = state.gemmaChatHistory[Number(btn.dataset.chatAddTasks)];
      const tasks = msg?.proposed_tasks || [];
      if (!tasks.length) return;
      btn.disabled = true;
      try {
        for (const item of tasks) {
          await api.createTask({
            title: item.title,
            description: item.reason || '',
            category_slug: item.category_slug || 'study',
            status: 'todo',
            priority: item.priority || 'medium',
            estimate_minutes: item.estimate_minutes || 60,
            due_date: item.due_date || null,
            scheduled_day: item.scheduled_day ?? null,
            scheduled_slot: item.scheduled_slot ?? null,
            subtasks: [],
          });
        }
        await refreshTasks();
        showToast(`Added ${tasks.length} task(s) from Coach.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}
