// ============================================================
// JOURNAL / FILTER
// ============================================================
function sortJournal(field) {
  if (sortField === field) { sortDir = sortDir === 'asc' ? 'desc' : 'asc'; }
  else { sortField = field; sortDir = 'asc'; }
  // Update header classes
  document.querySelectorAll('#journalThead th.sortable').forEach(th => {
    th.classList.remove('sort-asc','sort-desc');
  });
  const clicked = document.querySelector(`#journalThead th[onclick="sortJournal('${field}')"]`);
  if (clicked) clicked.classList.add(sortDir === 'asc' ? 'sort-asc' : 'sort-desc');
  currentPage = 1;
  renderJournal();
}

function filterRecords() {
  // Clear any prior bulk selection — otherwise rows that are no longer visible after the
  // filter change stay selected, and a subsequent "delete selected" would silently nuke
  // records the user can't see. Easier to make the user re-select than to risk that.
  selectedIds.clear();
  const search = document.getElementById('searchInput').value.toLowerCase();
  const year = document.getElementById('filterYear')?.value || '';
  const month = document.getElementById('filterMonth').value;
  const enterprises = getChipMultiValues('filterEnterprise'); // multi-select
  const course = document.getElementById('filterCourse').value;
  const instructor = document.getElementById('filterInstructor')?.value || '';

  // Date filter — single date OR range (only one is active at a time, controlled by visibility)
  const rangeMode = document.getElementById('dateFilterRange').style.display !== 'none';
  const dateExact = !rangeMode ? document.getElementById('filterDate').value : '';
  const dateFrom  =  rangeMode ? document.getElementById('filterDateFrom').value : '';
  const dateTo    =  rangeMode ? document.getElementById('filterDateTo').value   : '';

  filteredRecords = activeRecords().filter(r => {
    if (dateExact && r.date !== dateExact) return false;
    if (dateFrom && (!r.date || r.date < dateFrom)) return false;
    if (dateTo && (!r.date || r.date > dateTo)) return false;
    if (year && recordYear(r) !== year) return false;
    if (month && monthFromDate(r) !== month) return false;
    if (enterprises.length && !enterprises.includes(r.enterprise)) return false;
    if (course && r.course !== course) return false;
    if (instructor && (r.instructor||'') !== instructor) return false;
    if (search && ![r.fullName, r.tabNumber, r.course, r.enterprise, r.position, r.instructor].join(' ').toLowerCase().includes(search)) return false;
    return true;
  });

  // Apply sort
  filteredRecords.sort((a, b) => {
    let av = (a[sortField]||''), bv = (b[sortField]||'');
    if (sortField === 'completion') { av = Number(av)||0; bv = Number(bv)||0; }
    const cmp = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'ru');
    return sortDir === 'asc' ? cmp : -cmp;
  });

  currentPage = 1;
  renderJournal();
}

