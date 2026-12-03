// ============================================================
// INSTRUCTOR INLINE EDITING — used by the trainer list on the Trainers tab.
// Click pencil → row converts to <input>; Enter/blur saves; Esc cancels.
// Click eye toggles visibility (db.hiddenInstructors flag).
// ============================================================

// Begin inline-rename: replace the row's name span with an input. Triggered by ✏ click.
// Save only on explicit Enter; Esc cancels. blur-commit was removed (v61) because random
// outside clicks would silently trigger a rename — too easy to fat-finger.
function startInstructorInlineEdit(name, rowEl) {
  const nameSpan = rowEl.querySelector('.trainer-row-name');
  if (!nameSpan) return;
  // Build an input that takes the same visual slot. Stop click propagation so the row's
  // selectTrainer doesn't fire when user clicks inside the input.
  const input = document.createElement('input');
  input.type = 'text';
  input.value = name;
  input.className = 'trainer-row-edit-input';
  input.onclick = e => e.stopPropagation();
  input.onkeydown = e => {
    if (e.key === 'Enter')      { e.preventDefault(); commitInstructorInlineEdit(name, input); }
    else if (e.key === 'Escape'){ e.preventDefault(); cancelInstructorInlineEdit(input, name, nameSpan); }
  };
  nameSpan.replaceWith(input);
  input.focus();
  input.select();
}

function cancelInstructorInlineEdit(input, oldName, nameSpan) {
  // Re-render is the simplest restore — just rerun the list builder
  renderTrainersList();
}

async function commitInstructorInlineEdit(oldName, input) {
  const newName = input.value.trim();
  // No-op if empty or unchanged
  if (!newName || newName === oldName) {
    renderTrainersList();
    return;
  }
  // Detect merge: does any record already have this exact name?
  const isMerge = activeRecords().some(r => (r.instructor || '').trim() === newName);
  if (isMerge) {
    if (!confirm(`Тренер «${newName}» уже существует. Объединить записи под этим именем?`)) {
      renderTrainersList();
      return;
    }
  }
  try {
    await renameInstructor(oldName, newName);
  } catch (e) {
    toast('Ошибка: ' + e.message, 'error');
    renderTrainersList();
    return;
  }
  // If we were viewing the renamed trainer, follow the name change in the detail view
  if (selectedTrainer === oldName) selectedTrainer = newName;
  markDirty();
  // Save immediately — same reason as in deleteTrainer.
  try { await saveDB({ silent: true }); } catch (e) { console.warn('Save after rename failed:', e); }
  refreshAll();
  toast(isMerge
    ? `Объединено с «${newName}»`
    : `Переименовано: «${oldName}» → «${newName}»`,
    'success');
}

// One-click hide / unhide via eye icon.
async function toggleInstructorHidden(name) {
  const currentlyHidden = isInstructorHidden(name);
  setInstructorHidden(name, !currentlyHidden);
  // If we hid the currently selected trainer, clear selection so the detail panel doesn't
  // keep showing them.
  if (!currentlyHidden && selectedTrainer === name) selectedTrainer = null;
  markDirty();
  // Save immediately — same reason as in deleteTrainer.
  try { await saveDB({ silent: true }); } catch (e) { console.warn('Save after hide toggle failed:', e); }
  refreshAll();
  toast(currentlyHidden ? `«${name}» снова в активных` : `«${name}» скрыт`, 'success');
}

// Summary-mode eye toggle: writes the global hiddenInstructorsSummary list and persists it
// to the VR row directly (saveDB is blocked in summary mode).
async function toggleInstructorHiddenSummary(name) {
  const currentlyHidden = isInstructorHiddenSummary(name);
  setInstructorHiddenSummary(name, !currentlyHidden);
  if (!currentlyHidden && selectedTrainer === name) selectedTrainer = null;
  const ok = await persistHiddenInstructorsSummary();
  refreshAll();
  if (!ok) { toast('Не удалось сохранить — изменение только локально', 'error'); return; }
  toast(currentlyHidden ? `«${name}» снова в общем дашборде` : `«${name}» скрыт в общем дашборде`, 'success');
}

