/**
 * View 3: Tasks & Goals
 * Filter by category, priority, status, search; List vs 3-Column Board (drag-and-drop);
 * One-click complete, subtasks count, Start Focus jump to Today.
 */

import { api } from '../api.js';
import { openTaskModal } from '../components/modals.js';
import { icon } from '../icons.js';
import {
  categoryPillHtml,
  escapeHtml,
  focusOnTask,
  getDayMeta,
  getSlotMeta,
  notify,
  refreshTasks,
  showToast,
  state,
} from '../state.js';

let draggedTaskId = null;

export function renderTasksView(root, { navigate }) {
  const f = state.taskFilters;
  const allTasks = state.tasks;

  const filtered = allTasks.filter((t) => {
    if (f.category !== 'all' && t.category_slug !== f.category) return false;
    if (f.priority !== 'all' && t.priority !== f.priority) return false;
    if (f.status !== 'all' && t.status !== f.status) return false;
    if (f.search.trim()) {
      const q = f.search.trim().toLowerCase();
      const hit =
        (t.title || '').toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const openCount = allTasks.filter((t) => t.status !== 'done').length;
  const doneCount = allTasks.filter((t) => t.status === 'done').length;

  const catCounts = {};
  allTasks.forEach((t) => {
    catCounts[t.category_slug] = (catCounts[t.category_slug] || 0) + 1;
  });

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title"><span class="serif-accent">Tasks</span> &amp; Goals</h1>
        <p class="page-subtitle"><span class="tabular-nums">${openCount}</span> active · <span class="tabular-nums">${doneCount}</span> completed across your weekly focus domains.</p>
      </div>
      <div class="header-actions">
        <div class="segmented" role="tablist" aria-label="Task view mode">
          <button type="button" class="segmented-btn ${f.layout === 'list' ? 'is-active' : ''}" data-task-layout="list">${icon('list', 13)} List</button>
          <button type="button" class="segmented-btn ${f.layout === 'board' ? 'is-active' : ''}" data-task-layout="board">${icon('columns', 13)} Board</button>
        </div>
        <button type="button" id="tasks-create-btn" class="btn btn-primary">${icon('plus', 14)} New Task</button>
      </div>
    </div>

    <!-- Category Filter Strip -->
    <div class="filter-strip" role="group" aria-label="Filter tasks by category">
      <button type="button" class="filter-pill ${f.category === 'all' ? 'is-active' : ''}" data-filter-cat="all">
        All <span class="tabular-nums" style="opacity:0.75;">${allTasks.length}</span>
      </button>
      ${state.categories
        .filter((c) => !['meals', 'personal'].includes(c.slug) || catCounts[c.slug])
        .map(
          (c) => `
          <button type="button" class="filter-pill ${f.category === c.slug ? 'is-active' : ''}" data-filter-cat="${escapeHtml(c.slug)}">
            <span class="cat-dot cat-${escapeHtml(c.slug)}" style="background:var(--cat-${escapeHtml(c.slug)}-accent);"></span>
            <span>${escapeHtml(c.name)}</span>
            ${catCounts[c.slug] ? `<span class="tabular-nums" style="opacity:0.75;">${catCounts[c.slug]}</span>` : ''}
          </button>
        `
        )
        .join('')}
    </div>

    <!-- Search + Secondary Filters -->
    <div class="tasks-controls-bar">
      <div style="position:relative;flex:1;min-width:220px;max-width:360px;">
        <input id="tasks-search-input" class="input" type="search" value="${escapeHtml(f.search)}" placeholder="Search tasks…" />
      </div>
      <div class="toolbar-group">
        <select id="tasks-filter-priority" class="select select-sm" aria-label="Filter by priority">
          <option value="all" ${f.priority === 'all' ? 'selected' : ''}>All priorities</option>
          <option value="urgent" ${f.priority === 'urgent' ? 'selected' : ''}>Urgent</option>
          <option value="high" ${f.priority === 'high' ? 'selected' : ''}>High</option>
          <option value="medium" ${f.priority === 'medium' ? 'selected' : ''}>Medium</option>
          <option value="low" ${f.priority === 'low' ? 'selected' : ''}>Low</option>
        </select>
        ${
          f.layout === 'list'
            ? `
          <select id="tasks-filter-status" class="select select-sm" aria-label="Filter by status">
            <option value="all" ${f.status === 'all' ? 'selected' : ''}>All statuses</option>
            <option value="todo" ${f.status === 'todo' ? 'selected' : ''}>To Do</option>
            <option value="in_progress" ${f.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="done" ${f.status === 'done' ? 'selected' : ''}>Done</option>
          </select>
        `
            : ''
        }
      </div>
    </div>

    ${f.layout === 'board' ? renderBoardHtml(filtered) : renderListHtml(filtered)}
  `;

  // Bind controls
  root.querySelector('#tasks-create-btn')?.addEventListener('click', () => {
    openTaskModal(null, f.category !== 'all' ? { category_slug: f.category } : {});
  });

  root.querySelectorAll('[data-task-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      f.layout = btn.dataset.taskLayout;
      if (f.layout === 'board') f.status = 'all';
      notify('ui');
    });
  });

  root.querySelectorAll('[data-filter-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      f.category = btn.dataset.filterCat;
      notify('ui');
    });
  });

  root.querySelector('#tasks-filter-priority')?.addEventListener('change', (e) => {
    f.priority = e.target.value;
    notify('ui');
  });

  root.querySelector('#tasks-filter-status')?.addEventListener('change', (e) => {
    f.status = e.target.value;
    notify('ui');
  });

  const searchInput = root.querySelector('#tasks-search-input');
  searchInput?.addEventListener('input', (e) => {
    f.search = e.target.value;
    notify('ui');
    const refreshed = root.querySelector('#tasks-search-input');
    if (refreshed) {
      refreshed.focus();
      refreshed.setSelectionRange(refreshed.value.length, refreshed.value.length);
    }
  });

  // Bind task actions
  root.querySelectorAll('[data-task-check]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.taskCheck);
      const task = state.tasks.find((x) => x.id === id);
      if (!task) return;
      const nextStatus = task.status === 'done' ? 'todo' : 'done';
      try {
        await api.patchTask(id, { status: nextStatus });
        await refreshTasks();
        showToast(nextStatus === 'done' ? 'Marked done.' : 'Moved back to To Do.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  root.querySelectorAll('[data-task-edit]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.taskEdit);
      const task = state.tasks.find((x) => x.id === id);
      if (task) openTaskModal(task);
    });
  });

  root.querySelectorAll('[data-task-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.taskFocus);
      const task = state.tasks.find((x) => x.id === id);
      if (task) {
        focusOnTask(task);
        navigate('today');
      }
    });
  });

  root.querySelectorAll('[data-task-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.taskDelete);
      try {
        await api.deleteTask(id);
        await refreshTasks();
        showToast('Task deleted.', 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Board drag-and-drop between columns
  if (f.layout === 'board') {
    root.querySelectorAll('.kanban-card[data-task-id]').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        draggedTaskId = Number(card.dataset.taskId);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(draggedTaskId));
      });
      card.addEventListener('dragend', () => {
        draggedTaskId = null;
        root.querySelectorAll('.is-drop-over').forEach((c) => c.classList.remove('is-drop-over'));
      });
    });

    root.querySelectorAll('.kanban-col[data-status-col]').forEach((col) => {
      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        col.classList.add('is-drop-over');
      });
      col.addEventListener('dragleave', () => col.classList.remove('is-drop-over'));
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('is-drop-over');
        const id = draggedTaskId || Number(e.dataTransfer.getData('text/plain'));
        const newStatus = col.dataset.statusCol;
        const task = state.tasks.find((x) => x.id === id);
        if (!task || task.status === newStatus) return;
        try {
          await api.patchTask(id, { status: newStatus });
          await refreshTasks();
          showToast(`Moved "${task.title}" to ${statusLabel(newStatus)}.`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }
}

function statusLabel(s) {
  if (s === 'in_progress') return 'In Progress';
  if (s === 'done') return 'Done';
  return 'To Do';
}

function formatTaskMeta(t) {
  const bits = [];
  if (t.estimate_minutes) bits.push(`<span class="tabular-nums">${t.estimate_minutes}m</span>`);
  if (t.due_date) bits.push(`<span class="tabular-nums">Due ${escapeHtml(t.due_date)}</span>`);
  if (t.scheduled_day !== null && t.scheduled_day !== undefined) {
    const slotText =
      t.scheduled_slot !== null && t.scheduled_slot !== undefined
        ? ` · ${escapeHtml(getSlotMeta(t.scheduled_slot).label)}`
        : '';
    bits.push(`<span>${getDayMeta(t.scheduled_day).short}${slotText}</span>`);
  }
  if (Array.isArray(t.subtasks) && t.subtasks.length) {
    const done = t.subtasks.filter((s) => s.done).length;
    bits.push(`<span class="tabular-nums">${done}/${t.subtasks.length} steps</span>`);
  }
  return bits.join('<span>·</span>');
}

function renderListHtml(tasks) {
  if (!tasks.length) {
    return `
      <section class="panel empty-state">
        <p class="empty-state-title">No tasks match these filters</p>
        <p class="empty-state-text">Create a task directly, or press K to brain-dump tasks and slot them into your timetable.</p>
      </section>
    `;
  }

  return `
    <section class="panel task-list-table" aria-label="Task list">
      ${tasks
        .map(
          (t) => `
        <div class="task-row ${t.status === 'done' ? 'is-done' : ''}">
          <button type="button" class="task-check-btn ${t.status === 'done' ? 'is-checked' : ''}" data-task-check="${t.id}" aria-label="Toggle task complete">
            ${t.status === 'done' ? icon('check', 11) : ''}
          </button>

          <div class="task-info">
            <div class="task-title-line">
              <span class="task-title" data-task-edit="${t.id}">${escapeHtml(t.title)}</span>
              ${categoryPillHtml(t.category_slug)}
              <span class="priority-badge priority-${escapeHtml(t.priority)}">${escapeHtml(t.priority)}</span>
              ${t.status === 'in_progress' ? `<span class="cat-pill">In Progress</span>` : ''}
            </div>
            <div class="task-meta-line">${formatTaskMeta(t)}</div>
          </div>

          <div class="task-row-actions">
            ${
              t.status !== 'done'
                ? `<button type="button" class="btn btn-xs" data-task-focus="${t.id}" title="Start focus timer on this task">${icon('play', 11)} Focus</button>`
                : ''
            }
            <button type="button" class="icon-btn icon-btn-subtle" data-task-edit="${t.id}" aria-label="Edit task">${icon('edit', 14)}</button>
            <button type="button" class="icon-btn icon-btn-subtle" data-task-delete="${t.id}" aria-label="Delete task">${icon('trash', 14)}</button>
          </div>
        </div>
      `
        )
        .join('')}
    </section>
  `;
}

function renderBoardHtml(tasks) {
  const cols = [
    { key: 'todo', title: 'To Do' },
    { key: 'in_progress', title: 'In Progress' },
    { key: 'done', title: 'Done' },
  ];

  return `
    <div class="kanban-board">
      ${cols
        .map((col) => {
          const items = tasks.filter((t) => t.status === col.key);
          return `
            <section class="kanban-col" data-status-col="${col.key}" aria-label="${col.title} column">
              <div class="kanban-col-head">
                <span class="kanban-col-title">${col.title}</span>
                <span class="nav-badge tabular-nums">${items.length}</span>
              </div>
              ${
                items.length
                  ? items
                      .map(
                        (t) => `
                      <article class="kanban-card" draggable="true" data-task-id="${t.id}">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                          ${categoryPillHtml(t.category_slug)}
                          <span class="priority-badge priority-${escapeHtml(t.priority)}">${escapeHtml(t.priority)}</span>
                        </div>
                        <div class="task-title" data-task-edit="${t.id}" style="line-height:1.35;">${escapeHtml(t.title)}</div>
                        <div class="task-meta-line">${formatTaskMeta(t)}</div>
                        <div class="kanban-card-foot">
                          <button type="button" class="btn btn-xs btn-ghost" data-task-edit="${t.id}">Edit</button>
                          ${
                            t.status !== 'done'
                              ? `<button type="button" class="btn btn-xs" data-task-focus="${t.id}">${icon('play', 11)} Focus</button>`
                              : `<span style="font-size:11px;color:var(--status-success);">Completed</span>`
                          }
                        </div>
                      </article>
                    `
                      )
                      .join('')
                  : `<div class="empty-state" style="padding:18px 8px;"><p class="field-hint" style="margin:0;">Drop tasks here</p></div>`
              }
            </section>
          `;
        })
        .join('')}
    </div>
  `;
}