function renderJournal() {
  const total = filteredRecords.length;
  const start = (currentPage - 1) * PAGE_SIZE;
  const page = filteredRecords.slice(start, start + PAGE_SIZE);
  const tbody = document.getElementById('journalBody');

  document.getElementById('paginationInfo').textContent = `${total} записей`;

  if (!page.length) {
    tbody.innerHTML = '<tr><td colspan="12"><div class="empty-state"><div class="empty-icon"><i class="ti ti-search"></i></div><strong>Ничего не найдено</strong><p>Попробуйте изменить фильтры или условия поиска</p></div></td></tr>';
    document.getElementById('pageBtns').innerHTML = '';
    return;
  }

  tbody.innerHTML = page.map(r => {
    const pct = r.completion;
    let badgeClass = pct >= 80 ? 'badge-green' : pct >= 60 ? 'badge-gold' : 'badge-red';
    const checked = selectedIds.has(r.id) ? 'checked' : '';
    return `<tr>
      <td><input type="checkbox" ${checked} onchange="toggleSelect('${r.id}', this)"></td>
      <td class="mono">${formatDate(r.date)}</td>
      <td><span class="badge badge-blue" style="font-size:11px">${escapeHTML(monthFromDate(r)||'—')}</span></td>
      <td>${escapeHTML(r.enterprise||'')}</td>
      <td class="mono">${escapeHTML(r.tabNumber||'')}</td>
      <td>${escapeHTML(r.fullName||'')}</td>
      <td style="text-align:center">${r.survey ? '<i class="ti ti-check" style="color:var(--green);font-size:16px" title="Анкета пройдена"></i>' : '<span style="color:var(--text3)">—</span>'}</td>
      <td style="color:var(--text2);font-size:12px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHTML(r.position||'—')}</td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHTML(r.course||'')}">${escapeHTML(r.course||'')}</td>
      <td><span class="badge ${badgeClass}">${pct}%</span></td>
      <td class="mono" style="font-size:11px;color:var(--text2)">${escapeHTML(r.instructor||'—')}</td>
      <td><div style="display:flex;gap:6px">
        <button class="btn btn-secondary btn-sm" onclick="openEditModal('${r.id}')" title="Редактировать"><i class="ti ti-pencil"></i></button>
        <button class="btn btn-danger btn-sm" onclick="deleteRecord('${r.id}')" title="Удалить"><i class="ti ti-x"></i></button>
      </div></td>
    </tr>`;
  }).join('');

  // Pagination — compact with ellipses. Show first, last, current ± 2; gaps are "…".
  // Was: 1 2 3 4 ... 167 as a flat list of 167 buttons. Now: 1 … 8 9 [10] 11 12 … 167.
  const pages = Math.ceil(total / PAGE_SIZE);
  const pb = document.getElementById('pageBtns');
  pb.innerHTML = '';
  if (pages <= 1) { updateBulkActions(); return; }

  const btn = (i) =>
    `<div class="page-btn ${i===currentPage?'active':''}" onclick="goPage(${i})">${i}</div>`;
  const dots = () =>
    `<div class="page-btn" style="cursor:default;color:var(--text3);background:transparent">…</div>`;
  const arrow = (i, glyph, disabled) =>
    `<div class="page-btn" style="${disabled?'opacity:0.4;cursor:default':'cursor:pointer'}" ${disabled?'':`onclick="goPage(${i})"`}>${glyph}</div>`;

  // Pages to show: 1, last, current ± 2 (deduped, sorted)
  const window = 2;
  const pageSet = new Set([1, pages]);
  for (let i = currentPage - window; i <= currentPage + window; i++) {
    if (i >= 1 && i <= pages) pageSet.add(i);
  }
  const pageList = [...pageSet].sort((a,b) => a - b);

  let html = '';
  html += arrow(Math.max(1, currentPage - 1), '◀', currentPage <= 1);
  pageList.forEach((p, idx) => {
    if (idx > 0 && p - pageList[idx - 1] > 1) html += dots();
    html += btn(p);
  });
  html += arrow(Math.min(pages, currentPage + 1), '▶', currentPage >= pages);
  pb.innerHTML = html;
  updateBulkActions();
}

function goPage(p) { currentPage = p; renderJournal(); }

function toggleAll(cb) {
  const page = filteredRecords.slice((currentPage-1)*PAGE_SIZE, currentPage*PAGE_SIZE);
  page.forEach(r => { cb.checked ? selectedIds.add(r.id) : selectedIds.delete(r.id); });
  renderJournal();
}

function toggleSelect(id, cb) {
  cb.checked ? selectedIds.add(id) : selectedIds.delete(id);
  updateBulkActions();
}

function updateBulkActions() {
  const el = document.getElementById('bulkActions');
  if (el) el.style.display = selectedIds.size > 0 ? 'flex' : 'none';
  document.getElementById('selectedInfo').textContent = selectedIds.size > 0 ? `Выбрано: ${selectedIds.size}` : '';
}

