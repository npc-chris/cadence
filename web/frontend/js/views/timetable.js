/**
 * View 2: Interactive Weekly Timetable
 * 7x12 grid, Mon-Thu Core vs Fri-Sun Flex/Kitchen, Click-to-Edit Slide-Over,
 * HTML5 Drag-and-Drop Swap, Kitchen Duty Quick-Rebalancer Drawer with Diff + Apply + Undo,
 * Presets, Export .ics, Copy Markdown, Reset Default.
 */

import { api } from '../api.js';
import { openBlockEditorModal, openSavePresetModal } from '../components/modals.js';
import { icon } from '../icons.js';
import {
  DAYS,
  categoryPillHtml,
  escapeHtml,
  getBlock,
  getCurrentSlotInfo,
  getDayMeta,
  getSlotMeta,
  getSlots,
  getTodayDayOfWeek,
  notify,
  refreshGemmaRuns,
  showToast,
  state,
} from '../state.js';

let draggedBlockId = null;

export function renderTimetableView(root, { navigate }) {
  const slots = getSlots();
  const todayIdx = getTodayDayOfWeek();
  const nowInfo = getCurrentSlotInfo();
  const draft = state.rebalanceDraft;
  const importDraft = state.importDraft;
  const allOpen =
    state.blocks.length > 0 &&
    state.blocks.every((b) => b.label === 'Open' && b.category_slug === 'personal');
  const balancedPreset = state.presets.find((p) => p.name === 'Balanced Focus Template');
  const kitchenDayIndices =
    Array.isArray(state.settings.kitchen_days) && state.settings.kitchen_days.length
      ? state.settings.kitchen_days
      : [4, 5, 6];
  const kitchenDays = kitchenDayIndices.slice(0, 3).map((i) => getDayMeta(i));

  const isWindowSelected = (dayIdx, slotIdx) =>
    draft.kitchenWindows.some((w) => w.day_of_week === dayIdx && w.slot_index === slotIdx);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title"><span class="serif-accent">Weekly</span> Timetable</h1>
        <p class="page-subtitle">Drag any block onto another to swap, or click a slot to edit details and assigned tasks.</p>
      </div>
      <div class="header-actions">
        <button type="button" id="tt-toggle-rebalancer" class="btn ${state.timetableRebalancerOpen ? 'btn-accent' : 'btn-primary'}">
          ${icon('utensils', 14)}
          <span>Kitchen Rebalancer</span>
        </button>
        <button type="button" id="tt-undo-btn" class="btn">${icon('undo', 14)} Undo</button>
      </div>
    </div>

    <!-- Toolbar -->
    <div class="timetable-toolbar">
      <div class="toolbar-group">
        <select id="tt-preset-select" class="select select-sm" aria-label="Select timetable preset">
          <option value="">Load preset…</option>
          ${state.presets
            .map(
              (p) =>
                `<option value="${p.id}" ${
                  state.activePreset && (state.activePreset.id === p.id || state.activePreset === p.name) ? 'selected' : ''
                }>${escapeHtml(p.name)}${p.is_builtin ? '' : ' (Custom)'}</option>`
            )
            .join('')}
        </select>
        <button type="button" id="tt-apply-preset-btn" class="btn btn-sm">Apply</button>
        <button type="button" id="tt-save-preset-btn" class="btn btn-sm">${icon('bookmark', 13)} Save Preset</button>
        <button type="button" id="tt-delete-preset-btn" class="btn btn-sm btn-ghost" title="Delete selected custom preset" hidden>${icon('trash', 13)}</button>
      </div>

      <div class="toolbar-group">
        <input type="file" id="tt-import-file-input" accept=".pdf,.docx,.xlsx,.xls,.csv,.tsv,.txt" hidden />
        <button type="button" id="tt-import-file-btn" class="btn btn-sm">${icon('upload', 13)} Import File (PDF/Word/Excel/CSV)</button>
        <button type="button" id="tt-export-ics" class="btn btn-sm">${icon('download', 13)} Export .ics</button>
        <button type="button" id="tt-copy-md" class="btn btn-sm">${icon('copy', 13)} Copy Markdown</button>
        <button type="button" id="tt-reset-default" class="btn btn-sm btn-ghost">${icon('rotate-ccw', 13)} Reset Default</button>
      </div>
    </div>

    ${
      allOpen
        ? `
      <section class="panel" style="margin-bottom:14px;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;" aria-label="Timetable onboarding">
        <div>
          <strong style="font-size:14px;">Your week is a clean canvas</strong>
          <p class="field-hint" style="margin:3px 0 0;">Import an existing schedule (PDF, Word, Excel, or CSV), load the Balanced Focus Template, or click any slot to start.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="tt-onboard-import" class="btn btn-sm btn-primary">${icon('upload', 13)} Import File</button>
          ${
            balancedPreset
              ? `<button type="button" id="tt-onboard-template" class="btn btn-sm">${icon('sparkles', 13)} Load Balanced Focus Template</button>`
              : ''
          }
        </div>
      </section>
    `
        : ''
    }

    ${
      importDraft.result
        ? `
      <section class="rebalancer-drawer" id="tt-import-diff-area" aria-label="Imported timetable preview">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <h2 class="panel-title">Document Import Preview${importDraft.result.filename ? ` — ${escapeHtml(importDraft.result.filename)}` : ''}</h2>
          <button type="button" id="tt-import-dismiss" class="icon-btn icon-btn-subtle" aria-label="Dismiss import preview">${icon('x', 16)}</button>
        </div>
        ${renderRebalanceDiff(importDraft.result)}
      </section>
    `
        : ''
    }

    <!-- Toggleable Kitchen Duty Quick-Rebalancer Drawer -->
    ${
      state.timetableRebalancerOpen
        ? `
      <section class="rebalancer-drawer" aria-label="Kitchen duty quick rebalancer">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <h2 class="panel-title">Kitchen Duty Quick-Rebalancer</h2>
            <p class="field-hint" style="margin:2px 0 0;">Select flexible weekend slots where you’ll be in the kitchen or describe your constraints in plain text. Cadence protects displaced Study/FYP/DFN work.</p>
          </div>
          <button type="button" id="reb-close-btn" class="icon-btn icon-btn-subtle" aria-label="Close rebalancer">${icon('x', 16)}</button>
        </div>

        <div class="today-grid" style="grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px;">
          <div style="display:flex;flex-direction:column;gap:8px;">
            <span class="field-label">Click weekend slots to mark Kitchen Duty (${draft.kitchenWindows.length} selected)</span>
            <div class="kitchen-picker-grid">
              <div></div>
              ${kitchenDays.map((d) => `<div class="kitchen-picker-head">${d.short}</div>`).join('')}
              ${slots
                .map((slot) => {
                  return `
                    <div class="tabular-nums" style="font-size:10.5px;color:var(--ink-muted);display:flex;align-items:center;">${escapeHtml(slot.label)}</div>
                    ${kitchenDays
                      .map((d) => {
                        const blk = getBlock(d.index, slot.slot_index);
                        const selected = isWindowSelected(d.index, slot.slot_index);
                        return `<button type="button" class="kitchen-slot-btn ${selected ? 'is-selected' : ''}" data-kwin="${d.index}:${slot.slot_index}" title="${escapeHtml(blk?.label || '')}">${
                          selected ? 'Kitchen' : escapeHtml(blk?.label || 'Slot')
                        }</button>`;
                      })
                      .join('')}
                  `;
                })
                .join('')}
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="field">
              <label class="field-label" for="reb-instruction">Natural-language constraint (optional)</label>
              <textarea id="reb-instruction" class="textarea" rows="3" placeholder="e.g. Helping in kitchen Fri 2-5pm and Sat 12-4pm, please preserve my FYP and Study hours">${escapeHtml(
                draft.instruction || ''
              )}</textarea>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <label class="toggle-switch">
                <input type="checkbox" id="reb-use-llm" ${draft.useLlm ? 'checked' : ''} />
                <span>Wake Gemma for smart rebalance</span>
              </label>
              <div style="display:flex;gap:8px;">
                <button type="button" id="reb-clear-btn" class="btn btn-sm btn-ghost">Clear</button>
                <button type="button" id="reb-preview-btn" class="btn btn-sm btn-primary">
                  ${icon('sparkles', 13)} Preview Rebalance
                </button>
              </div>
            </div>

            <div id="reb-status-area"></div>
          </div>
        </div>

        <div id="reb-diff-area">
          ${renderRebalanceDiff(draft.result)}
        </div>
      </section>
    `
        : ''
    }

    <!-- 7x12 Weekly Timetable Grid -->
    <div class="timetable-scroll">
      <table class="timetable-grid" aria-label="Weekly timetable">
        <thead>
          <tr>
            <th class="col-time">Time</th>
            ${DAYS.map(
              (d) => `
              <th class="${d.index === todayIdx ? 'day-head-today' : ''}">
                <div class="day-head-inner">
                  <span>${d.short}${d.index === todayIdx ? ' · Today' : ''}</span>
                  ${d.flex ? `<span class="flex-day-chip">Flex · Kitchen</span>` : ''}
                </div>
              </th>
            `
            ).join('')}
          </tr>
        </thead>
        <tbody>
          ${slots
            .map(
              (slot) => `
            <tr>
              <td class="time-cell">
                <span>${escapeHtml(slot.label)}</span>
                <span class="time-cell-dur">${slot.duration_minutes}m</span>
              </td>
              ${DAYS.map((d) => {
                const blk = getBlock(d.index, slot.slot_index);
                const taskCount = state.tasks.filter(
                  (t) => t.scheduled_day === d.index && t.scheduled_slot === slot.slot_index && t.status !== 'done'
                ).length;
                const isNow = d.index === todayIdx && nowInfo.state === 'active' && nowInfo.slotIndex === slot.slot_index;
                if (!blk) {
                  return `<td class="${d.flex ? 'is-flex-col' : ''}"></td>`;
                }
                return `
                  <td class="${d.flex ? 'is-flex-col' : ''}">
                    <button
                      type="button"
                      class="slot-card cat-${escapeHtml(blk.category_slug)}${isNow ? ' is-now-cell' : ''}"
                      draggable="true"
                      data-block-id="${blk.id}"
                      title="${escapeHtml(blk.label)}${blk.notes ? ` — ${escapeHtml(blk.notes)}` : ''}"
                    >
                      <span class="slot-card-label">${escapeHtml(blk.label)}</span>
                      <span class="slot-card-foot">
                        <span class="slot-badge-mini">${blk.is_kitchen_override ? 'Kitchen' : ''}</span>
                        ${
                          taskCount > 0
                            ? `<span class="slot-badge-mini">${icon('check-square', 10)} ${taskCount}</span>`
                            : ''
                        }
                      </span>
                    </button>
                  </td>
                `;
              }).join('')}
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  // Toolbar bindings
  root.querySelector('#tt-toggle-rebalancer')?.addEventListener('click', () => {
    state.timetableRebalancerOpen = !state.timetableRebalancerOpen;
    notify('ui');
  });

  root.querySelector('#tt-undo-btn')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const res = await api.undoBlocks();
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      notify('blocks');
      showToast(res.reason ? `Undid: ${res.reason}` : 'Restored previous timetable snapshot.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  const presetSelect = root.querySelector('#tt-preset-select');
  const deletePresetBtn = root.querySelector('#tt-delete-preset-btn');
  const syncDeleteVisibility = () => {
    const selected = state.presets.find((p) => String(p.id) === String(presetSelect?.value));
    if (deletePresetBtn) deletePresetBtn.hidden = !(selected && !selected.is_builtin);
  };
  syncDeleteVisibility();
  presetSelect?.addEventListener('change', syncDeleteVisibility);

  root.querySelector('#tt-apply-preset-btn')?.addEventListener('click', async () => {
    const id = presetSelect?.value;
    if (!id) {
      showToast('Choose a preset from the dropdown first.', 'error');
      return;
    }
    try {
      const res = await api.applyPreset(id);
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      state.activePreset = state.presets.find((p) => String(p.id) === String(id)) || null;
      notify('blocks');
      showToast('Preset applied (previous state saved for Undo).', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  root.querySelector('#tt-save-preset-btn')?.addEventListener('click', () => openSavePresetModal());

  deletePresetBtn?.addEventListener('click', async () => {
    const id = presetSelect?.value;
    if (!id) return;
    try {
      await api.deletePreset(id);
      state.presets = await api.getPresets();
      notify('presets');
      showToast('Custom preset deleted.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const importInput = root.querySelector('#tt-import-file-input');
  const triggerImport = () => importInput?.click();
  root.querySelector('#tt-import-file-btn')?.addEventListener('click', triggerImport);
  root.querySelector('#tt-onboard-import')?.addEventListener('click', triggerImport);

  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const btn = root.querySelector('#tt-import-file-btn');
    if (btn) btn.disabled = true;
    showToast(`Parsing ${file.name}…`, 'info');
    try {
      importDraft.result = await api.gemmaImportTimetable(file, draft.useLlm);
      refreshGemmaRuns();
      notify('ui');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
      if (btn) btn.disabled = false;
    }
  });

  root.querySelector('#tt-onboard-template')?.addEventListener('click', async () => {
    if (!balancedPreset) return;
    try {
      const res = await api.applyPreset(balancedPreset.id);
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      state.activePreset = balancedPreset;
      notify('blocks');
      showToast('Applied Balanced Focus Template (previous state saved for Undo).', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const importDiffArea = root.querySelector('#tt-import-diff-area');
  if (importDiffArea) {
    root.querySelector('#tt-import-dismiss')?.addEventListener('click', () => {
      importDraft.result = null;
      notify('ui');
    });
    bindRebalanceDiffActions(importDiffArea, importDraft);
  }

  root.querySelector('#tt-export-ics')?.addEventListener('click', () => {
    api.downloadIcs();
    showToast('Downloading cadence-timetable.ics…', 'info');
  });

  root.querySelector('#tt-copy-md')?.addEventListener('click', async () => {
    try {
      const res = await api.exportMarkdown();
      await navigator.clipboard.writeText(res.markdown || '');
      showToast('Timetable Markdown copied to clipboard.', 'success');
    } catch (err) {
      showToast(`Copy failed: ${err.message}`, 'error');
    }
  });

  root.querySelector('#tt-reset-default')?.addEventListener('click', async () => {
    if (!window.confirm('Reset the weekly timetable to your initial default schedule? (Saved to Undo history)')) return;
    try {
      const res = await api.resetDefaultBlocks();
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      notify('blocks');
      showToast('Timetable reset to default.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Rebalancer Drawer bindings
  if (state.timetableRebalancerOpen) {
    root.querySelector('#reb-close-btn')?.addEventListener('click', () => {
      state.timetableRebalancerOpen = false;
      notify('ui');
    });

    root.querySelectorAll('[data-kwin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [dStr, sStr] = btn.dataset.kwin.split(':');
        const day_of_week = Number(dStr);
        const slot_index = Number(sStr);
        const idx = draft.kitchenWindows.findIndex(
          (w) => w.day_of_week === day_of_week && w.slot_index === slot_index
        );
        if (idx >= 0) draft.kitchenWindows.splice(idx, 1);
        else draft.kitchenWindows.push({ day_of_week, slot_index });
        notify('ui');
      });
    });

    root.querySelector('#reb-instruction')?.addEventListener('input', (e) => {
      draft.instruction = e.target.value;
    });

    root.querySelector('#reb-use-llm')?.addEventListener('change', (e) => {
      draft.useLlm = e.target.checked;
    });

    root.querySelector('#reb-clear-btn')?.addEventListener('click', () => {
      draft.kitchenWindows = [];
      draft.instruction = '';
      draft.result = null;
      notify('ui');
    });

    root.querySelector('#reb-preview-btn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const statusArea = root.querySelector('#reb-status-area');
      const instr =
        draft.instruction.trim() ||
        (draft.kitchenWindows.length
          ? `Mark ${draft.kitchenWindows.length} selected weekend slots as Kitchen Duty and relocate displaced priority blocks.`
          : '');
      if (!instr && !draft.kitchenWindows.length) {
        showToast('Select at least one kitchen slot or enter an instruction.', 'error');
        return;
      }
      btn.disabled = true;
      statusArea.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
        draft.useLlm ? 'Waking Gemma to compute balanced schedule diff…' : 'Computing local rebalance plan…'
      }</span></div>`;
      try {
        draft.result = await api.gemmaRebalance(instr, draft.kitchenWindows, draft.useLlm);
        statusArea.innerHTML = '';
        refreshGemmaRuns();
        notify('ui');
      } catch (err) {
        statusArea.innerHTML = '';
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });

    bindRebalanceDiffActions(root, draft);
  }

  // Grid cell Click-to-Edit + HTML5 Drag-and-Drop Swap
  root.querySelectorAll('.slot-card[data-block-id]').forEach((card) => {
    const blockId = Number(card.dataset.blockId);

    card.addEventListener('click', () => {
      const blk = state.blocks.find((b) => b.id === blockId);
      if (blk) {
        openBlockEditorModal(blk, () => navigate('today'));
      }
    });

    card.addEventListener('dragstart', (e) => {
      draggedBlockId = blockId;
      card.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(blockId));
    });

    card.addEventListener('dragend', () => {
      draggedBlockId = null;
      card.classList.remove('is-dragging');
      root.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
    });

    card.addEventListener('dragover', (e) => {
      if (draggedBlockId && draggedBlockId !== blockId) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        card.classList.add('is-drop-target');
      }
    });

    card.addEventListener('dragleave', () => {
      card.classList.remove('is-drop-target');
    });

    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.classList.remove('is-drop-target');
      const sourceId = draggedBlockId || Number(e.dataTransfer.getData('text/plain'));
      if (!sourceId || sourceId === blockId) return;
      try {
        const res = await api.swapBlocks(sourceId, blockId);
        if (Array.isArray(res.blocks)) {
          res.blocks.forEach((updated) => {
            const idx = state.blocks.findIndex((b) => b.id === updated.id);
            if (idx >= 0) state.blocks[idx] = updated;
          });
        }
        notify('blocks');
        showToast('Swapped timetable blocks.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

export function renderRebalanceDiff(result) {
  if (!result) return '';
  const changes = Array.isArray(result.proposed_changes) ? result.proposed_changes : [];
  return `
    <div style="padding-top:12px;border-top:1px solid var(--border-hairline);display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:13.5px;">${escapeHtml(result.summary || `${changes.length} Proposed Changes`)}</strong>
          <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);margin-left:8px;">${
            result.used_llm ? escapeHtml(result.model || 'Gemma') : 'Fast Local'
          } · ${result.latency_ms ?? 0} ms</span>
        </div>
        ${
          changes.length
            ? `<button type="button" class="btn btn-accent btn-sm" data-apply-rebalance>
                ${icon('check', 13)} Apply ${changes.length} Change${changes.length === 1 ? '' : 's'}
              </button>`
            : ''
        }
      </div>
      ${result.rationale ? `<p style="margin:0;font-size:12.5px;color:var(--ink-secondary);">${escapeHtml(result.rationale)}</p>` : ''}
      ${
        changes.length
          ? `
        <div style="overflow-x:auto;border:1px solid var(--border-hairline);border-radius:var(--radius-sm);">
          <table class="diff-table">
            <thead>
              <tr>
                <th>Day &amp; Slot</th>
                <th>Before</th>
                <th>After</th>
                <th>Rationale</th>
              </tr>
            </thead>
            <tbody>
              ${changes
                .map(
                  (c) => `
                <tr>
                  <td class="tabular-nums" style="white-space:nowrap;">${getDayMeta(c.day_of_week).short} · ${escapeHtml(
                    getSlotMeta(c.slot_index).label
                  )}</td>
                  <td class="diff-old">${escapeHtml(c.current_label || '')}</td>
                  <td>${categoryPillHtml(c.new_category_slug, c.new_label)}</td>
                  <td style="color:var(--ink-muted);">${escapeHtml(c.reason || c.notes || '')}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
          : `<p class="field-hint" style="margin:0;">No block modifications needed for that request.</p>`
      }
    </div>
  `;
}

export function bindRebalanceDiffActions(container, draft) {
  container.querySelector('[data-apply-rebalance]')?.addEventListener('click', async (ev) => {
    const changes = draft?.result?.proposed_changes || [];
    if (!changes.length) return;
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const payloadChanges = changes.map((c) => ({
        day_of_week: c.day_of_week,
        slot_index: c.slot_index,
        label: c.new_label,
        category_slug: c.new_category_slug,
        notes: c.notes || c.reason || '',
        is_kitchen_override: Boolean(c.is_kitchen_override),
      }));
      const res = await api.bulkApplyBlocks(payloadChanges, draft.result.summary || 'Kitchen Rebalance');
      if (Array.isArray(res.blocks)) state.blocks = res.blocks;
      draft.result = null;
      draft.kitchenWindows = [];
      notify('blocks');
      showToast(`Applied ${res.applied_count ?? payloadChanges.length} changes. Undo is available anytime.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}
