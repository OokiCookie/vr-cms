// ============================================================
// RECORD MANAGEMENT
// ============================================================
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function addRecord() {
  const date = document.getElementById('f_date').value;
  // Normalize entity fields (collapse whitespace) so duplicates like "X" vs "X " don't
  // accumulate in records or ref books.
  const enterprise = normName(document.getElementById('f_enterprise').value);
  const tab = document.getElementById('f_tab').value.trim();
  const name = normName(document.getElementById('f_name').value);
  const position = normName(document.getElementById('f_position').value);
  const course = normName(document.getElementById('f_course').value);
  const completion = parseInt(document.getElementById('f_completion').value) || 0;
  const instructor = normName(document.getElementById('f_instructor').value);
  const survey = document.getElementById('f_survey').checked;

  if (!date) { toast('Укажите дату обучения', 'error'); return; }
  if (!enterprise) { toast('Укажите предприятие', 'error'); return; }
  if (!tab) { toast('Укажите табельный номер', 'error'); return; }
  if (!name) { toast('Укажите ФИО', 'error'); return; }
  if (!course) { toast('Укажите курс обучения', 'error'); return; }

  const d = new Date(date);
  const month = MONTHS[d.getMonth()];

  const record = {
    id: generateId(),
    date, month,
    enterprise, department: '',
    tabNumber: tab, fullName: name, position,
    course, completion, survey, hours: 8, instructor,
    createdAt: new Date().toISOString()
  };

  // 1. Insert into the dedicated records table (fast — single row to cloud)
  try {
    await insertRecord(record);
  } catch (e) {
    toast('Ошибка сохранения: ' + e.message, 'error');
    return;
  }
  // 2. Local state — keep in sync with cloud
  db.records.push(record);
  logRecordChanges();
  syncBaseSnapshotRecords();
  // Note: we don't markDirty() for record changes anymore — they sync directly to the records
  // table. Only ref/group/QR changes flip isDirty (they live in db_state).
  updateAutocompleteLists();
  refreshAll();
  clearForm();
  toast('Запись добавлена', 'success');
}

async function deleteRecord(id) {
  const rec = db.records.find(r => r.id === id);
  if (!rec) return;
  const deletedAt = new Date().toISOString();
  // Sync first so UI reflects cloud truth
  try {
    await updateRecord(id, { deleted: true, deletedAt });
  } catch (e) {
    toast('Ошибка удаления: ' + e.message, 'error');
    return;
  }
  rec.deleted = true;
  rec.deletedAt = deletedAt;
  logRecordChanges();
  syncBaseSnapshotRecords();
  refreshAll();
  toast('Запись перемещена в корзину', 'success');
}

function deleteSelected() {
  if (selectedIds.size === 0) return;
  showModal('Удалить записи?', `Будет перемещено в корзину ${selectedIds.size} записей. Они будут безвозвратно удалены через 30 дней.`, async () => {
    const now = new Date().toISOString();
    const ids = [...selectedIds];
    // Push update to records table for each. Use Promise.all for parallel requests.
    try {
      await Promise.all(ids.map(id => updateRecord(id, { deleted: true, deletedAt: now })));
    } catch (e) {
      toast('Ошибка удаления: ' + e.message, 'error');
      return;
    }
    db.records.forEach(r => {
      if (selectedIds.has(r.id)) { r.deleted = true; r.deletedAt = now; }
    });
    selectedIds.clear();
    logRecordChanges();
    syncBaseSnapshotRecords();
    refreshAll();
    closeModal();
    toast('Записи перемещены в корзину', 'success');
  });
}

// ID of the record currently open in the edit modal (null when modal is closed).
let editingRecordId = null;

