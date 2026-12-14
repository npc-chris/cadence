/**
 * View 1: Today & Focus Cockpit
 * Real-time Now & Next bar, Deep Work Focus Timer, Today's 12-slot Timeline Rail,
 * Inline Quick Capture (local + Gemma parse & slot), Daily Check-in, On-Demand Daily Brief.
 */

import { api } from '../api.js';
import {
  openBlockEditorModal,
  openSessionCompleteModal,
  openTaskModal,
} from '../components/modals.js';
import { icon } from '../icons.js';
import {
  attachTaskToTimer,
  categoryPillHtml,
  escapeHtml,
  focusOnBlock,
  formatClock,
  formatMinutesShort,
  getBlock,
  getCurrentSlotInfo,
  getDayMeta,
  getSlotMeta,
  getSlots,
  getTimerDisplaySeconds,
  getTodayDateStr,
  getTodayDayOfWeek,
  notify,
  pauseTimer,
  refreshGemmaRuns,
  refreshTasks,
  resetTimer,
  setTimerMode,
  showToast,
  startTimer,
  state,
} from '../state.js';

let inlineProposed = [];
let inlineProposedMeta = '';
let inlineCaptureUseLlm = false;
let briefUseLlm = false;

export function updateTodayTimerDom(container) {
  if (!container) return;
  const clockEl = container.querySelector('#focus-timer-display');
  const progressEl = container.querySelector('#focus-timer-progress');
  const t = state.timer;
  if (clockEl) {
    clockEl.textContent = formatClock(getTimerDisplaySeconds());
  }
  if (progressEl) {
    const pct =
      t.mode === 'stopwatch'
        ? Math.min(100, (t.elapsedSeconds % 3600) / 36)
        : t.targetSeconds > 0
        ? Math.min(100, Math.round((t.elapsedSeconds / t.targetSeconds) * 100))
        : 0;
    progressEl.style.width = `${pct}%`;
  }
}