// Permanently delete a trainer: unlinks them from all their records (records stay in the
// journal with no instructor) and removes from db.instructors / db.hiddenInstructors.
// Records themselves are NEVER deleted — only the instructor attribution is cleared.
async function deleteTrainer() {
  const name = selectedTrainer;
  if (!name) return;
  const cnt = activeRecords().filter(r => (r.instructor||'').trim() === name).length;
  const msg = cnt > 0
    ? `Удалить тренера «${name}»?\n\nБудет откреплён от ${cnt} записей — сами записи останутся в журнале, но без инструктора.\n\nЭто действие необратимо.`
    : `Удалить тренера «${name}»?\n\nЗаписей с ним нет — удаление безопасно.`;
  if (!confirm(msg)) return;
  try {
    // renameInstructor(name, '') will: PATCH instructor=null on cloud records, mirror locally,
    // remove from db.instructors, drop hidden flag for this name.
    await renameInstructor(name, '');
  } catch (e) {
    toast('Ошибка: ' + e.message, 'error');
    return;
  }
  // Safety: ensure removed from db.instructors even if records were already empty
  if (db.instructors) db.instructors = db.instructors.filter(i => i !== name);
  if (db.hiddenInstructors) delete db.hiddenInstructors[name];
  selectedTrainer = null;
  markDirty();
  // Save immediately, don't wait for the 3s autosave debounce. Otherwise a quick page reload
  // or background poll can revert db.instructors / db.hiddenInstructors to the cloud version,
  // even though the records were already PATCHed and now have no owner.
  try { await saveDB({ silent: true }); } catch (e) { console.warn('Save after delete failed:', e); }
  refreshAll();
  toast(`Тренер «${name}» удалён`, 'success');
}

async function loadHistory() {
  const tbody = document.getElementById('historyBody');
  tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text3);padding:30px">Загрузка истории…</td></tr>';
  try {
    // PostgREST `or` filter: tool_type=current OR tool_type IS NULL. NULL = pre-v62 legacy
    // entries that were written before the column existed; show them in every tool's history
    // since we can't tell which tool they belonged to.
    const filter = `or=(tool_type.eq.${currentTool},tool_type.is.null)`;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/audit_log?select=action,summary,created_at,tool_type&${filter}&order=created_at.desc&limit=500`,
      { headers: SB_HEADERS }
    );
    if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + escapeHTML(await res.text()));
    historyCache = await res.json();
    renderHistory();
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:var(--red);padding:30px">Ошибка: ${e.message}</td></tr>`;
  }
}

function renderHistory() {
  const tbody = document.getElementById('historyBody');
  const search = (document.getElementById('historySearch')?.value || '').toLowerCase();
  const action = document.getElementById('historyFilterAction')?.value || '';

  let events = historyCache;
  if (action) events = events.filter(e => (e.action||'') === action);
  if (search) events = events.filter(e => (e.summary||'').toLowerCase().includes(search));

  if (!events.length) {
    tbody.innerHTML = '<tr><td colspan="3"><div class="empty-state"><div class="empty-icon"><i class="ti ti-history"></i></div><strong>Нет событий</strong><p>История изменений появится после сохранений</p></div></td></tr>';
    return;
  }

  const actionLabels = {
    add: '<i class="ti ti-plus"></i> Добавление', update: '<i class="ti ti-pencil"></i> Изменение', delete: '<i class="ti ti-trash"></i> Удаление',
    restore: '<i class="ti ti-arrow-back-up"></i> Восстановление', rename: '<i class="ti ti-pencil"></i> Переименование', import: '<i class="ti ti-download"></i> Импорт'
  };
  const actionBadges = {
    add: 'badge-green', update: 'badge-blue', delete: 'badge-red',
    restore: 'badge-green', rename: 'badge-gold', import: 'badge-blue'
  };

  tbody.innerHTML = events.map(e => {
    const dt = new Date(e.created_at);
    const dateStr = `${formatDate(dt.toISOString().slice(0,10))} ${dt.toTimeString().slice(0,5)}`;
    const label = actionLabels[e.action] || e.action || '?';
    const badge = actionBadges[e.action] || 'badge-blue';
    return `<tr>
      <td class="mono" style="font-size:12px">${dateStr}</td>
      <td><span class="badge ${badge}">${label}</span></td>
      <td>${escapeHTML(e.summary||'—')}</td>
    </tr>`;
  }).join('');
}