function openEditModal(id) {
  const r = db.records.find(x => x.id === id);
  if (!r) return;
  editingRecordId = id;
  document.getElementById('e_date').value = r.date || '';
  document.getElementById('e_enterprise').value = r.enterprise || '';
  document.getElementById('e_instructor').value = r.instructor || '';
  document.getElementById('e_tab').value = r.tabNumber || '';
  document.getElementById('e_name').value = r.fullName || '';
  document.getElementById('e_position').value = r.position || '';
  document.getElementById('e_course').value = r.course || '';
  document.getElementById('e_completion').value = (r.completion ?? '');
  document.getElementById('e_survey').checked = !!r.survey;
  document.getElementById('editModalOverlay').classList.add('open');
}

function closeEditModal() {
  document.getElementById('editModalOverlay').classList.remove('open');
  editingRecordId = null;
}

async function saveEditRecord() {
  if (!editingRecordId) return;
  const rec = db.records.find(x => x.id === editingRecordId);
  if (!rec) { closeEditModal(); return; }

  // Same normalization + validation as addRecord, so edits can't introduce invalid
  // or whitespace-variant values that addRecord would have rejected.
  const date = document.getElementById('e_date').value;
  const enterprise = normName(document.getElementById('e_enterprise').value);
  const tab = document.getElementById('e_tab').value.trim();
  const name = normName(document.getElementById('e_name').value);
  const position = normName(document.getElementById('e_position').value);
  const course = normName(document.getElementById('e_course').value);
  const completion = parseInt(document.getElementById('e_completion').value) || 0;
  const instructor = normName(document.getElementById('e_instructor').value);

  if (!date) { toast('Укажите дату обучения', 'error'); return; }
  if (!enterprise) { toast('Укажите предприятие', 'error'); return; }
  if (!tab) { toast('Укажите табельный номер', 'error'); return; }
  if (!name) { toast('Укажите ФИО', 'error'); return; }
  if (!course) { toast('Укажите курс обучения', 'error'); return; }

  // Date may have changed → recompute month (it's derived, same as addRecord).
  const month = MONTHS[new Date(date).getMonth()];
  const survey = document.getElementById('e_survey').checked;
  const patch = { date, month, enterprise, tabNumber: tab, fullName: name, position, course, completion, survey, instructor };

  try {
    await updateRecord(editingRecordId, patch);
  } catch (e) {
    toast('Ошибка сохранения: ' + e.message, 'error');
    return;
  }

  Object.assign(rec, patch);
  logRecordChanges();
  syncBaseSnapshotRecords();
  updateAutocompleteLists();
  refreshAll();
  closeEditModal();
  toast('Запись обновлена', 'success');
}

function checkDuplicate() {
  const tab = document.getElementById('f_tab').value.trim();
  const course = document.getElementById('f_course').value.trim();
  const month = getSelectedMonth();
  if (!tab || !course || !month) { document.getElementById('dupWarning').style.display = 'none'; return; }
  const dup = activeRecords().find(r => r.tabNumber === tab && r.course === course && monthFromDate(r) === month);
  document.getElementById('dupWarning').style.display = dup ? 'flex' : 'none';
}

// ============================================================
// TAB-NUMBER → ФИО SUGGESTION
// Look up the ФИО(s) a tab number was previously recorded under, so the operator reuses the
// existing spelling instead of retyping it (prevents "Мейрамов"/"Меирамов" drift). If a tab
// has been recorded under MORE than one distinct name, all variants are surfaced as a
// conflict — that's the "one tab → two names" problem, caught at entry time.
// ============================================================
// Cross-tool name index: tab_number -> [{name, position, tool}] across ALL tools, fetched
// once per session (slim 4-column query, ~tens of bytes/row). Lets the suggestion reuse a
// person's existing ФИО even if they were only ever recorded under a different tool. The
// CURRENT tool is always read from live memory (db.records) instead — see lookupTab — so the
// cache only ever supplies OTHER tools, and staleness in it can't override fresh local data.
let crossToolNameIndex = null;      // Map | null (null = not loaded / invalidated)
let crossToolIndexLoading = false;  // guards against concurrent fetches

