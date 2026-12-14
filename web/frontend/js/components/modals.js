/**
 * Modals, Slide-Over Drawers, and Toast Notifications for Cadence.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  DAYS,
  categoryPillHtml,
  escapeHtml,
  focusOnBlock,
  getDayMeta,
  getSlotMeta,
  getSlots,
  notify,
  pauseTimer,
  refreshAnalytics,
  refreshBlocks,
  refreshGemmaRuns,
  refreshGemmaStatus,
  refreshTasks,
  registerToastHandler,
  resetTimer,
  showToast,
  state,
} from '../state.js';

let activeCleanup = null;

// ============================================================================
// Toast Stack
// ============================================================================

export function initToasts() {
  const root = document.getElementById('toast-root');
  registerToastHandler((message, type = 'info', duration = 3800) => {
    if (!root) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
    toast.innerHTML = `
      <span>${escapeHtml(message)}</span>
      <button type="button" class="toast-close" aria-label="Dismiss notification">${icon('x', 14)}</button>
    `;
    const remove = () => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    };
    toast.querySelector('.toast-close').addEventListener('click', remove);
    root.appendChild(toast);
    if (duration > 0) {
      window.setTimeout(remove, duration);
    }
  });
}

// ============================================================================
// Modal Core
// ============================================================================

export function isModalOpen() {
  const root = document.getElementById('modal-root');
  return Boolean(root && root.children.length > 0);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (activeCleanup) {
    try {
      activeCleanup();
    } catch {
      // ignore
    }
    activeCleanup = null;
  }
  if (root) root.innerHTML = '';
}

function renderModal({ title, bodyHtml, footHtml = '', drawer = false, onMount }) {
  closeModal();
  const root = document.getElementById('modal-root');
  if (!root) return;

  const backdrop = document.createElement('div');
  backdrop.className = `modal-backdrop${drawer ? ' is-drawer' : ''}`;
  backdrop.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-head">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn icon-btn-subtle" data-modal-close aria-label="Close">
          ${icon('x', 16)}
        </button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}
    </div>
  `;

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  backdrop.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);

  root.appendChild(backdrop);

  const firstInput = backdrop.querySelector('input:not([type="hidden"]), textarea, select');
  if (firstInput) {
    window.setTimeout(() => firstInput.focus(), 30);
  }

  if (typeof onMount === 'function') {
    const cleanup = onMount(backdrop);
    if (typeof cleanup === 'function') activeCleanup = cleanup;
  }
}

function categoryOptionsHtml(selectedSlug = 'study') {
  return state.categories
    .map(
      (c) =>
        `<option value="${escapeHtml(c.slug)}" ${c.slug === selectedSlug ? 'selected' : ''}>${escapeHtml(
          c.name
        )}</option>`
    )
    .join('');
}

function dayOptionsHtml(selectedDay) {
  const opts = ['<option value="">Unscheduled</option>'];
  DAYS.forEach((d) => {
    const sel = selectedDay !== null && selectedDay !== undefined && Number(selectedDay) === d.index ? 'selected' : '';
    opts.push(`<option value="${d.index}" ${sel}>${d.full}${d.flex ? ' (Flex)' : ''}</option>`);
  });
  return opts.join('');
}

function slotOptionsHtml(selectedSlot) {
  const opts = ['<option value="">Unscheduled</option>'];
  getSlots().forEach((s) => {
    const sel =
      selectedSlot !== null && selectedSlot !== undefined && Number(selectedSlot) === s.slot_index ? 'selected' : '';
    opts.push(`<option value="${s.slot_index}" ${sel}>${escapeHtml(s.label)} (${s.start_time}–${s.end_time})</option>`);
  });
  return opts.join('');
}

// ============================================================================
// 1. Quick Capture Modal (K)
// ============================================================================

export function openQuickCaptureModal() {
  let proposedTasks = [];

  const bodyHtml = `
    <div class="field">
      <label class="field-label" for="qc-input">Task or multi-task brain dump</label>
      <textarea id="qc-input" class="textarea" rows="3" placeholder="e.g. Finish FYP methodology draft before Friday, push DFN PR fixes tonight, review OS lecture slides"></textarea>
      <span class="field-hint">Press Ctrl+Enter for instant local add, or parse multiple tasks and auto-slot them.</span>
    </div>

    <div class="form-grid-2">
      <div class="field">
        <label class="field-label" for="qc-category">Category (for quick add)</label>
        <select id="qc-category" class="select">${categoryOptionsHtml('study')}</select>
      </div>
      <div class="field">
        <label class="field-label" for="qc-priority">Priority</label>
        <select id="qc-priority" class="select">
          <option value="low">Low</option>
          <option value="medium" selected>Medium</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </select>
      </div>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
      <label class="toggle-switch">
        <input type="checkbox" id="qc-use-llm" />
        <span>Use Gemma (wake on demand)</span>
      </label>
      <div style="display:flex;gap:8px;">
        <button type="button" id="qc-parse-btn" class="btn">
          ${icon('sparkles', 14)}
          <span>Parse &amp; Slot</span>
        </button>
        <button type="button" id="qc-instant-btn" class="btn btn-primary">
          ${icon('plus', 14)}
          <span>Add Task</span>
        </button>
      </div>
    </div>

    <div id="qc-status-area"></div>
    <div id="qc-proposed-area"></div>
  `;

  renderModal({
    title: 'Quick Capture',
    bodyHtml,
    onMount(modal) {
      const inputEl = modal.querySelector('#qc-input');
      const catEl = modal.querySelector('#qc-category');
      const prioEl = modal.querySelector('#qc-priority');
      const llmEl = modal.querySelector('#qc-use-llm');
      const parseBtn = modal.querySelector('#qc-parse-btn');
      const instantBtn = modal.querySelector('#qc-instant-btn');
      const statusArea = modal.querySelector('#qc-status-area');
      const proposedArea = modal.querySelector('#qc-proposed-area');

      const renderProposed = (metaText = '') => {
        if (!proposedTasks.length) {
          proposedArea.innerHTML = '';
          return;
        }
        proposedArea.innerHTML = `
          <div class="proposed-list">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <span class="field-label">${proposedTasks.length} Proposed Task${proposedTasks.length === 1 ? '' : 's'}</span>
              <span class="field-hint">${escapeHtml(metaText)}</span>
            </div>
            ${proposedTasks
              .map((t, i) => {
                const slotText =
                  t.scheduled_day !== null && t.scheduled_day !== undefined && t.scheduled_slot !== null && t.scheduled_slot !== undefined
                    ? `${getDayMeta(t.scheduled_day).short} · ${getSlotMeta(t.scheduled_slot).label}`
                    : 'Backlog';
                return `
                  <label class="proposed-item">
                    <input type="checkbox" data-qc-idx="${i}" checked />
                    <div class="proposed-item-body">
                      <span class="proposed-item-title">${escapeHtml(t.title)}</span>
                      <div class="proposed-item-meta">
                        ${categoryPillHtml(t.category_slug)}
                        <span class="priority-badge priority-${escapeHtml(t.priority || 'medium')}">${escapeHtml(t.priority || 'medium')}</span>
                        <span class="tabular-nums">${t.estimate_minutes || 60}m</span>
                        <span>${escapeHtml(slotText)}</span>
                      </div>
                      ${t.reason ? `<span class="field-hint">${escapeHtml(t.reason)}</span>` : ''}
                    </div>
                  </label>
                `;
              })
              .join('')}
            <div style="display:flex;justify-content:flex-end;margin-top:6px;">
              <button type="button" id="qc-commit-selected" class="btn btn-accent">
                ${icon('check', 14)}
                <span>Add Selected Tasks</span>
              </button>
            </div>
          </div>
        `;

        proposedArea.querySelector('#qc-commit-selected')?.addEventListener('click', async (ev) => {
          const btn = ev.currentTarget;
          const checked = [...proposedArea.querySelectorAll('input[data-qc-idx]:checked')].map(
            (cb) => proposedTasks[Number(cb.dataset.qcIdx)]
          );
          if (!checked.length) {
            showToast('Select at least one task to add.', 'error');
            return;
          }
          btn.disabled = true;
          try {
            for (const item of checked) {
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
            showToast(`Added ${checked.length} task${checked.length === 1 ? '' : 's'}.`, 'success');
            closeModal();
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      };

      const doInstantAdd = async () => {
        const text = inputEl.value.trim();
        if (!text) {
          showToast('Enter a task title first.', 'error');
          inputEl.focus();
          return;
        }
        instantBtn.disabled = true;
        try {
          await api.createTask({
            title: text,
            description: '',
            category_slug: catEl.value,
            status: 'todo',
            priority: prioEl.value,
            estimate_minutes: 60,
            due_date: null,
            scheduled_day: null,
            scheduled_slot: null,
            subtasks: [],
          });
          await refreshTasks();
          showToast('Task added to backlog.', 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          instantBtn.disabled = false;
        }
      };

      instantBtn.addEventListener('click', doInstantAdd);

      inputEl.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          doInstantAdd();
        }
      });

      parseBtn.addEventListener('click', async () => {
        const text = inputEl.value.trim();
        if (!text) {
          showToast('Enter text to parse first.', 'error');
          inputEl.focus();
          return;
        }
        const useLlm = llmEl.checked;
        parseBtn.disabled = true;
        statusArea.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
          useLlm ? 'Waking Gemma to parse and slot tasks…' : 'Parsing locally with Cadence rules…'
        }</span></div>`;
        try {
          const res = await api.gemmaCapture(text, useLlm);
          proposedTasks = Array.isArray(res.proposed_tasks) ? res.proposed_tasks : [];
          statusArea.innerHTML = '';
          const engineLabel = res.used_llm ? `Gemma (${res.model})` : 'Fast Local';
          renderProposed(`${engineLabel} · ${res.latency_ms ?? 0} ms`);
          if (!proposedTasks.length) {
            showToast('No tasks extracted. Try adding more detail.', 'info');
          }
          refreshGemmaRuns();
        } catch (err) {
          statusArea.innerHTML = '';
          showToast(err.message, 'error');
        } finally {
          parseBtn.disabled = false;
        }
      });
    },
  });
}

// ============================================================================
// 2. Block Editor Slide-Over Drawer
// ============================================================================

export function openBlockEditorModal(block, onFocusJump = null) {
  if (!block) return;
  const day = getDayMeta(block.day_of_week);
  const slot = getSlotMeta(block.slot_index);
  const slottedTasks = state.tasks.filter(
    (t) => t.scheduled_day === block.day_of_week && t.scheduled_slot === block.slot_index
  );

  const bodyHtml = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <span class="tabular-nums" style="font-size:12.5px;color:var(--ink-muted);">${day.full} · ${escapeHtml(slot.label)} (${slot.duration_minutes}m)</span>
      <button type="button" id="blk-focus-btn" class="btn btn-sm btn-accent">
        ${icon('play', 13)}
        <span>Focus this block</span>
      </button>
    </div>

    <div class="field">
      <label class="field-label" for="blk-label">Block Label</label>
      <input id="blk-label" class="input" type="text" value="${escapeHtml(block.label)}" />
    </div>

    <div class="field">
      <label class="field-label" for="blk-category">Category</label>
      <select id="blk-category" class="select">${categoryOptionsHtml(block.category_slug)}</select>
    </div>

    <div class="field">
      <label class="field-label" for="blk-notes">Notes</label>
      <textarea id="blk-notes" class="textarea" rows="3" placeholder="Focus goals, links, or kitchen handoff notes…">${escapeHtml(
        block.notes || ''
      )}</textarea>
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;padding:10px 12px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border-hairline);">
      <label class="toggle-switch">
        <input type="checkbox" id="blk-flexible" ${block.is_flexible ? 'checked' : ''} />
        <span>Flexible block (eligible for weekend rebalancing)</span>
      </label>
      <label class="toggle-switch">
        <input type="checkbox" id="blk-kitchen" ${block.is_kitchen_override ? 'checked' : ''} />
        <span>Kitchen duty override</span>
      </label>
    </div>

    <div style="display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--border-hairline);">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <span class="field-label">Tasks slotted here (${slottedTasks.length})</span>
        <button type="button" id="blk-add-task-btn" class="btn btn-xs">${icon('plus', 12)} Add task</button>
      </div>
      ${
        slottedTasks.length
          ? `<div style="display:flex;flex-direction:column;gap:6px;">
              ${slottedTasks
                .map(
                  (t) => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:6px;background:var(--bg-subtle);border:1px solid var(--border-hairline);">
                  <span style="font-size:12.5px;${t.status === 'done' ? 'text-decoration:line-through;color:var(--ink-muted);' : ''}">${escapeHtml(
                    t.title
                  )}</span>
                  <span class="priority-badge priority-${escapeHtml(t.priority)}">${escapeHtml(t.priority)}</span>
                </div>
              `
                )
                .join('')}
            </div>`
          : `<span class="field-hint">No tasks assigned to this time slot yet.</span>`
      }
    </div>
  `;

  const footHtml = `
    <button type="button" class="btn" data-modal-cancel>Cancel</button>
    <button type="button" class="btn btn-primary" id="blk-save-btn">Save Block</button>
  `;

  renderModal({
    title: 'Edit Timetable Block',
    bodyHtml,
    footHtml,
    drawer: true,
    onMount(modal) {
      modal.querySelector('[data-modal-cancel]')?.addEventListener('click', closeModal);

      modal.querySelector('#blk-focus-btn')?.addEventListener('click', () => {
        focusOnBlock(block);
        closeModal();
        if (typeof onFocusJump === 'function') onFocusJump();
      });

      modal.querySelector('#blk-add-task-btn')?.addEventListener('click', () => {
        openTaskModal(null, {
          category_slug: modal.querySelector('#blk-category').value,
          scheduled_day: block.day_of_week,
          scheduled_slot: block.slot_index,
        });
      });

      modal.querySelector('#blk-save-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const payload = {
          label: modal.querySelector('#blk-label').value.trim() || block.label,
          category_slug: modal.querySelector('#blk-category').value,
          notes: modal.querySelector('#blk-notes').value.trim(),
          is_flexible: modal.querySelector('#blk-flexible').checked,
          is_kitchen_override: modal.querySelector('#blk-kitchen').checked,
        };
        btn.disabled = true;
        try {
          const updated = await api.patchBlock(block.id, payload);
          const idx = state.blocks.findIndex((b) => b.id === updated.id);
          if (idx >= 0) state.blocks[idx] = updated;
          else await refreshBlocks();
          notify('blocks');
          showToast('Timetable block updated.', 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}

// ============================================================================
// 3. Task Create / Edit Modal
// ============================================================================

export function openTaskModal(task = null, defaults = {}) {
  const isEdit = Boolean(task && task.id);
  const draft = {
    title: task?.title || '',
    description: task?.description || '',
    category_slug: task?.category_slug || defaults.category_slug || 'study',
    status: task?.status || 'todo',
    priority: task?.priority || 'medium',
    estimate_minutes: task?.estimate_minutes ?? 60,
    due_date: task?.due_date || '',
    scheduled_day: task ? task.scheduled_day : defaults.scheduled_day ?? null,
    scheduled_slot: task ? task.scheduled_slot : defaults.scheduled_slot ?? null,
    subtasks: Array.isArray(task?.subtasks) ? task.subtasks.map((s) => ({ ...s })) : [],
  };

  const bodyHtml = `
    <div class="field">
      <label class="field-label" for="task-title">Title</label>
      <input id="task-title" class="input" type="text" value="${escapeHtml(draft.title)}" placeholder="What needs to get done?" />
    </div>

    <div class="field">
      <label class="field-label" for="task-desc">Description</label>
      <textarea id="task-desc" class="textarea" rows="2" placeholder="Context, acceptance criteria, or links…">${escapeHtml(
        draft.description
      )}</textarea>
    </div>

    <div class="form-grid-3">
      <div class="field">
        <label class="field-label" for="task-cat">Category</label>
        <select id="task-cat" class="select">${categoryOptionsHtml(draft.category_slug)}</select>
      </div>
      <div class="field">
        <label class="field-label" for="task-prio">Priority</label>
        <select id="task-prio" class="select">
          ${['low', 'medium', 'high', 'urgent']
            .map((p) => `<option value="${p}" ${draft.priority === p ? 'selected' : ''}>${p[0].toUpperCase() + p.slice(1)}</option>`)
            .join('')}
        </select>
      </div>
      <div class="field">
        <label class="field-label" for="task-status">Status</label>
        <select id="task-status" class="select">
          <option value="todo" ${draft.status === 'todo' ? 'selected' : ''}>To Do</option>
          <option value="in_progress" ${draft.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
          <option value="done" ${draft.status === 'done' ? 'selected' : ''}>Done</option>
        </select>
      </div>
    </div>

    <div class="form-grid-2">
      <div class="field">
        <label class="field-label" for="task-due">Due Date</label>
        <input id="task-due" class="input" type="date" value="${escapeHtml(draft.due_date || '')}" />
      </div>
      <div class="field">
        <label class="field-label" for="task-est">Effort (minutes)</label>
        <input id="task-est" class="input tabular-nums" type="number" min="5" max="480" step="5" value="${draft.estimate_minutes}" />
      </div>
    </div>

    <div class="form-grid-2">
      <div class="field">
        <label class="field-label" for="task-day">Scheduled Day</label>
        <select id="task-day" class="select">${dayOptionsHtml(draft.scheduled_day)}</select>
      </div>
      <div class="field">
        <label class="field-label" for="task-slot">Scheduled Time Slot</label>
        <select id="task-slot" class="select">${slotOptionsHtml(draft.scheduled_slot)}</select>
      </div>
    </div>

    <div class="field">
      <label class="field-label">Subtasks</label>
      <div id="subtask-list" class="subtask-editor-list"></div>
      <div style="display:flex;gap:6px;margin-top:4px;">
        <input id="subtask-new-input" class="input" type="text" placeholder="Add a checklist step…" />
        <button type="button" id="subtask-add-btn" class="btn">Add</button>
      </div>
    </div>
  `;

  const footHtml = `
    <div>
      ${isEdit ? `<button type="button" id="task-delete-btn" class="btn btn-danger btn-sm">${icon('trash', 13)} Delete</button>` : ''}
    </div>
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn" data-modal-cancel>Cancel</button>
      <button type="button" class="btn btn-primary" id="task-save-btn">${isEdit ? 'Save Changes' : 'Create Task'}</button>
    </div>
  `;

  renderModal({
    title: isEdit ? 'Edit Task' : 'New Task',
    bodyHtml,
    footHtml,
    onMount(modal) {
      const listEl = modal.querySelector('#subtask-list');
      const newSubInput = modal.querySelector('#subtask-new-input');

      const renderSubtasks = () => {
        if (!draft.subtasks.length) {
          listEl.innerHTML = '<span class="field-hint">No subtasks yet.</span>';
          return;
        }
        listEl.innerHTML = draft.subtasks
          .map(
            (st, idx) => `
          <div class="subtask-editor-row">
            <input type="checkbox" data-sub-toggle="${idx}" ${st.done ? 'checked' : ''} style="accent-color:var(--accent);" />
            <input type="text" class="input" data-sub-text="${idx}" value="${escapeHtml(st.text)}" style="padding:5px 8px;font-size:12.5px;" />
            <button type="button" class="icon-btn icon-btn-subtle" data-sub-del="${idx}" aria-label="Remove subtask">${icon('x', 13)}</button>
          </div>
        `
          )
          .join('');

        listEl.querySelectorAll('[data-sub-toggle]').forEach((cb) => {
          cb.addEventListener('change', () => {
            draft.subtasks[Number(cb.dataset.subToggle)].done = cb.checked;
          });
        });
        listEl.querySelectorAll('[data-sub-text]').forEach((inp) => {
          inp.addEventListener('input', () => {
            draft.subtasks[Number(inp.dataset.subText)].text = inp.value;
          });
        });
        listEl.querySelectorAll('[data-sub-del]').forEach((btn) => {
          btn.addEventListener('click', () => {
            draft.subtasks.splice(Number(btn.dataset.subDel), 1);
            renderSubtasks();
          });
        });
      };

      renderSubtasks();

      const addSubtask = () => {
        const text = newSubInput.value.trim();
        if (!text) return;
        draft.subtasks.push({ text, done: false });
        newSubInput.value = '';
        renderSubtasks();
        newSubInput.focus();
      };

      modal.querySelector('#subtask-add-btn')?.addEventListener('click', addSubtask);
      newSubInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addSubtask();
        }
      });

      modal.querySelector('[data-modal-cancel]')?.addEventListener('click', closeModal);

      modal.querySelector('#task-delete-btn')?.addEventListener('click', async () => {
        try {
          await api.deleteTask(task.id);
          await refreshTasks();
          showToast('Task deleted.', 'info');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      modal.querySelector('#task-save-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const title = modal.querySelector('#task-title').value.trim();
        if (!title) {
          showToast('Task title is required.', 'error');
          modal.querySelector('#task-title').focus();
          return;
        }
        const dayVal = modal.querySelector('#task-day').value;
        const slotVal = modal.querySelector('#task-slot').value;
        const payload = {
          title,
          description: modal.querySelector('#task-desc').value.trim(),
          category_slug: modal.querySelector('#task-cat').value,
          priority: modal.querySelector('#task-prio').value,
          status: modal.querySelector('#task-status').value,
          due_date: modal.querySelector('#task-due').value || null,
          estimate_minutes: Math.max(5, Number(modal.querySelector('#task-est').value) || 60),
          scheduled_day: dayVal === '' ? null : Number(dayVal),
          scheduled_slot: slotVal === '' ? null : Number(slotVal),
          subtasks: draft.subtasks.filter((s) => s.text.trim()),
        };

        btn.disabled = true;
        try {
          if (isEdit) {
            await api.patchTask(task.id, payload);
            showToast('Task updated.', 'success');
          } else {
            await api.createTask(payload);
            showToast('Task created.', 'success');
          }
          await refreshTasks();
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}

// ============================================================================
// 4. Focus Session Complete & Log Modal
// ============================================================================

export function openSessionCompleteModal() {
  pauseTimer();
  const t = state.timer;
  const elapsedMinutes = Math.max(1, Math.round(t.elapsedSeconds / 60) || Math.round((t.targetSeconds || 1500) / 60));
  let selectedRating = 4;

  const openTasks = state.tasks.filter((x) => x.status !== 'done');
  const taskOptions = [
    '<option value="">No specific task</option>',
    ...openTasks.map(
      (x) =>
        `<option value="${x.id}" ${String(x.id) === String(t.activeTaskId) ? 'selected' : ''}>${escapeHtml(
          x.title
        )}</option>`
    ),
  ].join('');

  const bodyHtml = `
    <div class="form-grid-2">
      <div class="field">
        <label class="field-label" for="sess-cat">Category</label>
        <select id="sess-cat" class="select">${categoryOptionsHtml(t.activeCategorySlug || 'study')}</select>
      </div>
      <div class="field">
        <label class="field-label" for="sess-mins">Duration (minutes)</label>
        <input id="sess-mins" class="input tabular-nums" type="number" min="1" max="480" value="${elapsedMinutes}" />
      </div>
    </div>

    <div class="field">
      <label class="field-label" for="sess-task">Attached Task</label>
      <select id="sess-task" class="select">${taskOptions}</select>
    </div>

    <div class="field">
      <span class="field-label">Focus Rating (1–5)</span>
      <div class="rating-row" id="sess-rating-row">
        ${[1, 2, 3, 4, 5]
          .map(
            (n) =>
              `<button type="button" class="rating-pill ${n === selectedRating ? 'is-selected' : ''}" data-rating="${n}">${n}</button>`
          )
          .join('')}
      </div>
    </div>

    <div class="field">
      <label class="field-label" for="sess-notes">Session Notes</label>
      <textarea id="sess-notes" class="textarea" rows="3" placeholder="What did you ship or learn? Any distractions to avoid next slot?"></textarea>
    </div>

    ${
      t.activeTaskId
        ? `<label class="toggle-switch">
             <input type="checkbox" id="sess-mark-done" />
             <span>Also mark attached task as Done</span>
           </label>`
        : ''
    }
  `;

  const footHtml = `
    <button type="button" class="btn" data-modal-cancel>Keep Timing</button>
    <button type="button" class="btn btn-primary" id="sess-save-btn">${icon('check', 14)} Log Focus Session</button>
  `;

  renderModal({
    title: 'Complete & Log Focus Session',
    bodyHtml,
    footHtml,
    onMount(modal) {
      modal.querySelector('[data-modal-cancel]')?.addEventListener('click', closeModal);

      modal.querySelectorAll('[data-rating]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedRating = Number(btn.dataset.rating);
          modal.querySelectorAll('[data-rating]').forEach((b) => {
            b.classList.toggle('is-selected', Number(b.dataset.rating) === selectedRating);
          });
        });
      });

      modal.querySelector('#sess-save-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const duration = Math.max(1, Number(modal.querySelector('#sess-mins').value) || elapsedMinutes);
        const now = new Date();
        const started = t.startedAtIso ? new Date(t.startedAtIso) : new Date(now.getTime() - duration * 60000);
        const taskVal = modal.querySelector('#sess-task').value;

        const payload = {
          category_slug: modal.querySelector('#sess-cat').value,
          block_id: t.activeBlockId || null,
          task_id: taskVal ? Number(taskVal) : null,
          mode: t.mode || 'block',
          started_at: started.toISOString(),
          ended_at: now.toISOString(),
          duration_minutes: duration,
          focus_rating: selectedRating,
          notes: modal.querySelector('#sess-notes').value.trim(),
        };

        btn.disabled = true;
        try {
          await api.createSession(payload);
          const markDone = modal.querySelector('#sess-mark-done');
          if (markDone && markDone.checked && payload.task_id) {
            await api.patchTask(payload.task_id, { status: 'done' });
            await refreshTasks();
          }
          resetTimer();
          await refreshAnalytics();
          showToast(`Logged ${duration}m focus session.`, 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}

// ============================================================================
// 5. Settings Modal
// ============================================================================

export function openSettingsModal() {
  const s = state.settings;
  const detectedModels = [
    ...(state.gemmaStatus?.gemma_models || []),
    ...(state.gemmaStatus?.available_models || []),
  ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);
  const kitchenDays = new Set(Array.isArray(s.kitchen_days) ? s.kitchen_days : [4, 5, 6]);

  const bodyHtml = `
    <div class="field">
      <label class="field-label" for="set-provider">LLM Provider</label>
      <select id="set-provider" class="select">
        <option value="ollama" ${s.llm_provider === 'ollama' ? 'selected' : ''}>Ollama (Local or Cloud Model — Wake on Demand)</option>
        <option value="openai_compat" ${s.llm_provider === 'openai_compat' ? 'selected' : ''}>OpenAI-Compatible Endpoint</option>
      </select>
    </div>

    <div id="set-ollama-fields" style="display:${s.llm_provider === 'ollama' ? 'flex' : 'none'};flex-direction:column;gap:12px;">
      <div class="field">
        <label class="field-label" for="set-ollama-url">Ollama Base URL</label>
        <input id="set-ollama-url" class="input tabular-nums" type="url" value="${escapeHtml(s.ollama_url || 'http://127.0.0.1:11434')}" />
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label class="field-label" for="set-model">Gemma Model</label>
          <input id="set-model" class="input tabular-nums" list="detected-models-list" value="${escapeHtml(s.model || 'gemma4:31b-cloud')}" />
          <datalist id="detected-models-list">
            ${detectedModels.map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="field">
          <label class="field-label" for="set-keep-alive">Keep-Alive Policy</label>
          <select id="set-keep-alive" class="select">
            <option value="0" ${String(s.keep_alive) === '0' ? 'selected' : ''}>0 — Unload Immediately (0 MB idle)</option>
            <option value="2m" ${s.keep_alive === '2m' ? 'selected' : ''}>2m — Unload after 2 minutes</option>
            <option value="5m" ${s.keep_alive === '5m' ? 'selected' : ''}>5m — Unload after 5 minutes</option>
          </select>
        </div>
      </div>
    </div>

    <div id="set-openai-fields" style="display:${s.llm_provider === 'openai_compat' ? 'flex' : 'none'};flex-direction:column;gap:12px;">
      <div class="field">
        <label class="field-label" for="set-openai-url">OpenAI-Compatible Base URL</label>
        <input id="set-openai-url" class="input tabular-nums" type="url" value="${escapeHtml(s.openai_base_url || '')}" placeholder="https://api.example.com/v1" />
      </div>
      <div class="form-grid-2">
        <div class="field">
          <label class="field-label" for="set-openai-key">API Key</label>
          <input id="set-openai-key" class="input tabular-nums" type="password" value="${escapeHtml(s.openai_api_key || '')}" placeholder="sk-..." />
        </div>
        <div class="field">
          <label class="field-label" for="set-openai-model">Model ID</label>
          <input id="set-openai-model" class="input tabular-nums" value="${escapeHtml(s.model || 'gemma-3-27b-it')}" />
        </div>
      </div>
    </div>

    <div class="form-grid-2" style="padding-top:10px;border-top:1px solid var(--border-hairline);">
      <div class="field">
        <label class="field-label" for="set-pomo-work">Pomodoro Work (min)</label>
        <input id="set-pomo-work" class="input tabular-nums" type="number" min="10" max="120" value="${s.pomodoro_work_min || 50}" />
      </div>
      <div class="field">
        <label class="field-label" for="set-pomo-break">Pomodoro Break (min)</label>
        <input id="set-pomo-break" class="input tabular-nums" type="number" min="3" max="45" value="${s.pomodoro_break_min || 10}" />
      </div>
    </div>

    <div class="field">
      <span class="field-label">Flexible / Kitchen Duty Days</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap;" id="set-kitchen-days">
        ${DAYS.map(
          (d) =>
            `<button type="button" class="filter-pill ${kitchenDays.has(d.index) ? 'is-active' : ''}" data-kday="${d.index}">${d.short}</button>`
        ).join('')}
      </div>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:10px;border-top:1px solid var(--border-hairline);flex-wrap:wrap;">
      <button type="button" id="set-check-status" class="btn btn-sm">${icon('refresh', 13)} Check Gemma Status</button>
      <button type="button" id="set-unload-now" class="btn btn-sm">${icon('power', 13)} Unload Model Now</button>
    </div>
  `;

  const footHtml = `
    <button type="button" class="btn" data-modal-cancel>Cancel</button>
    <button type="button" class="btn btn-primary" id="set-save-btn">Save Settings</button>
  `;

  renderModal({
    title: 'Cadence Settings',
    bodyHtml,
    footHtml,
    onMount(modal) {
      const providerEl = modal.querySelector('#set-provider');
      const ollamaBox = modal.querySelector('#set-ollama-fields');
      const openaiBox = modal.querySelector('#set-openai-fields');

      providerEl.addEventListener('change', () => {
        const isOllama = providerEl.value === 'ollama';
        ollamaBox.style.display = isOllama ? 'flex' : 'none';
        openaiBox.style.display = isOllama ? 'none' : 'flex';
      });

      modal.querySelectorAll('[data-kday]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const day = Number(btn.dataset.kday);
          if (kitchenDays.has(day)) kitchenDays.delete(day);
          else kitchenDays.add(day);
          btn.classList.toggle('is-active', kitchenDays.has(day));
        });
      });

      modal.querySelector('#set-check-status')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        const st = await refreshGemmaStatus(false);
        showToast(st.message || `Gemma status: ${st.status_label}`, st.reachable ? 'success' : 'error');
        btn.disabled = false;
      });

      modal.querySelector('#set-unload-now')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const res = await api.gemmaUnload();
          await refreshGemmaStatus(true);
          showToast(res.message || 'Model unloaded from memory.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });

      modal.querySelector('[data-modal-cancel]')?.addEventListener('click', closeModal);

      modal.querySelector('#set-save-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const provider = providerEl.value;
        const payload = {
          llm_provider: provider,
          ollama_url: modal.querySelector('#set-ollama-url').value.trim() || 'http://127.0.0.1:11434',
          model:
            provider === 'ollama'
              ? modal.querySelector('#set-model').value.trim() || 'gemma4:31b-cloud'
              : modal.querySelector('#set-openai-model').value.trim() || 'gemma-3-27b-it',
          keep_alive: modal.querySelector('#set-keep-alive').value,
          openai_base_url: modal.querySelector('#set-openai-url').value.trim(),
          openai_api_key: modal.querySelector('#set-openai-key').value.trim(),
          pomodoro_work_min: Math.max(10, Number(modal.querySelector('#set-pomo-work').value) || 50),
          pomodoro_break_min: Math.max(3, Number(modal.querySelector('#set-pomo-break').value) || 10),
          kitchen_days: [...kitchenDays].sort((a, b) => a - b),
        };
        btn.disabled = true;
        try {
          state.settings = await api.putSettings(payload);
          notify('settings');
          refreshGemmaStatus(true);
          showToast('Settings saved.', 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}

// ============================================================================
// 6. Save Preset Modal
// ============================================================================

export function openSavePresetModal() {
  const bodyHtml = `
    <div class="field">
      <label class="field-label" for="preset-name">Preset Name</label>
      <input id="preset-name" class="input" type="text" placeholder="e.g. Exam Crunch Week or Heavy Kitchen Weekend" />
    </div>
    <div class="field">
      <label class="field-label" for="preset-desc">Description (optional)</label>
      <textarea id="preset-desc" class="textarea" rows="2" placeholder="When should you load this timetable?"></textarea>
    </div>
  `;
  const footHtml = `
    <button type="button" class="btn" data-modal-cancel>Cancel</button>
    <button type="button" class="btn btn-primary" id="preset-save-btn">Save Preset</button>
  `;

  renderModal({
    title: 'Save Current Timetable as Preset',
    bodyHtml,
    footHtml,
    onMount(modal) {
      modal.querySelector('[data-modal-cancel]')?.addEventListener('click', closeModal);
      modal.querySelector('#preset-save-btn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const name = modal.querySelector('#preset-name').value.trim();
        if (!name) {
          showToast('Preset name is required.', 'error');
          return;
        }
        btn.disabled = true;
        try {
          await api.createPreset(name, modal.querySelector('#preset-desc').value.trim());
          state.presets = await api.getPresets();
          notify('presets');
          showToast(`Saved preset "${name}".`, 'success');
          closeModal();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}