export function renderTodayView(root, { navigate }) {
  const todayIdx = getTodayDayOfWeek();
  const todayDate = getTodayDateStr();
  const dayMeta = getDayMeta(todayIdx);
  const nowInfo = getCurrentSlotInfo();
  const slots = getSlots();

  const currentBlock = nowInfo.slotIndex !== null ? getBlock(todayIdx, nowInfo.slotIndex) : null;
  const nextBlock = nowInfo.nextSlotIndex !== null ? getBlock(todayIdx, nowInfo.nextSlotIndex) : null;
  const currentSlot = nowInfo.slotIndex !== null ? getSlotMeta(nowInfo.slotIndex) : null;
  const nextSlot = nowInfo.nextSlotIndex !== null ? getSlotMeta(nowInfo.nextSlotIndex) : null;

  const checkin = state.todayCheckin || {
    date: todayDate,
    energy: 3,
    mood: 3,
    top_priority: '',
    wins: '',
    blockers: '',
    reflection: '',
  };

  const todayTasks = state.tasks.filter((t) => t.scheduled_day === todayIdx);
  const openTasks = state.tasks.filter((t) => t.status !== 'done');
  const t = state.timer;
  const timerPct =
    t.mode === 'stopwatch'
      ? Math.min(100, (t.elapsedSeconds % 3600) / 36)
      : t.targetSeconds > 0
      ? Math.min(100, Math.round((t.elapsedSeconds / t.targetSeconds) * 100))
      : 0;

  const formattedDate = new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title"><span class="serif-accent">${escapeHtml(dayMeta.full)}</span> · Today</h1>
        <p class="page-subtitle">${escapeHtml(formattedDate)}${dayMeta.flex ? ' — Flexible weekend / kitchen schedule' : ' — Core weekday timetable'}</p>
      </div>
      <div class="header-actions">
        <button type="button" id="today-new-task-btn" class="btn">${icon('plus', 14)} New Task</button>
        <button type="button" id="today-open-timetable-btn" class="btn">${icon('calendar', 14)} Full Week</button>
      </div>
    </div>

    <!-- Real-Time Now & Next Hero Bar -->
    <section class="now-next-bar" aria-label="Current and upcoming block">
      <div class="now-section">
        <div class="now-meta-row">
          <span class="live-tag"><span class="live-tag-dot"></span>${
            nowInfo.state === 'active'
              ? 'Now'
              : nowInfo.state === 'before'
              ? 'Before 9:00 AM'
              : 'Day Complete'
          }</span>
          ${currentBlock ? categoryPillHtml(currentBlock.category_slug) : ''}
          ${
            currentSlot
              ? `<span class="tabular-nums" style="font-size:12px;color:var(--ink-muted);">${escapeHtml(
                  currentSlot.label
                )} · ${formatMinutesShort(nowInfo.remainingMinutes)} left</span>`
              : nowInfo.state === 'before'
              ? `<span class="tabular-nums" style="font-size:12px;color:var(--ink-muted);">Starts in ${formatMinutesShort(
                  nowInfo.remainingMinutes
                )}</span>`
              : `<span style="font-size:12px;color:var(--ink-muted);">All 12 slots concluded</span>`
          }
        </div>
        <h2 class="now-block-title">${
          currentBlock
            ? escapeHtml(currentBlock.label)
            : nowInfo.state === 'before'
            ? 'Prep & morning ramp-up'
            : 'Wind down & prepare for tomorrow'
        }</h2>
        <div class="slot-progress-track cat-${escapeHtml(currentBlock?.category_slug || 'study')}">
          <div class="slot-progress-fill" style="width:${nowInfo.progressPct}%"></div>
        </div>
      </div>

      <div class="now-divider" aria-hidden="true"></div>

      <div class="next-section">
        <div class="next-info">
          <span class="next-label">Up next${nextSlot ? ` · <span class="tabular-nums">${escapeHtml(nextSlot.label)}</span>` : ''}</span>
          <span class="next-title">${nextBlock ? escapeHtml(nextBlock.label) : 'End of scheduled day'}</span>
          ${nextBlock ? `<div>${categoryPillHtml(nextBlock.category_slug)}</div>` : ''}
        </div>
        ${
          currentBlock
            ? `<button type="button" id="hero-focus-now-btn" class="btn btn-primary btn-sm">${icon('play', 13)} Focus Now</button>`
            : nextBlock
            ? `<button type="button" id="hero-focus-next-btn" class="btn btn-sm">${icon('play', 13)} Start Next</button>`
            : ''
        }
      </div>
    </section>

    <div class="today-grid">
      <!-- Left Column: Deep Work Focus Timer + Today's Timeline Rail -->
      <div class="today-col">
        <!-- Deep Work Focus Timer -->
        <section class="panel timer-panel" aria-label="Deep work focus timer">
          <div class="timer-top">
            <h2 class="panel-title">Deep Work Timer</h2>
            <div class="segmented" role="tablist" aria-label="Timer mode">
              <button type="button" class="segmented-btn ${t.mode === 'block' ? 'is-active' : ''}" data-timer-mode="block">Current Block</button>
              <button type="button" class="segmented-btn ${t.mode === 'pomodoro' ? 'is-active' : ''}" data-timer-mode="pomodoro">Pomodoro (${state.settings.pomodoro_work_min || 50}/${state.settings.pomodoro_break_min || 10})</button>
              <button type="button" class="segmented-btn ${t.mode === 'stopwatch' ? 'is-active' : ''}" data-timer-mode="stopwatch">Stopwatch</button>
            </div>
          </div>

          <div class="timer-readout-row">
            <div id="focus-timer-display" class="timer-display">${formatClock(getTimerDisplaySeconds())}</div>
            <div class="timer-context">
              ${categoryPillHtml(t.activeCategorySlug || 'study')}
              <span class="timer-context-line">${escapeHtml(t.activeLabel || 'Deep Focus')}</span>
            </div>
          </div>

          <div class="timer-progress-bar">
            <span id="focus-timer-progress" style="width:${timerPct}%"></span>
          </div>

          <div class="timer-controls-row">
            <div class="timer-btn-group">
              <button type="button" id="timer-start-pause-btn" class="btn btn-primary">
                ${t.running ? `${icon('pause', 14)} Pause` : `${icon('play', 14)} ${t.elapsedSeconds > 0 ? 'Resume' : 'Start'}`}
              </button>
              <button type="button" id="timer-reset-btn" class="btn" ${!t.running && t.elapsedSeconds === 0 ? 'disabled' : ''}>
                ${icon('rotate-ccw', 14)} Reset
              </button>
              <button type="button" id="timer-complete-btn" class="btn btn-accent">
                ${icon('check', 14)} Complete &amp; Log
              </button>
            </div>

            <div class="timer-task-attach">
              <select id="timer-task-select" class="select select-sm" style="width:100%;" aria-label="Attach task to focus timer">
                <option value="">Attach open task…</option>
                ${openTasks
                  .map(
                    (task) =>
                      `<option value="${task.id}" ${String(task.id) === String(t.activeTaskId) ? 'selected' : ''}>${escapeHtml(
                        task.title
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>
        </section>

        <!-- Today's 12-Slot Timeline Rail -->
        <section class="panel" aria-label="Today's timeline">
          <div class="panel-header">
            <h2 class="panel-title">Today’s Timeline</h2>
            <span class="tabular-nums" style="font-size:12px;color:var(--ink-muted);">${todayTasks.filter((x) => x.status === 'done').length}/${todayTasks.length} slotted tasks done</span>
          </div>
          <div class="timeline-list">
            ${slots
              .map((slot) => {
                const blk = getBlock(todayIdx, slot.slot_index);
                const isCurrent = nowInfo.state === 'active' && nowInfo.slotIndex === slot.slot_index;
                const slotTasks = todayTasks.filter((tk) => tk.scheduled_slot === slot.slot_index);
                return `
                  <div class="timeline-row ${isCurrent ? 'is-current' : ''}">
                    <div class="timeline-time">${escapeHtml(slot.label)}</div>
                    <div class="timeline-main">
                      <div class="timeline-block-head">
                        <span class="timeline-block-name" data-edit-block="${blk ? blk.id : ''}">${escapeHtml(
                          blk ? blk.label : 'Open Slot'
                        )}</span>
                        ${blk ? categoryPillHtml(blk.category_slug) : ''}
                        ${blk?.is_kitchen_override ? `<span class="flex-day-chip">Kitchen</span>` : ''}
                      </div>
                      ${blk?.notes ? `<span class="timeline-note">${escapeHtml(blk.notes)}</span>` : ''}
                      ${
                        slotTasks.length
                          ? `<div class="timeline-tasks">
                              ${slotTasks
                                .map(
                                  (tk) => `
                                <div class="timeline-task-item ${tk.status === 'done' ? 'is-done' : ''}">
                                  <button type="button" class="task-check-btn ${tk.status === 'done' ? 'is-checked' : ''}" data-toggle-task="${tk.id}" aria-label="Toggle task completion">
                                    ${tk.status === 'done' ? icon('check', 11) : ''}
                                  </button>
                                  <span style="cursor:pointer;" data-open-task="${tk.id}">${escapeHtml(tk.title)}</span>
                                </div>
                              `
                                )
                                .join('')}
                            </div>`
                          : ''
                      }
                    </div>
                    <div class="timeline-actions">
                      ${
                        blk
                          ? `<button type="button" class="btn btn-xs btn-ghost" data-focus-block="${blk.id}" title="Focus on this block">${icon('play', 12)} Focus</button>`
                          : ''
                      }
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      </div>

      <!-- Right Column: Inline Quick Capture, Daily Check-in, On-Demand Daily Brief -->
      <div class="today-col">
        <!-- Quick Capture Bar -->
        <section class="panel capture-bar" aria-label="Quick capture">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <h2 class="panel-title">Quick Capture</h2>
            <label class="toggle-switch">
              <input type="checkbox" id="today-cap-llm" ${inlineCaptureUseLlm ? 'checked' : ''} />
              <span>Use Gemma</span>
            </label>
          </div>
          <div class="capture-input-row">
            <input id="today-cap-input" class="input" type="text" placeholder="Add a task or paste a multi-task brain dump…" />
          </div>
          <div class="capture-meta-row">
            <button type="button" id="today-cap-parse-btn" class="btn btn-sm">
              ${icon('sparkles', 13)}
              <span id="today-cap-parse-label">${inlineCaptureUseLlm ? 'Parse & Slot with Gemma' : 'Fast Local Parse & Slot'}</span>
            </button>
            <button type="button" id="today-cap-add-btn" class="btn btn-sm btn-primary">
              ${icon('plus', 13)} Instant Add
            </button>
          </div>
          <div id="today-cap-status"></div>
          <div id="today-cap-proposed"></div>
        </section>

        <!-- Daily Check-in Card -->
        <section class="panel" aria-label="Daily check-in">
          <div class="panel-header">
            <h2 class="panel-title">Daily Check-in</h2>
            <span class="tabular-nums" style="font-size:11.5px;color:var(--ink-muted);">${escapeHtml(todayDate)}</span>
          </div>
          <div class="panel-body" style="display:flex;flex-direction:column;gap:12px;">
            <div class="form-grid-2">
              <div class="field">
                <span class="field-label">Energy</span>
                <div class="rating-row" data-checkin-scale="energy">
                  ${[1, 2, 3, 4, 5]
                    .map(
                      (n) =>
                        `<button type="button" class="rating-pill ${checkin.energy === n ? 'is-selected' : ''}" data-scale="energy" data-val="${n}">${n}</button>`
                    )
                    .join('')}
                </div>
              </div>
              <div class="field">
                <span class="field-label">Mood</span>
                <div class="rating-row" data-checkin-scale="mood">
                  ${[1, 2, 3, 4, 5]
                    .map(
                      (n) =>
                        `<button type="button" class="rating-pill ${checkin.mood === n ? 'is-selected' : ''}" data-scale="mood" data-val="${n}">${n}</button>`
                    )
                    .join('')}
                </div>
              </div>
            </div>

            <div class="field">
              <label class="field-label" for="ci-priority">Top Priority</label>
              <input id="ci-priority" class="input" type="text" value="${escapeHtml(checkin.top_priority || '')}" placeholder="One outcome that makes today a win" />
            </div>

            <div class="form-grid-2">
              <div class="field">
                <label class="field-label" for="ci-wins">Wins</label>
                <textarea id="ci-wins" class="textarea" rows="2" placeholder="What went well?">${escapeHtml(checkin.wins || '')}</textarea>
              </div>
              <div class="field">
                <label class="field-label" for="ci-blockers">Blockers</label>
                <textarea id="ci-blockers" class="textarea" rows="2" placeholder="Friction or interruptions">${escapeHtml(checkin.blockers || '')}</textarea>
              </div>
            </div>

            <div class="field">
              <label class="field-label" for="ci-reflection">Reflection</label>
              <textarea id="ci-reflection" class="textarea" rows="2" placeholder="Notes for tomorrow’s rhythm…">${escapeHtml(checkin.reflection || '')}</textarea>
            </div>

            <div style="display:flex;justify-content:flex-end;">
              <button type="button" id="ci-save-btn" class="btn btn-primary btn-sm">${icon('check', 13)} Save Check-in</button>
            </div>
          </div>
        </section>

        <!-- On-Demand Daily Brief -->
        <section class="panel" aria-label="On-demand daily briefing">
          <div class="panel-header">
            <h2 class="panel-title">On-Demand Brief</h2>
            <label class="toggle-switch">
              <input type="checkbox" id="brief-use-llm" ${briefUseLlm ? 'checked' : ''} />
              <span>Wake Gemma</span>
            </label>
          </div>
          <div class="panel-body" style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" data-run-brief="morning">${icon('sun', 13)} Morning Brief</button>
              <button type="button" class="btn btn-sm" data-run-brief="evening">${icon('moon', 13)} Evening Wrap</button>
              <button type="button" class="btn btn-sm btn-ghost" id="open-gemma-brief-btn">Open Studio</button>
            </div>
            <div id="today-brief-status"></div>
            <div id="today-brief-content">
              ${renderBriefHtml(state.lastBriefing)}
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  // Bind navigation & top actions
  root.querySelector('#today-new-task-btn')?.addEventListener('click', () => openTaskModal(null, { scheduled_day: todayIdx }));
  root.querySelector('#today-open-timetable-btn')?.addEventListener('click', () => navigate('timetable'));
  root.querySelector('#open-gemma-brief-btn')?.addEventListener('click', () => {
    state.gemmaActiveTab = 'briefing';
    navigate('gemma');
  });

  root.querySelector('#hero-focus-now-btn')?.addEventListener('click', () => focusOnBlock(currentBlock));
  root.querySelector('#hero-focus-next-btn')?.addEventListener('click', () => focusOnBlock(nextBlock));

  // Focus Timer bindings
  root.querySelectorAll('[data-timer-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setTimerMode(btn.dataset.timerMode));
  });

  root.querySelector('#timer-start-pause-btn')?.addEventListener('click', () => {
    if (state.timer.running) pauseTimer();
    else startTimer();
  });

  root.querySelector('#timer-reset-btn')?.addEventListener('click', () => resetTimer());
  root.querySelector('#timer-complete-btn')?.addEventListener('click', () => openSessionCompleteModal());

  root.querySelector('#timer-task-select')?.addEventListener('change', (e) => {
    attachTaskToTimer(e.target.value);
  });

  // Timeline bindings
  root.querySelectorAll('[data-edit-block]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.editBlock);
      const blk = state.blocks.find((b) => b.id === id);
      if (blk) openBlockEditorModal(blk);
    });
  });

  root.querySelectorAll('[data-focus-block]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.focusBlock);
      const blk = state.blocks.find((b) => b.id === id);
      if (blk) focusOnBlock(blk);
    });
  });

  root.querySelectorAll('[data-toggle-task]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.toggleTask);
      const task = state.tasks.find((x) => x.id === id);
      if (!task) return;
      const nextStatus = task.status === 'done' ? 'todo' : 'done';
      try {
        await api.patchTask(task.id, { status: nextStatus });
        await refreshTasks();
        showToast(nextStatus === 'done' ? 'Task completed.' : 'Task reopened.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  root.querySelectorAll('[data-open-task]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.openTask);
      const task = state.tasks.find((x) => x.id === id);
      if (task) openTaskModal(task);
    });
  });

  // Inline Quick Capture bindings
  const capLlm = root.querySelector('#today-cap-llm');
  const capInput = root.querySelector('#today-cap-input');
  const capStatus = root.querySelector('#today-cap-status');
  const capProposed = root.querySelector('#today-cap-proposed');
  const capParseLabel = root.querySelector('#today-cap-parse-label');

  const drawInlineProposed = () => {
    if (!inlineProposed.length) {
      capProposed.innerHTML = '';
      return;
    }
    capProposed.innerHTML = `
      <div class="proposed-list">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="field-label">${inlineProposed.length} Proposed</span>
          <span class="field-hint">${escapeHtml(inlineProposedMeta)}</span>
        </div>
        ${inlineProposed
          .map((item, i) => {
            const slotStr =
              item.scheduled_day !== null && item.scheduled_day !== undefined && item.scheduled_slot !== null && item.scheduled_slot !== undefined
                ? `${getDayMeta(item.scheduled_day).short} · ${getSlotMeta(item.scheduled_slot).label}`
                : 'Backlog';
            return `
              <label class="proposed-item">
                <input type="checkbox" data-inline-idx="${i}" checked />
                <div class="proposed-item-body">
                  <span class="proposed-item-title">${escapeHtml(item.title)}</span>
                  <div class="proposed-item-meta">
                    ${categoryPillHtml(item.category_slug)}
                    <span>${escapeHtml(slotStr)}</span>
                    <span class="tabular-nums">${item.estimate_minutes || 60}m</span>
                  </div>
                </div>
              </label>
            `;
          })
          .join('')}
        <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:4px;">
          <button type="button" id="today-cap-clear" class="btn btn-xs btn-ghost">Dismiss</button>
          <button type="button" id="today-cap-commit" class="btn btn-xs btn-accent">${icon('check', 12)} Add Selected</button>
        </div>
      </div>
    `;

    capProposed.querySelector('#today-cap-clear')?.addEventListener('click', () => {
      inlineProposed = [];
      drawInlineProposed();
    });

    capProposed.querySelector('#today-cap-commit')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const picked = [...capProposed.querySelectorAll('input[data-inline-idx]:checked')].map(
        (cb) => inlineProposed[Number(cb.dataset.inlineIdx)]
      );
      if (!picked.length) return;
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
        inlineProposed = [];
        capInput.value = '';
        await refreshTasks();
        showToast(`Added ${picked.length} task${picked.length === 1 ? '' : 's'}.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  };

  drawInlineProposed();

  capLlm?.addEventListener('change', () => {
    inlineCaptureUseLlm = capLlm.checked;
    if (capParseLabel) {
      capParseLabel.textContent = inlineCaptureUseLlm ? 'Parse & Slot with Gemma' : 'Fast Local Parse & Slot';
    }
  });

  const handleInstantAdd = async () => {
    const text = capInput.value.trim();
    if (!text) return;
    try {
      await api.createTask({
        title: text,
        description: '',
        category_slug: currentBlock?.category_slug || 'study',
        status: 'todo',
        priority: 'medium',
        estimate_minutes: 60,
        due_date: null,
        scheduled_day: todayIdx,
        scheduled_slot: nowInfo.slotIndex ?? null,
        subtasks: [],
      });
      capInput.value = '';
      await refreshTasks();
      showToast('Task added to today.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  root.querySelector('#today-cap-add-btn')?.addEventListener('click', handleInstantAdd);
  capInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleInstantAdd();
    }
  });

  root.querySelector('#today-cap-parse-btn')?.addEventListener('click', async (ev) => {
    const text = capInput.value.trim();
    if (!text) {
      showToast('Type a task or brain dump first.', 'error');
      capInput.focus();
      return;
    }
    const btn = ev.currentTarget;
    btn.disabled = true;
    capStatus.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
      inlineCaptureUseLlm ? 'Waking Gemma to parse tasks…' : 'Running local parser…'
    }</span></div>`;
    try {
      const res = await api.gemmaCapture(text, inlineCaptureUseLlm);
      inlineProposed = Array.isArray(res.proposed_tasks) ? res.proposed_tasks : [];
      inlineProposedMeta = `${res.used_llm ? `Gemma (${res.model})` : 'Fast Local'} · ${res.latency_ms ?? 0} ms`;
      capStatus.innerHTML = '';
      drawInlineProposed();
      refreshGemmaRuns();
    } catch (err) {
      capStatus.innerHTML = '';
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Daily Check-in bindings
  let energyVal = checkin.energy || 3;
  let moodVal = checkin.mood || 3;

  root.querySelectorAll('[data-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scale = btn.dataset.scale;
      const val = Number(btn.dataset.val);
      if (scale === 'energy') energyVal = val;
      if (scale === 'mood') moodVal = val;
      root.querySelectorAll(`[data-scale="${scale}"]`).forEach((b) => {
        b.classList.toggle('is-selected', Number(b.dataset.val) === val);
      });
    });
  });

  root.querySelector('#ci-save-btn')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    const payload = {
      energy: energyVal,
      mood: moodVal,
      top_priority: root.querySelector('#ci-priority').value.trim(),
      wins: root.querySelector('#ci-wins').value.trim(),
      blockers: root.querySelector('#ci-blockers').value.trim(),
      reflection: root.querySelector('#ci-reflection').value.trim(),
    };
    try {
      state.todayCheckin = await api.putCheckin(todayDate, payload);
      notify('checkin');
      showToast('Daily check-in saved.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // On-demand Briefing bindings
  root.querySelector('#brief-use-llm')?.addEventListener('change', (e) => {
    briefUseLlm = e.target.checked;
  });

  root.querySelectorAll('[data-run-brief]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.runBrief;
      const statusEl = root.querySelector('#today-brief-status');
      const contentEl = root.querySelector('#today-brief-content');
      btn.disabled = true;
      statusEl.innerHTML = `<div class="loading-banner"><span class="spinner"></span><span>${
        briefUseLlm ? `Waking Gemma for ${kind} brief…` : `Generating fast offline ${kind} brief…`
      }</span></div>`;
      try {
        const res = await api.gemmaBriefing(kind, briefUseLlm);
        state.lastBriefing = res;
        statusEl.innerHTML = '';
        contentEl.innerHTML = renderBriefHtml(res);
        refreshGemmaRuns();
        showToast(`${res.used_llm ? 'Gemma' : 'Offline'} brief ready.`, 'success');
      } catch (err) {
        statusEl.innerHTML = '';
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderBriefHtml(brief) {
  if (!brief) {
    return `<p class="field-hint" style="margin:0;">Generate an on-demand Morning or Evening brief. Gemma stays unloaded until requested.</p>`;
  }
  const priorities = Array.isArray(brief.priorities) ? brief.priorities : [];
  const warnings = Array.isArray(brief.warnings) ? brief.warnings : [];
  const micro = Array.isArray(brief.micro_adjustments) ? brief.micro_adjustments : [];
  return `
    <div class="brief-output">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:13.5px;">${escapeHtml(brief.title || 'Daily Brief')}</strong>
        <span class="tabular-nums" style="font-size:11px;color:var(--ink-muted);">${brief.used_llm ? escapeHtml(brief.model || 'Gemma') : 'Fast Offline'} · ${brief.latency_ms ?? 0} ms</span>
      </div>
      ${brief.summary ? `<p style="margin:0;font-size:13px;color:var(--ink-secondary);">${escapeHtml(brief.summary)}</p>` : ''}
      ${
        priorities.length
          ? `<div><p class="brief-subhead">Priorities</p><ul class="brief-list">${priorities.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul></div>`
          : ''
      }
      ${
        warnings.length
          ? `<div><p class="brief-subhead">Watch-outs</p><ul class="brief-list">${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`
          : ''
      }
      ${
        micro.length
          ? `<div><p class="brief-subhead">Micro-adjustments</p><ul class="brief-list">${micro.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul></div>`
          : ''
      }
    </div>
  `;
}