function resetFilters() {
  document.getElementById('searchInput').value = '';
  const yr = document.getElementById('filterYear');
  if (yr) yr.value = '';
  document.getElementById('filterMonth').value = '';
  clearChipMulti('filterEnterprise', filterRecords);
  document.getElementById('filterCourse').value = '';
  document.getElementById('filterDate').value = '';
  document.getElementById('filterDateFrom').value = '';
  document.getElementById('filterDateTo').value = '';
  const fi = document.getElementById('filterInstructor');
  if (fi) fi.value = '';
  toggleDateRange(false); // collapse range mode back to single
  filterRecords();
}

// Switch date filter between single-date and range modes.
// When switching, clear the values of the mode being hidden so they don't ghost the filter.
function toggleDateRange(useRange) {
  const single = document.getElementById('dateFilterSingle');
  const range  = document.getElementById('dateFilterRange');
  if (useRange) {
    document.getElementById('filterDate').value = '';
    single.style.display = 'none';
    range.style.display  = 'flex';
  } else {
    document.getElementById('filterDateFrom').value = '';
    document.getElementById('filterDateTo').value   = '';
    range.style.display  = 'none';
    single.style.display = 'flex';
  }
  filterRecords();
}

function updateFilterOptions() {
  const recs = activeRecords();
  // Список месяцев — фиксированный (январь → декабрь). Не берём из данных,
  // чтобы избежать мусора из Excel-импорта ("Пятница", разный регистр).
  const enterprises = [...new Set(recs.map(r=>r.enterprise))].filter(Boolean).sort();
  const courses = [...new Set(recs.map(r=>r.course))].filter(Boolean).sort();
  const instructors = [...new Set(recs.map(r=>r.instructor||'').filter(Boolean))].sort();

  fillSelect('filterMonth', MONTHS);
  fillSelect('filterCourse', courses);
  fillSelect('filterInstructor', instructors);
  // Journal enterprise filter is a chip-multi — fill its datalist for autocomplete
  const dl = document.getElementById('list_enterprises_filter');
  if (dl) {
    dl.innerHTML = enterprises.map(e => `<option value="${e.replace(/"/g,'&quot;')}">`).join('');
  }
}

function fillSelect(id, items, sortFn) {
  const sel = document.getElementById(id);
  const val = sel.value;
  const first = sel.options[0].outerHTML;
  sel.innerHTML = first + items.map(i => `<option value="${i}">${i}</option>`).join('');
  sel.value = val;
}

// Chip-multi state: container element → array of selected values
const chipMultiState = new WeakMap();

// Wire up a chip-multi container. Call once per container per page render.
// onChange fires whenever a chip is added or removed.
function setupChipMulti(containerId, onChange) {
  const container = document.getElementById(containerId);
  if (!container) return;
  // If already wired, just refresh the visual state (preserves existing selection)
  if (chipMultiState.has(container)) { renderChipMulti(container, onChange); return; }

  chipMultiState.set(container, []);
  // Note: renderChipMulti rebuilds the input element from scratch and attaches all
  // listeners there, so we don't need to wire anything to the original input.
  renderChipMulti(container, onChange);
}

// arr.push stores plain string values. To track which chips were entered but didn't match
// the datalist (so we can visually mark them as "foreign"), we keep a parallel WeakMap per
// container: foreign[value] = true. Visually marked with .chip-multi-chip-foreign in CSS.
const chipMultiForeign = new WeakMap();

function addChip(container, value, onChange, { foreign = false } = {}) {
  const arr = chipMultiState.get(container);
  if (!arr) return;
  // Case-insensitive duplicate check — "Завод А" and "завод а" are the same filter value.
  const lc = value.toLowerCase();
  if (arr.some(v => v.toLowerCase() === lc)) return;
  arr.push(value);
  // Mark this chip as "not from the datalist" if the user typed something unknown via Enter.
  if (foreign) {
    let fset = chipMultiForeign.get(container);
    if (!fset) { fset = new Set(); chipMultiForeign.set(container, fset); }
    fset.add(value);
  }
  renderChipMulti(container, onChange);
  onChange();
}