async function fetchCrossToolNameIndex() {
  const map = new Map();
  let from = 0;
  for (let page = 0; page < 50; page++) {
    const to = from + RECORDS_PAGE_SIZE - 1;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/records?select=tab_number,full_name,position,tool_type&deleted=eq.false&order=id`,
      { headers: { ...SB_HEADERS, 'Range': `${from}-${to}`, 'Range-Unit': 'items' } }
    );
    if (!res.ok) throw new Error('cross-tool index HTTP ' + res.status);
    const rows = await res.json();
    if (!rows.length) break;
    rows.forEach(r => {
      const tab = (r.tab_number || '').trim();
      const name = normName(r.full_name || '');
      if (!tab || !name) return;
      if (!map.has(tab)) map.set(tab, []);
      map.get(tab).push({ name, position: normName(r.position || ''), tool: r.tool_type || 'vr' });
    });
    if (rows.length < RECORDS_PAGE_SIZE) break;
    from += RECORDS_PAGE_SIZE;
  }
  return map;
}

// Lazily load the cross-tool index (idempotent). Fire-and-forget from the input handlers;
// when it finishes, refresh any visible single-form suggestion so it gains cross-tool hits.
async function ensureCrossToolIndex() {
  if (crossToolNameIndex || crossToolIndexLoading) return;
  crossToolIndexLoading = true;
  try {
    crossToolNameIndex = await fetchCrossToolNameIndex();
    if (document.getElementById('tab-input')?.classList.contains('active')) suggestTabSingle();
  } catch (e) {
    console.warn('cross-tool name index failed:', e.message);
    crossToolNameIndex = null; // allow a retry on the next interaction
  } finally {
    crossToolIndexLoading = false;
  }
}

function lookupTab(tab) {
  // Returns [{name, position}] for distinct names under this tab, most-recent first.
  if (!tab) return [];
  const byName = new Map(); // lowercased name -> {name, position, ts}
  // Current tool: live data, with timestamps for recency ordering.
  activeRecords().forEach(r => {
    if (r.tabNumber !== tab) return;
    const nm = normName(r.fullName);
    if (!nm) return;
    const k = nm.toLowerCase();
    const ts = r.createdAt || r.date || '';
    const prev = byName.get(k);
    if (!prev || ts > prev.ts) byName.set(k, { name: nm, position: normName(r.position || ''), ts });
  });
  // Other tools: from the session-cached index (no timestamp → sorts after current-tool hits).
  if (crossToolNameIndex) {
    (crossToolNameIndex.get(tab) || []).forEach(e => {
      if (e.tool === currentTool) return; // current tool already covered above, and fresher
      const k = e.name.toLowerCase();
      if (!byName.has(k)) byName.set(k, { name: e.name, position: e.position, ts: '' });
    });
  }
  return [...byName.values()].sort((a, b) => b.ts.localeCompare(a.ts)).map(({name, position}) => ({name, position}));
}

// Render a suggestion chip into `box` for `tab`. Clicking "Заполнить" writes the chosen name
// into nameInput, and the position into posInput only if posInput is currently empty (don't
// clobber a position the operator already typed). Shared by the single form and group rows.
function renderTabSuggest(box, tab, nameInput, posInput) {
  const matches = lookupTab(tab);
  if (!matches.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const esc = escapeHTML;
  const fill = (m) => {
    nameInput.value = m.name;
    if (posInput && !posInput.value.trim() && m.position) posInput.value = m.position;
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    box.style.display = 'none';
  };
  if (matches.length === 1) {
    const m = matches[0];
    const meta = m.position ? ` · ${esc(m.position)}` : '';
    box.style.display = 'block';
    box.style.color = 'var(--text2)';
    box.innerHTML = `В базе: <b style="color:var(--text)">${esc(m.name)}</b>${meta} `
      + `<button type="button" class="suggest-fill-btn">Заполнить</button>`;
    box.querySelector('.suggest-fill-btn').addEventListener('click', () => fill(m));
  } else {
    box.style.display = 'block';
    box.style.color = 'var(--orange, #c97a00)';
    const rows = matches.map((m, i) => {
      const meta = m.position ? ` <span style="color:var(--text3)">· ${esc(m.position)}</span>` : '';
      return `<div style="margin-top:3px"><b style="color:var(--text)">${esc(m.name)}</b>${meta} `
        + `<button type="button" class="suggest-fill-btn" data-i="${i}">Заполнить</button></div>`;
    }).join('');
    box.innerHTML = `<i class="ti ti-alert-triangle" style="vertical-align:-1px"></i> Табельный записан под разными ФИО:${rows}`;
    box.querySelectorAll('.suggest-fill-btn').forEach(btn =>
      btn.addEventListener('click', () => fill(matches[+btn.dataset.i])));
  }
}

// Single-entry form: refresh the chip under the ФИО field from the current tab value.
function suggestTabSingle() {
  ensureCrossToolIndex(); // lazy: loads the cross-tool index on first use, then reuses it
  renderTabSuggest(
    document.getElementById('tabSuggest'),
    document.getElementById('f_tab').value.trim(),
    document.getElementById('f_name'),
    document.getElementById('f_position')
  );
}

function getSelectedMonth() {
  const date = document.getElementById('f_date').value;
  if (!date) return null;
  return MONTHS[new Date(date).getMonth()];
}

// Default % for the completion field: 100 for the "Прочие тренажёры" tool ('other'), empty
// for VR / Soldamatic. Always editable — this only pre-fills the field.
function defaultCompletion() {
  return currentTool === 'other' ? '100' : '';
}

function clearForm() {
  // Note: f_date and f_completion are excluded from the blank loop — set explicitly below.
  ['f_tab','f_name','f_position','f_course','f_instructor']
    .forEach(id => document.getElementById(id).value = '');
  document.getElementById('f_enterprise').value = '';
  document.getElementById('f_date').value = new Date().toISOString().slice(0,10);
  document.getElementById('f_completion').value = defaultCompletion();
  document.getElementById('f_survey').checked = false;
  document.getElementById('dupWarning').style.display = 'none';
  document.getElementById('tabSuggest').style.display = 'none';
}

function onDateChange() { checkDuplicate(); }

// ============================================================
// GROUP ENTRY (bulk add records that share date + enterprise + course + instructor)
// ============================================================
function switchInputMode(mode) {
  document.getElementById('singleEntryForm').style.display = mode === 'single' ? 'block' : 'none';
  document.getElementById('groupEntryForm').style.display  = mode === 'group'  ? 'block' : 'none';
  if (mode === 'group') {
    // Initialize: set today's date and ensure at least one row exists
    if (!document.getElementById('g_date').value) {
      document.getElementById('g_date').value = new Date().toISOString().slice(0,10);
    }
    if (!document.getElementById('groupRowsBody').children.length) addGroupRow();
  }
}

function addGroupRow(values) {
  // values: optional {tab, name, position, completion}
  const tbody = document.getElementById('groupRowsBody');
  const tr = document.createElement('tr');
  const v = values || {};
  // % defaults to the tool-specific value (100 for "Прочие", empty otherwise) when the row
  // carries no explicit completion — e.g. a manually added participant. A pasted value is kept.
  const completion = (v.completion !== undefined && v.completion !== '') ? v.completion : defaultCompletion();
  tr.innerHTML = `
    <td><input type="text" class="g-tab mono-input" inputmode="numeric" pattern="[0-9]*"
               value="${escapeHTML(v.tab||'')}"
               oninput="this.value=this.value.replace(/\\D/g,'')"
               placeholder="20436482"></td>
    <td><input type="text" class="g-name" value="${escapeHTML(v.name||'')}" placeholder="Иванов И. И."><div class="g-suggest" style="display:none;font-size:11px;margin-top:3px"></div></td>
    <td style="text-align:center"><input type="checkbox" class="g-survey" title="Анкета пройдена"></td>
    <td><input type="text" class="g-position" value="${escapeHTML(v.position||'')}" placeholder="Должность"></td>
    <td><input type="number" class="g-completion mono-input" min="0" max="100" value="${completion}" placeholder="85"></td>
    <td><button class="row-del-btn" onclick="this.closest('tr').remove(); updateGroupCount()" title="Удалить"><i class="ti ti-x"></i></button></td>
  `;
  tbody.appendChild(tr);
  updateGroupCount();
  // Live counter: update on any input change
  tr.querySelectorAll('input').forEach(inp => inp.addEventListener('input', updateGroupCount));
  // Paste handler on every field of the row, so multi-column paste works whether the user
  // starts from the tab number, name, or any other column.
  tr.querySelectorAll('input').forEach(inp => inp.addEventListener('paste', handleGroupPaste));
  // Tab → ФИО suggestion chip for this row.
  const gTab = tr.querySelector('.g-tab');
  gTab.addEventListener('input', () => {
    ensureCrossToolIndex();
    renderTabSuggest(
      tr.querySelector('.g-suggest'), gTab.value.trim(),
      tr.querySelector('.g-name'), tr.querySelector('.g-position')
    );
  });
}

function toggleGroupSurvey(on) {
  document.querySelectorAll('#groupRowsBody .g-survey').forEach(b => b.checked = on);
}

function clearGroupRows() {
  document.getElementById('groupRowsBody').innerHTML = '';
  addGroupRow(); // keep one empty row visible
}

function clearGroupForm() {
  ['g_enterprise','g_course','g_instructor'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('g_date').value = new Date().toISOString().slice(0,10);
  clearGroupRows();
}

function updateGroupCount() {
  const rows = document.getElementById('groupRowsBody').querySelectorAll('tr');
  // Count rows that are actually saveable (both tab AND name). Used to be "tab OR name",
  // which over-counted compared to saveGroup's own filter — the user saw "5" then got
  // a "added 3, skipped 2" toast.
  let saveable = 0;
  rows.forEach(tr => {
    const tab  = tr.querySelector('.g-tab')?.value.trim();
    const name = tr.querySelector('.g-name')?.value.trim();
    if (tab && name) saveable++;
  });
  document.getElementById('groupCount').textContent = `(${saveable})`;
  // Header "Анкета" checkbox reflects whether every row is ticked.
  const boxes = [...document.querySelectorAll('#groupRowsBody .g-survey')];
  document.getElementById('g_surveyAll').checked = boxes.length > 0 && boxes.every(b => b.checked);
  document.getElementById('groupSaveCount').textContent = saveable > 0 ? `(${saveable})` : '';
}

// Parse pasted Excel data: split into lines, then split each line by tab.
// Expected column order: tab, name, position, completion
function handleGroupPaste(e) {
  const text = (e.clipboardData || window.clipboardData).getData('text');
  if (!text) return;
  const hasNewline = text.indexOf('\n') !== -1;
  const hasTab = text.indexOf('\t') !== -1;

  // No structure → let browser do its normal paste into the focused field
  if (!hasNewline && !hasTab) return;

  e.preventDefault();

  // Single-row tab-paste (e.g. copied "12345\tИванов И.И." from two adjacent Excel cells):
  // fill the current row's columns starting from where the user pasted, without touching
  // other rows. This is the common case when the user pastes one participant at a time.
  if (!hasNewline) {
    const tr = e.target.closest('tr');
    if (!tr) return;
    const cols = text.replace(/\r/g, '').split('\t');
    const fields = ['.g-tab', '.g-name', '.g-position', '.g-completion'];
    // Determine which field the paste target is — start filling from there
    const targetClass = fields.find(c => e.target.classList.contains(c.slice(1)));
    const startIdx = targetClass ? fields.indexOf(targetClass) : 0;
    cols.forEach((val, i) => {
      const idx = startIdx + i;
      if (idx >= fields.length) return;
      const input = tr.querySelector(fields[idx]);
      if (!input) return;
      // Sanitize per column type: tab/completion are digits-only
      if (fields[idx] === '.g-tab' || fields[idx] === '.g-completion') {
        input.value = val.replace(/\D/g, '');
      } else {
        input.value = val.trim();
      }
    });
    return;
  }

  // Multi-row paste: APPEND parsed rows to the end of the existing list (don't replace).
  // Used to be replace-all, but that nuked everything the user had already typed if they
  // accidentally pasted a multi-line snippet. Strip trailing empty rows first so the new
  // ones appear contiguously after the last filled row, not after a block of empty ones.
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (!lines.length) return;
  const tbody = document.getElementById('groupRowsBody');
  // Drop empty trailing rows (every field blank). Keep at least one row in the body in case
  // all rows were empty — that one will get filled or replaced by the appended data.
  const isEmpty = (tr) =>
    [...tr.querySelectorAll('input:not([type=checkbox])')].every(inp => !inp.value.trim());
  while (tbody.lastElementChild && isEmpty(tbody.lastElementChild) && tbody.children.length > 1) {
    tbody.removeChild(tbody.lastElementChild);
  }
  // If the single remaining row is also empty, remove it too — paste will add fresh rows.
  if (tbody.children.length === 1 && isEmpty(tbody.lastElementChild)) {
    tbody.removeChild(tbody.lastElementChild);
  }
  lines.forEach(line => {
    const cols = line.split('\t');
    addGroupRow({
      tab:        (cols[0] || '').replace(/\D/g, ''),
      name:       (cols[1] || '').trim(),
      position:   (cols[2] || '').trim(),
      completion: (cols[3] || '').replace(/\D/g, '')
    });
  });
  toast(`Добавлено из буфера: ${lines.length}`, 'success');
}

function saveGroup() {
  const date       = document.getElementById('g_date').value;
  // Same normalization rationale as addRecord — keep names canonical.
  const enterprise = normName(document.getElementById('g_enterprise').value);
  const course     = normName(document.getElementById('g_course').value);
  const instructor = normName(document.getElementById('g_instructor').value);

  if (!date)       { toast('Укажите дату обучения', 'error'); return; }
  if (!enterprise) { toast('Укажите предприятие', 'error'); return; }
  if (!course)     { toast('Укажите курс обучения', 'error'); return; }

  const month = MONTHS[new Date(date).getMonth()];
  const rows = document.getElementById('groupRowsBody').querySelectorAll('tr');
  const newRecords = [];
  let skipped = 0;
  rows.forEach(tr => {
    const tab        = tr.querySelector('.g-tab').value.trim();
    const name       = normName(tr.querySelector('.g-name').value);
    const position   = normName(tr.querySelector('.g-position').value);
    const completion = parseInt(tr.querySelector('.g-completion').value) || 0;
    const survey     = tr.querySelector('.g-survey').checked;
    // Skip rows missing both tab and name (treat as empty)
    if (!tab && !name) { skipped++; return; }
    if (!tab || !name) {
      // Partial row — needs both tab and name
      skipped++; return;
    }
    newRecords.push({
      id: generateId(),
      date, month,
      enterprise, department: '',
      tabNumber: tab, fullName: name, position,
      course, completion, survey, hours: 8, instructor,
      createdAt: new Date().toISOString()
    });
  });

  if (!newRecords.length) {
    toast('Нет участников для сохранения', 'error');
    return;
  }

  // Batch insert all new records to the cloud table in one POST, then sync local state
  insertRecordsBatch(newRecords)
    .then(() => {
      db.records.push(...newRecords);
      logRecordChanges();
      syncBaseSnapshotRecords();
      updateAutocompleteLists();
      refreshAll();
      clearGroupForm();
      const msg = skipped > 0
        ? `Добавлено: ${newRecords.length}, пропущено: ${skipped}`
        : `Добавлено записей: ${newRecords.length}`;
      toast(msg, 'success');
    })
    .catch(e => toast('Ошибка сохранения группы: ' + e.message, 'error'));
}

// ============================================================