// ============================================================
// ТРЕНЕРЫ (Trainers / Instructors page)
// ============================================================
let selectedTrainer = null;       // currently displayed trainer name
let trainerCharts = {};           // Chart.js instances for trainer page

// Build sorted list of all trainers who have records, by count desc then alphabetically.
function getAllTrainers() {
  const counts = {};
  activeRecordsForView().forEach(r => {
    const name = (r.instructor||'').trim();
    if (name) counts[name] = (counts[name]||0) + 1;
  });
  // Per-tool mode filters by db.hiddenInstructors. Summary mode filters by the global
  // hiddenInstructorsSummary list (managed via the eye icon in summary mode itself).
  return Object.entries(counts)
    .filter(([name]) => summaryMode ? !isInstructorHiddenSummary(name) : !isInstructorHidden(name))
    .sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0],'ru'));
}

function renderTrainersList() {
  const trainers = getAllTrainers();
  document.getElementById('trainersCount').textContent = trainers.length;
  const list = document.getElementById('trainersList');

  // Collect hidden trainers separately. They have records but are flagged hidden.
  // We can't get them from getAllTrainers (it filters hidden out), so compute fresh.
  // Per-tool uses db.hiddenInstructors; summary uses the global hiddenInstructorsSummary.
  const hiddenCounts = {};
  const isHidden = summaryMode ? isInstructorHiddenSummary : isInstructorHidden;
  activeRecordsForView().forEach(r => {
    const name = (r.instructor || '').trim();
    if (name && isHidden(name)) hiddenCounts[name] = (hiddenCounts[name] || 0) + 1;
  });
  const hidden = Object.entries(hiddenCounts).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0],'ru'));

  // Single row template — used for both visible and hidden lists.
  // Layout: [name | count | 👁 eye | ✏ pencil]. Both icons stop click propagation so
  // they don't trigger selectTrainer.
  // Eye toggles hidden state: per-tool flag in normal mode, global list in summary.
  // Rename (pencil) is a mutation — only available per-tool (summary is otherwise read-only).
  const renderRow = (name, cnt, isHidden) => {
    const safe = name.replace(/'/g, "\\'");
    const isActive = name === selectedTrainer ? 'active' : '';
    const opacity = isHidden ? 'opacity:0.55' : '';
    const eyeIcon = isHidden ? '<i class="ti ti-eye-off"></i>' : '<i class="ti ti-eye"></i>';
    const eyeTitle = isHidden ? 'Показать тренера' : 'Скрыть тренера';
    const toggleFn = summaryMode ? 'toggleInstructorHiddenSummary' : 'toggleInstructorHidden';
    const pencil = summaryMode ? '' : `
        <button onclick="event.stopPropagation();startInstructorInlineEdit('${safe}', this.closest('.trainer-row'))" title="Переименовать тренера" class="trainer-row-icon"><i class="ti ti-pencil"></i></button>`;
    const actions = `
        <button onclick="event.stopPropagation();${toggleFn}('${safe}')" title="${eyeTitle}" class="trainer-row-icon">${eyeIcon}</button>${pencil}`;
    return `<div class="trainer-row ${isActive}" onclick="selectTrainer('${safe}')" style="${opacity}">
      <span class="trainer-row-name">${escapeHTML(name)}</span>
      <span style="display:inline-flex;align-items:center;gap:8px">
        <span class="trainer-row-count">${cnt}</span>${actions}
      </span>
    </div>`;
  };

  let html = '';
  if (!trainers.length && !hidden.length) {
    html = '<div class="empty-state" style="padding:30px 20px"><p>Нет тренеров</p></div>';
  } else {
    html = trainers.map(([name, cnt]) => renderRow(name, cnt, false)).join('');
    if (hidden.length) {
      html += `
        <details style="margin-top:8px;border-top:1px dashed var(--border);padding-top:6px">
          <summary style="cursor:pointer;font-size:11px;color:var(--text3);user-select:none;padding:6px 14px">
            Скрытые тренеры (${hidden.length})
          </summary>
          <div>
            ${hidden.map(([name, cnt]) => renderRow(name, cnt, true)).join('')}
          </div>
        </details>`;
    }
  }
  list.innerHTML = html;
}