function removeChip(container, value, onChange) {
  const arr = chipMultiState.get(container);
  if (!arr) return;
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1);
  const fset = chipMultiForeign.get(container);
  if (fset) fset.delete(value);
  renderChipMulti(container, onChange);
  onChange();
}

function renderChipMulti(container, onChange) {
  const arr = chipMultiState.get(container) || [];
  const fset = chipMultiForeign.get(container) || new Set();
  const input = container.querySelector('.chip-multi-input');
  // Preserve any in-progress text the user is typing (but NOT a value we just consumed —
  // callers that just added a chip should clear input.value before calling renderChipMulti)
  const inputVal = input ? input.value : '';
  // Rebuild: chips first, then input. Datalist (if any) stays in place.
  const datalist = container.querySelector('datalist');
  container.innerHTML = '';
  arr.forEach(v => {
    const chip = document.createElement('span');
    const isForeign = fset.has(v);
    chip.className = 'chip-multi-chip' + (isForeign ? ' chip-multi-chip-foreign' : '');
    chip.title = isForeign ? `${v} — нет в справочнике, фильтр ничего не найдёт` : v;
    chip.innerHTML = `${escapeHTML(v)} <button type="button" aria-label="Удалить"><i class="ti ti-x"></i></button>`;
    chip.querySelector('button').addEventListener('click', () => removeChip(container, v, onChange));
    container.appendChild(chip);
  });
  const newInput = document.createElement('input');
  newInput.type = 'text';
  newInput.className = 'chip-multi-input';
  newInput.placeholder = arr.length ? '' : 'Все предприятия';
  newInput.value = inputVal;
  newInput.autocomplete = 'off';
  if (datalist) {
    newInput.setAttribute('list', datalist.id);
    container.appendChild(datalist);
  }
  container.appendChild(newInput);
  // Re-attach listeners to the new input
  newInput.addEventListener('input', () => {
    const val = newInput.value.trim();
    const list = newInput.list;
    if (list && val) {
      const match = [...list.options].find(o => o.value === val);
      if (match) {
        // Clear input BEFORE addChip → renderChipMulti reads the cleared value when
        // re-creating the input element. Clearing AFTER addChip would set value on the
        // discarded old input, leaving the visible new one populated with the chip name.
        newInput.value = '';
        addChip(container, val, onChange);
      }
    }
  });
  newInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && newInput.value.trim()) {
      e.preventDefault();
      const val = newInput.value.trim();
      newInput.value = '';
      // Match against datalist case-insensitively — if found, use the canonical casing from
      // the datalist option (so "завод а" → "Завод А" stays consistent with the ref book).
      const list = newInput.list;
      let canonical = val;
      let foreign = true;
      if (list) {
        const match = [...list.options].find(o => o.value.toLowerCase() === val.toLowerCase());
        if (match) { canonical = match.value; foreign = false; }
      }
      addChip(container, canonical, onChange, { foreign });
    }
    // Backspace no longer removes the last chip — too easy to wipe filters by accident.
    // Removal is now only via the × button on each chip.
  });
}

// Get currently selected chips as array
function getChipMultiValues(containerId) {
  const c = document.getElementById(containerId);
  if (!c) return [];
  return chipMultiState.get(c) || [];
}

// Clear all chips
function clearChipMulti(containerId, onChange) {
  const c = document.getElementById(containerId);
  if (!c) return;
  const arr = chipMultiState.get(c);
  if (arr) arr.length = 0;
  renderChipMulti(c, onChange || (()=>{}));
}

