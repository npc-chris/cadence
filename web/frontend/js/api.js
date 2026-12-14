/**
 * Cadence REST API Client — strictly aligned to API_CONTRACT.md.
 */

async function request(url, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const config = {
    headers: {
      'Accept': 'application/json',
      ...(options.body !== undefined && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  };

  if (config.body !== undefined && !isFormData && typeof config.body !== 'string') {
    config.body = JSON.stringify(config.body);
  }

  let response;
  try {
    response = await fetch(url, config);
  } catch (err) {
    throw new Error('Could not reach Cadence backend. Ensure the server is running.');
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === 'string') {
        message = data.detail;
      } else if (Array.isArray(data?.detail)) {
        message = data.detail.map((d) => d.msg || JSON.stringify(d)).join('; ');
      } else if (data?.message) {
        message = data.message;
      }
    } catch {
      // keep default message
    }
    throw new Error(message);
  }

  const ct = response.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return response.json();
  }
  return response.text();
}

export const api = {
  // Bootstrap
  bootstrap: () => request('/api/bootstrap'),

  // Timetable & Presets
  getBlocks: () => request('/api/blocks'),
  patchBlock: (id, payload) => request(`/api/blocks/${id}`, { method: 'PATCH', body: payload }),
  swapBlocks: (block_a_id, block_b_id) =>
    request('/api/blocks/swap', { method: 'POST', body: { block_a_id, block_b_id } }),
  bulkApplyBlocks: (changes, reason = '') =>
    request('/api/blocks/bulk-apply', { method: 'POST', body: { changes, reason } }),
  undoBlocks: () => request('/api/blocks/undo', { method: 'POST' }),
  resetDefaultBlocks: () => request('/api/blocks/reset-default', { method: 'POST' }),

  getPresets: () => request('/api/presets'),
  createPreset: (name, description = '') =>
    request('/api/presets', { method: 'POST', body: { name, description } }),
  applyPreset: (id) => request(`/api/presets/${id}/apply`, { method: 'POST' }),
  deletePreset: (id) => request(`/api/presets/${id}`, { method: 'DELETE' }),
  exportMarkdown: () => request('/api/export/markdown'),
  downloadIcs: () => {
    window.location.href = '/api/export/ics';
  },

  // Tasks
  getTasks: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.category_slug) qs.set('category_slug', params.category_slug);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/tasks${suffix}`);
  },
  createTask: (payload) => request('/api/tasks', { method: 'POST', body: payload }),
  patchTask: (id, payload) => request(`/api/tasks/${id}`, { method: 'PATCH', body: payload }),
  deleteTask: (id) => request(`/api/tasks/${id}`, { method: 'DELETE' }),

  // Focus Sessions
  getSessions: (days = 14) => request(`/api/sessions?days=${days}`),
  createSession: (payload) => request('/api/sessions', { method: 'POST', body: payload }),
  deleteSession: (id) => request(`/api/sessions/${id}`, { method: 'DELETE' }),

  // Daily Check-ins
  getCheckins: (days = 14) => request(`/api/checkins?days=${days}`),
  putCheckin: (date, payload) => request(`/api/checkins/${date}`, { method: 'PUT', body: payload }),

  // Analytics
  getAnalytics: () => request('/api/analytics'),

  // Settings
  getSettings: () => request('/api/settings'),
  putSettings: (payload) => request('/api/settings', { method: 'PUT', body: payload }),

  // On-Demand Gemma Engine
  gemmaStatus: () => request('/api/gemma/status'),
  gemmaUnload: () => request('/api/gemma/unload', { method: 'POST' }),
  gemmaRuns: () => request('/api/gemma/runs'),
  gemmaCapture: (text, use_llm) =>
    request('/api/gemma/capture', { method: 'POST', body: { text, use_llm } }),
  gemmaRebalance: (instruction, kitchen_windows, use_llm) =>
    request('/api/gemma/rebalance', {
      method: 'POST',
      body: {
        instruction,
        ...(kitchen_windows && kitchen_windows.length ? { kitchen_windows } : {}),
        use_llm,
      },
    }),
  gemmaBriefing: (kind, use_llm) =>
    request('/api/gemma/briefing', { method: 'POST', body: { kind, use_llm } }),
  gemmaChat: (message, history, use_llm) =>
    request('/api/gemma/chat', { method: 'POST', body: { message, history, use_llm } }),
  gemmaImportTimetable: (file, use_llm = false) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('use_llm', String(Boolean(use_llm)));
    return request('/api/gemma/import-timetable', { method: 'POST', body: fd });
  },
};