// Persisted trainer-filter state. Per (tool, trainer-name) tuple; survives F5 and tool switch.
// Stored as a single localStorage key with a JSON map: { "vr|Иванов": {...}, "welder|...": {...} }
const TRAINER_FILTERS_KEY = 'vr_trainer_filters_v1';
function trainerFiltersAll() {
  try { return JSON.parse(localStorage.getItem(TRAINER_FILTERS_KEY) || '{}'); }
  catch { return {}; }
}
function trainerFilterKey(name) {
  // In summary mode, filters belong to a different namespace — the trainer's record
  // set is cross-tool, so a year/enterprise that's valid in summary may not exist
  // in a single per-tool view. Storing under "summary|" keeps the two worlds separate.
  const scope = summaryMode ? 'summary' : currentTool;
  return `${scope}|${name}`;
}
function saveTrainerFilters() {
  if (!selectedTrainer) return;
  const state = {
    year:       document.getElementById('t_filterYear')?.value || '',
    month:      document.getElementById('t_filterMonth')?.value || '',
    dateExact:  document.getElementById('t_dateExact')?.value || '',
    dateFrom:   document.getElementById('t_dateFrom')?.value || '',
    dateTo:     document.getElementById('t_dateTo')?.value || '',
    rangeMode:  document.getElementById('t_dateFilterRange')?.style.display !== 'none',
    enterprises: getChipMultiValues('t_enterprise'),
    toolFilter: trainerToolFilter
  };
  const all = trainerFiltersAll();
  all[trainerFilterKey(selectedTrainer)] = state;
  try { localStorage.setItem(TRAINER_FILTERS_KEY, JSON.stringify(all)); }
  catch { /* quota — silently drop, filters just won't survive next F5 */ }
}
function restoreTrainerFilters() {
  if (!selectedTrainer) return;
  const all = trainerFiltersAll();
  const state = all[trainerFilterKey(selectedTrainer)];
  if (!state) return;
  const setVal = (id, v) => { const el = document.getElementById(id); if (el && v) el.value = v; };
  setVal('t_filterYear', state.year);
  setVal('t_filterMonth', state.month);
  setVal('t_dateExact', state.dateExact);
  setVal('t_dateFrom', state.dateFrom);
  setVal('t_dateTo', state.dateTo);
  if (state.rangeMode) toggleTrainerDateRange(true);
  trainerToolFilter = state.toolFilter || '';
  // Chip-multi: container exists (just rendered), push values into its state directly
  if (Array.isArray(state.enterprises) && state.enterprises.length) {
    const container = document.getElementById('t_enterprise');
    if (container && chipMultiState.has(container)) {
      const arr = chipMultiState.get(container);
      state.enterprises.forEach(v => { if (!arr.includes(v)) arr.push(v); });
      renderChipMulti(container, refreshTrainerData);
    }
  }
}