// Tiny HTML escape for chip text
function escapeHTML(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function saveInstructor() {
  const val = normName(document.getElementById('f_instructor').value);
  if (!val) { toast('Введите имя инструктора', 'error'); return; }
  if (!db.instructors) db.instructors = [];
  const key = val.toLowerCase();
  if (db.instructors.some(i => normKey(i) === key)) {
    toast('Инструктор уже в списке', 'error'); return;
  }
  db.instructors.push(val);
  markDirty();
  updateAutocompleteLists();
  toast(`Инструктор "${val}" добавлен в справочник`, 'success');
}

function updateAutocompleteLists() {
  // Autocomplete sources mirror what the Справочники tab shows: union of values that appear
  // in active records and the user-managed reference books (db.customEnterprises /
  // db.customCourses / db.instructors). Records are included so that values used in real data
  // are always suggested — otherwise an item visible in the Справочники tab could be missing
  // from the form's dropdown if the custom list got out of sync.
  // Side effect: removing an item via ✕ in the ref book won't drop it from suggestions if
  // records still use it. To fully retire an item, rename or delete its records first.
  // Enterprises: deduplicate, also treat Latin ERG == Cyrillic ЕРГ as the same item.
  const toLatinKey = s => s.toLowerCase().replace(/["'«»\s]/g,'').replace(/е/g,'e').replace(/р/g,'r').replace(/г/g,'g').replace(/а/g,'a').replace(/с/g,'s').replace(/о/g,'o').replace(/т/g,'t').replace(/к/g,'k');
  const recs = activeRecords();
  const entMap = new Map();
  [...recs.map(r => r.enterprise), ...(db.customEnterprises || [])]
    .filter(Boolean)
    .forEach(e => { const k = toLatinKey(e); if (!entMap.has(k)) entMap.set(k, e); });
  const allEnterprises = [...entMap.values()].sort();

  // Courses: same pattern. Dedup by normalized key (lowercase + no whitespace) to absorb minor
  // typos like trailing/leading spaces.
  const normCourse = s => s.toLowerCase().replace(/\s+/g, '');
  const courseMap = new Map();
  [...recs.map(r => r.course), ...(db.customCourses || [])]
    .filter(Boolean)
    .forEach(c => { const k = normCourse(c); if (!courseMap.has(k)) courseMap.set(k, c); });
  const allCourses = [...courseMap.values()].sort();

  // Instructors: combine two sources — actual records (so a trainer who has trainings is
  // always suggested, even if db.instructors is out of sync) and db.instructors (so a trainer
  // pre-added via the "+ В список" button is suggested before they have any records).
  // Filter out hidden ones — they shouldn't appear in form suggestions.
  // Deduplicate by normalized key so 'Смағұл Е. Д.' and 'Смағұл Е.Д.' (different spacing/punct)
  // collapse to one suggestion. First occurrence wins.
  // Hidden check is also normalized: if 'Михалкин В.А.' is hidden, 'Михалкин В. А.' (with
  // an extra space) is also hidden — otherwise the orphan variant slips into suggestions.
  const normInstr = s => s.toLowerCase().replace(/[\s.\-]/g, '');
  const hiddenKeys = new Set(Object.keys(db.hiddenInstructors || {}).map(normInstr));
  const fromRecords = recs.map(r => (r.instructor || '').trim()).filter(Boolean);
  const instrMap = new Map();
  [...fromRecords, ...(db.instructors || [])]
    .filter(n => n && !hiddenKeys.has(normInstr(n)))
    .forEach(n => { const k = normInstr(n); if (!instrMap.has(k)) instrMap.set(k, n); });
  const allInstructors = [...instrMap.values()].sort();

  const esc = s => s.replace(/"/g, '&quot;');
  document.getElementById('list_enterprises').innerHTML = allEnterprises.map(e=>`<option value="${esc(e)}">`).join('');
  document.getElementById('list_courses').innerHTML = allCourses.map(e=>`<option value="${esc(e)}">`).join('');
  document.getElementById('list_instructors').innerHTML = allInstructors.map(e=>`<option value="${esc(e)}">`).join('');

}