function selectTrainer(name) {
  selectedTrainer = name;
  drillState['t_chartMonths'] = null;
  trainerToolFilter = '';
  renderTrainersList();
  renderTrainerDetail();
}

function renderTrainerDetail() {
  const detail = document.getElementById('trainerDetail');
  if (!selectedTrainer) return;

  // Build filter options based on this trainer's records
  const allTrainerRecs = activeRecordsForView().filter(r => (r.instructor||'').trim() === selectedTrainer);
  const enterprises = [...new Set(allTrainerRecs.map(r => r.enterprise).filter(Boolean))].sort();

  // In summary mode the per-tool breakdown chips ("VR: 42 · Soldamatic: 7") are
  // populated by refreshTrainerData() so they track the active filters; here we
  // just reserve the container.
  const toolBreakdownChips = summaryMode ? '<span id="t_toolBreakdown"></span>' : '';

  // Mutation controls (delete trainer) — hidden in summary mode.
  const deleteBtn = summaryMode ? '' :
    `<button class="btn btn-secondary pdf-hide" onclick="deleteTrainer()" title="Удалить тренера" style="color:var(--red);border-color:var(--red)"><i class="ti ti-trash"></i> Удалить тренера</button>`;

  // Render shell with filters; data goes in next call
  detail.innerHTML = `
    <div class="trainer-header">
      <div>
        <div class="trainer-name">${escapeHTML(selectedTrainer)}</div>
        <button class="btn btn-secondary btn-sm pdf-hide" onclick="editTrainerInitials()" title="Метка тренера в календаре" style="margin:4px 0">Метка в календаре: <strong>${escapeHTML(trainerInitials(selectedTrainer))}</strong></button>
        <div class="trainer-stats">
          <div class="trainer-stat">Всего обучений: <strong id="t_totalCount">—</strong></div>
          ${toolBreakdownChips}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        ${deleteBtn}
        <button class="btn btn-secondary pdf-hide" onclick="openPDFModal('trainer')"><i class="ti ti-file-text"></i> Экспорт в PDF</button>
      </div>
    </div>

    <div class="filter-row pdf-hide">
      <!-- Date filter: single date by default, toggle to range (mirrors journal) -->
      <div id="t_dateFilterSingle" style="display:flex;gap:6px;align-items:center">
        <input type="date" class="filter-select" id="t_dateExact" onchange="refreshTrainerData()" style="min-width:150px" title="Фильтр по дате">
        <button class="btn btn-secondary btn-sm" onclick="toggleTrainerDateRange(true)" title="Диапазон дат"><i class="ti ti-calendar"></i> Диапазон</button>
      </div>
      <div id="t_dateFilterRange" style="display:none;gap:6px;align-items:center">
        <input type="date" class="filter-select" id="t_dateFrom" onchange="refreshTrainerData()" style="min-width:140px" title="С">
        <span style="color:var(--text3);font-size:12px">—</span>
        <input type="date" class="filter-select" id="t_dateTo" onchange="refreshTrainerData()" style="min-width:140px" title="По">
        <button class="btn btn-secondary btn-sm" onclick="toggleTrainerDateRange(false)" title="Одна дата"><i class="ti ti-x"></i></button>
      </div>
      <select class="filter-select" id="t_filterYear" onchange="refreshTrainerData()" style="min-width:110px">
        <option value="">Все годы</option>
      </select>
      <select class="filter-select" id="t_filterMonth" onchange="refreshTrainerData()">
        <option value="">Все месяцы</option>
        ${MONTHS.map(m => `<option value="${m}">${m}</option>`).join('')}
      </select>
      <div class="chip-multi" id="t_enterprise">
        <input type="text" class="chip-multi-input" placeholder="Все предприятия" list="t_enterpriseList" autocomplete="off">
        <datalist id="t_enterpriseList">
          ${enterprises.map(e => `<option value="${e.replace(/"/g,'&quot;')}">`).join('')}
        </datalist>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="resetTrainerFilters()"><i class="ti ti-x"></i> Сброс</button>
    </div>

    <div class="trainer-charts-row" data-pdf-section="t_charts" data-pdf-label="Графики (по месяцам и предприятиям)">
      <div>
        <div class="trainer-section-title" id="t_chartMonthsTitle">Обучено по месяцам</div>
        <canvas id="t_chartMonths"></canvas>
      </div>
      <div>
        <div class="trainer-section-title">По предприятиям</div>
        <canvas id="t_chartEnterprises"></canvas>
      </div>
    </div>

    <div class="trainer-section" data-pdf-section="t_topCourses" data-pdf-label="Топ курсов">
      <div class="trainer-section-title">Топ курсов</div>
      <div id="t_topCourses"></div>
    </div>

    <div class="trainer-section" data-pdf-section="t_recent" data-pdf-label="Последние обучения" data-pdf-default="off">
      <div class="trainer-section-title">Последние обучения</div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>Дата</th><th>Предприятие</th><th>Таб. №</th><th>ФИО</th><th>Курс</th><th>%</th></tr>
          </thead>
          <tbody id="t_recentBody"></tbody>
        </table>
      </div>
    </div>
  `;

  // Wire up the chip-multi enterprise filter (the container is freshly rendered)
  setupChipMulti('t_enterprise', refreshTrainerData);

  // Populate years dropdown — must happen after render since the select is recreated each time
  const yearsForTrainer = [...new Set(activeRecordsForView()
    .filter(r => (r.instructor||'').trim() === selectedTrainer)
    .map(recordYear).filter(Boolean))].sort().reverse();
  const yearSel = document.getElementById('t_filterYear');
  if (yearSel) {
    yearSel.innerHTML = `<option value="">Все годы</option>` +
      yearsForTrainer.map(y => `<option value="${y}">${y}</option>`).join('');
  }

  // Restore persisted filter state for this trainer (per tool). Must happen AFTER the year
  // dropdown is populated and AFTER chip-multi setup, since restoreTrainerFilters writes
  // into both.
  restoreTrainerFilters();

  refreshTrainerData();
}

// Apply trainer filters and re-render charts/tables. Doesn't re-render the shell.
function refreshTrainerData() {
  if (!selectedTrainer) return;

  // Persist current filter values to localStorage so they survive F5 / tool switch / re-select.
  saveTrainerFilters();

  // Pull values from the journal-style filter row
  const year       = document.getElementById('t_filterYear')?.value || '';
  const month      = document.getElementById('t_filterMonth')?.value || '';
  const rangeMode  = document.getElementById('t_dateFilterRange')?.style.display !== 'none';
  const dateExact  = !rangeMode ? (document.getElementById('t_dateExact')?.value || '') : '';
  const dateFrom   =  rangeMode ? (document.getElementById('t_dateFrom')?.value  || '') : '';
  const dateTo     =  rangeMode ? (document.getElementById('t_dateTo')?.value    || '') : '';
  const entFilters = getChipMultiValues('t_enterprise');

  const recs = activeRecordsForView().filter(r => {
    if ((r.instructor||'').trim() !== selectedTrainer) return false;
    if (dateExact && r.date !== dateExact) return false;
    if (dateFrom && (!r.date || r.date < dateFrom)) return false;
    if (dateTo && (!r.date || r.date > dateTo)) return false;
    if (year && recordYear(r) !== year) return false;
    if (month && monthFromDate(r) !== month) return false;
    if (entFilters.length && !entFilters.includes(r.enterprise)) return false;
    if (trainerToolFilter && r.toolType !== trainerToolFilter) return false;
    return true;
  });

  document.getElementById('t_totalCount').textContent = recs.length;

  // Per-tool breakdown chips (summary mode) — counts are computed from the set
  // filtered by everything EXCEPT the tool filter, so all tools stay visible and
  // clickable even when one is active. Clicking a chip toggles trainerToolFilter.
  const toolBreakdownEl = document.getElementById('t_toolBreakdown');
  if (toolBreakdownEl) {
    const recsNoTool = activeRecordsForView().filter(r => {
      if ((r.instructor||'').trim() !== selectedTrainer) return false;
      if (dateExact && r.date !== dateExact) return false;
      if (dateFrom && (!r.date || r.date < dateFrom)) return false;
      if (dateTo && (!r.date || r.date > dateTo)) return false;
      if (year && recordYear(r) !== year) return false;
      if (month && monthFromDate(r) !== month) return false;
      if (entFilters.length && !entFilters.includes(r.enterprise)) return false;
      return true;
    });
    const perTool = TOOL_ORDER.map(t => ({
      tool: t,
      label: toolLabel(t),
      count: recsNoTool.filter(r => r.toolType === t).length,
      color: TOOL_COLORS[t] || '#888'
    })).filter(x => x.count > 0);
    toolBreakdownEl.innerHTML = perTool.map(x => {
      const active = trainerToolFilter === x.tool;
      return `
      <div class="trainer-stat" role="button" tabindex="0" onclick="toggleTrainerToolFilter('${x.tool}')"
        style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;${active ? `outline:2px solid ${x.color};outline-offset:-1px` : ''}">
        <span style="width:8px;height:8px;border-radius:2px;background:${x.color};display:inline-block"></span>
        ${escapeHTML(x.label)}: <strong>${x.count}</strong>
      </div>`;
    }).join('');
  }

  // Update trainer months chart title to indicate what period is being shown
  const tTitle = document.getElementById('t_chartMonthsTitle');
  if (tTitle) {
    let periodLabel = '';
    if (year)            periodLabel = ` · ${year}`;
    else if (dateExact)  periodLabel = ` · ${dateExact}`;
    else if (dateFrom && dateTo) periodLabel = ` · ${dateFrom.slice(0,4) === dateTo.slice(0,4) ? dateFrom.slice(0,4) : dateFrom.slice(0,4) + '–' + dateTo.slice(0,4)}`;
    else if (dateFrom)   periodLabel = ` · с ${dateFrom.slice(0,4)}`;
    else if (dateTo)     periodLabel = ` · до ${dateTo.slice(0,4)}`;
    else {
      // No date/year filter — warn if data spans multiple years
      const years = [...new Set(recs.map(r => recordYear(r)).filter(Boolean))];
      if (years.length > 1) periodLabel = ` · ${years.sort()[0]}–${years.sort().reverse()[0]} (смешанные годы)`;
    }
    tTitle.textContent = 'Обучено по месяцам' + periodLabel;
  }

  // Months chart — stacked by enterprise (top-8 + "Прочие"), same logic as dashboard.
  // Drill-down enabled only when the visible data is a single year (explicit year
  // filter, or all records happen to fall in one year). Otherwise a day axis is ambiguous.
  const tYears = [...new Set(recs.map(r => recordYear(r)).filter(Boolean))];
  const tDrillEnabled = !!year || tYears.length === 1;
  const tDrillOpts = {
    titleId: 't_chartMonthsTitle',
    drillMonth: tDrillEnabled ? (drillState['t_chartMonths'] ?? null) : null,
    onMonthClick: tDrillEnabled ? (monthIdx) => {
      drillState['t_chartMonths'] = monthIdx;
      refreshTrainerData();
    } : undefined,
    redraw: () => { drillState['t_chartMonths'] = null; refreshTrainerData(); },
  };
  if (!tDrillEnabled) drillState['t_chartMonths'] = null;
  updateStackedBarChart('t_chartMonths', recs, trainerCharts, tDrillOpts);

  // Enterprises donut (registered in trainerCharts so it's destroyed/redrawn properly on filter change)
  const entCounts = {};
  recs.forEach(r => { if (r.enterprise) entCounts[r.enterprise] = (entCounts[r.enterprise]||0)+1; });
  const entSorted = Object.entries(entCounts).sort((a,b)=>b[1]-a[1]).slice(0,8);
  updateDonut('t_chartEnterprises', entSorted.map(e=>e[0]), entSorted.map(e=>e[1]), trainerCharts);

  // Top courses (HTML/CSS bars)
  const coCounts = {};
  recs.forEach(r => { const c = (r.course||'').trim(); if (c) coCounts[c] = (coCounts[c]||0)+1; });
  const coSorted = Object.entries(coCounts).sort((a,b)=>b[1]-a[1]).slice(0,10);
  renderHTMLBarChart('t_topCourses', coSorted.map(e=>e[0]), coSorted.map(e=>e[1]), '#5b4ed1');

  // Recent records (last 30) — sorted by date desc, then createdAt desc for stability
  const recent = recs.slice().sort((a, b) => {
    const d = (b.date || '').localeCompare(a.date || '');
    if (d !== 0) return d;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  }).slice(0, 30);
  const tbody = document.getElementById('t_recentBody');
  if (!recent.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text3);padding:30px">Нет записей</td></tr>';
  } else {
    tbody.innerHTML = recent.map(r => `<tr>
      <td class="mono">${formatDate(r.date)}</td>
      <td>${escapeHTML(r.enterprise||'—')}</td>
      <td class="mono">${escapeHTML(r.tabNumber||'—')}</td>
      <td>${escapeHTML(r.fullName||'—')}</td>
      <td>${escapeHTML(r.course||'—')}</td>
      <td><span class="badge ${(r.completion||0)>=80?'badge-green':(r.completion||0)>=60?'badge-gold':'badge-red'}">${r.completion||0}%</span></td>
    </tr>`).join('');
  }
}

// Toggle the per-tool filter on the trainer card. Clicking the active chip clears it.
function toggleTrainerToolFilter(tool) {
  trainerToolFilter = (trainerToolFilter === tool) ? '' : tool;
  drillState['t_chartMonths'] = null; // tool change invalidates any month drill-down
  refreshTrainerData();
}

// Switch trainer date filter between single-date and range modes.
// Mirrors toggleDateRange in the journal — same shape, different IDs.
function toggleTrainerDateRange(useRange) {
  const single = document.getElementById('t_dateFilterSingle');
  const range  = document.getElementById('t_dateFilterRange');
  if (!single || !range) return;
  if (useRange) {
    document.getElementById('t_dateExact').value = '';
    single.style.display = 'none';
    range.style.display  = 'flex';
  } else {
    document.getElementById('t_dateFrom').value = '';
    document.getElementById('t_dateTo').value   = '';
    range.style.display  = 'none';
    single.style.display = 'flex';
  }
  refreshTrainerData();
}

function resetTrainerFilters() {
  // Reset every filter on the trainer card to its default state
  const yr = document.getElementById('t_filterYear');
  if (yr) yr.value = '';
  const mo = document.getElementById('t_filterMonth');
  if (mo) mo.value = '';
  // Date filters: clear both modes and snap back to single-date view
  if (document.getElementById('t_dateExact')) document.getElementById('t_dateExact').value = '';
  if (document.getElementById('t_dateFrom'))  document.getElementById('t_dateFrom').value = '';
  if (document.getElementById('t_dateTo'))    document.getElementById('t_dateTo').value = '';
  const single = document.getElementById('t_dateFilterSingle');
  const range  = document.getElementById('t_dateFilterRange');
  if (single && range) {
    range.style.display = 'none';
    single.style.display = 'flex';
  }
  clearChipMulti('t_enterprise', refreshTrainerData);
  trainerToolFilter = '';
  refreshTrainerData();
}

