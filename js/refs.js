// ============================================================
// СПРАВОЧНИКИ (Reference manager)
// ============================================================
function renderRefs() {
  renderRefCoursesTable();
  renderRefTable('refEntBody', getAllEnterprises(), 'enterprise', renameEnterprise, deleteRefEnterprise);
}

// Track which course groups are currently expanded in the UI (per-session, not persisted)
const expandedCourseGroups = new Set();

// Renders the courses ref table with optional group rows.
// Groups are visual: the underlying records still reference individual courses by name.
function renderRefCoursesTable() {
  const tbody = document.getElementById('refCoursesBody');
  if (!tbody) return;

  const allCourses = getAllCourses(); // [[name, count], ...] sorted by count desc then name asc
  const groups = db.courseGroups || {}; // { groupName: [memberCourse, ...] }

  // Build set of all child courses across all groups so we can exclude them from the top-level list
  const childSet = new Set();
  Object.values(groups).forEach(members => members.forEach(m => childSet.add(m)));

  // Top-level entries: standalone courses (not in any group)
  const standalone = allCourses.filter(([name]) => !childSet.has(name));

  // Group rows: name + sum of records across members + member list (with their per-course counts)
  const groupEntries = Object.entries(groups).map(([gname, members]) => {
    const memberData = members
      .map(m => allCourses.find(([n]) => n === m) || [m, 0]);
    const total = memberData.reduce((sum, [, c]) => sum + c, 0);
    return { name: gname, total, members: memberData };
  });
  // Sort groups by total desc, then name
  groupEntries.sort((a,b) => b.total - a.total || a.name.localeCompare(b.name, 'ru'));

  if (!standalone.length && !groupEntries.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text3);padding:20px">Нет данных</td></tr>';
    return;
  }

  // Render groups first, then standalone courses
  const rows = [];

  for (const grp of groupEntries) {
    const expanded = expandedCourseGroups.has(grp.name);
    const escG = grp.name.replace(/'/g,"\\'").replace(/"/g,'&quot;');
    rows.push(`<tr class="ref-group-row">
      <td>
        <div style="display:flex;align-items:center;gap:6px">
          <button class="ref-group-toggle ${expanded?'expanded':''}" onclick="toggleCourseGroup('${escG}')" title="${expanded?'Свернуть':'Развернуть'}">▶</button>
          <span class="ref-group-icon"><i class="ti ti-folder-filled"></i></span>
          <span>${escapeHTML(grp.name)}</span>
          <span style="color:var(--text3);font-size:11px;margin-left:6px">(курсов: ${grp.members.length})</span>
        </div>
      </td>
      <td class="ref-count ${grp.total > 0 ? 'has-records' : 'no-records'}">${grp.total > 0 ? grp.total : '—'}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="openGroupModal('${escG}')"><i class="ti ti-pencil"></i> Изменить</button></td>
      <td></td>
    </tr>`);
    if (expanded) {
      for (const [mName, mCnt] of grp.members) {
        rows.push(courseRowHTML(mName, mCnt, true));
      }
    }
  }

  for (const [name, cnt] of standalone) {
    rows.push(courseRowHTML(name, cnt, false));
  }

  tbody.innerHTML = rows.join('');
}

// Helper: render a single course row. `child` adds left padding to indent under a group.
function courseRowHTML(name, cnt, child) {
  const safeId = (s) => s.replace(/[^a-zA-Zа-яА-Я0-9]/g, '_').slice(0,40);
  const id = safeId(name) + '_refCoursesBody';
  const esc = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
  const hasQR = !!(db.courseQRs && db.courseQRs[name]);
  const title = hasQR ? 'Открыть QR-код анкеты' : 'Добавить QR-код анкеты';
  const cls = hasQR ? 'ref-qr-btn ref-qr-active' : 'ref-qr-btn';
  const qrCell = `<button class="${cls}" onclick="openQRModal('${esc}')" title="${title}">▦</button>`;
  const trClass = child ? 'ref-group-child' : '';
  return `<tr class="${trClass}">
    <td style="font-size:13px">
      <div style="display:flex;align-items:center;gap:8px">
        ${qrCell}<span>${escapeHTML(name)}</span>
      </div>
    </td>
    <td class="ref-count ${cnt > 0 ? 'has-records' : 'no-records'}">${cnt > 0 ? cnt : '—'}</td>
    <td>
      <div style="display:flex;gap:6px">
        <input class="ref-rename-input" id="inp_${id}" value="${esc}" placeholder="Новое название">
        <button class="btn btn-secondary btn-sm" style="white-space:nowrap" onclick="renameCourse('${esc}', document.getElementById('inp_${id}').value)"><i class="ti ti-check"></i> Применить</button>
      </div>
    </td>
    <td><button class="btn btn-danger btn-sm" onclick="deleteRefCourse('${esc}', ${cnt})" title="Удалить"><i class="ti ti-x"></i></button></td>
  </tr>`;
}

function toggleCourseGroup(name) {
  if (expandedCourseGroups.has(name)) expandedCourseGroups.delete(name);
  else expandedCourseGroups.add(name);
  renderRefCoursesTable();
}

function getAllCourses() {
  const counts = {};
  activeRecords().forEach(r => { if (r.course) counts[r.course] = (counts[r.course]||0)+1; });
  const fromRef = (db.customCourses||[]).filter(n => !counts[n]);
  fromRef.forEach(n => { counts[n] = 0; });
  return Object.entries(counts).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0],'ru'));
}

function getAllEnterprises() {
  const counts = {};
  activeRecords().forEach(r => { if (r.enterprise) counts[r.enterprise] = (counts[r.enterprise]||0)+1; });
  const fromRef = (db.customEnterprises||[]).filter(n => !counts[n]);
  fromRef.forEach(n => { counts[n] = 0; });
  return Object.entries(counts).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0],'ru'));
}

function renderRefTable(tbodyId, entries, field, renameFn, deleteFn, withQR) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  if (!entries.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text3);padding:20px">Нет данных</td></tr>';
    return;
  }
  const safeId = (s) => s.replace(/[^a-zA-Zа-яА-Я0-9]/g, '_').slice(0,40);
  tbody.innerHTML = entries.map(([name, cnt]) => {
    const id = safeId(name) + '_' + tbodyId;
    const esc = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
    // QR icon: only for courses. Color depends on whether a URL is already saved.
    let qrCell = '';
    if (withQR) {
      const hasQR = !!(db.courseQRs && db.courseQRs[name]);
      const title = hasQR ? 'Открыть QR-код анкеты' : 'Добавить QR-код анкеты';
      const cls = hasQR ? 'ref-qr-btn ref-qr-active' : 'ref-qr-btn';
      qrCell = `<button class="${cls}" onclick="openQRModal('${esc}')" title="${title}">▦</button>`;
    }
    return `<tr>
      <td style="font-size:13px">
        <div style="display:flex;align-items:center;gap:8px">
          ${qrCell}<span>${escapeHTML(name)}</span>
        </div>
      </td>
      <td class="ref-count ${cnt > 0 ? 'has-records' : 'no-records'}">${cnt > 0 ? cnt : '—'}</td>
      <td>
        <div style="display:flex;gap:6px">
          <input class="ref-rename-input" id="inp_${id}" value="${esc}" placeholder="Новое название">
          <button class="btn btn-secondary btn-sm" style="white-space:nowrap" onclick="${renameFn.name}('${esc}', document.getElementById('inp_${id}').value)"><i class="ti ti-check"></i> Применить</button>
        </div>
      </td>
      <td><button class="btn btn-danger btn-sm" onclick="${deleteFn.name}('${esc}', ${cnt})" title="Удалить"><i class="ti ti-x"></i></button></td>
    </tr>`;
  }).join('');
}

async function renameCourse(oldName, newName) {
  return _enqueueRename(() => _renameCourseImpl(oldName, newName));
}

async function _renameCourseImpl(oldName, newName) {
  newName = newName.trim();
  if (!newName || newName === oldName) { toast('Введите новое название', 'error'); return; }
  // Push the rename to the records table FIRST. If this fails we abort and don't mutate
  // local state — otherwise local would diverge from cloud and the next backgroundPoll
  // would silently revert the rename.
  try {
    await updateRecordsByField('course', oldName, newName);
  } catch (e) {
    toast('Ошибка переименования в облаке: ' + e.message, 'error');
    return;
  }
  let count = 0;
  db.records.forEach(r => { if (r.course === oldName) { r.course = newName; count++; } });
  syncBaseSnapshotRecords();
  if (db.customCourses) db.customCourses = db.customCourses.map(c => c === oldName ? newName : c);
  // Migrate QR mapping along with the rename
  if (db.courseQRs && db.courseQRs[oldName]) {
    db.courseQRs[newName] = db.courseQRs[oldName];
    delete db.courseQRs[oldName];
  }
  // Update group memberships: replace oldName with newName in any group that had it
  if (db.courseGroups) {
    Object.keys(db.courseGroups).forEach(g => {
      db.courseGroups[g] = db.courseGroups[g].map(m => m === oldName ? newName : m);
    });
  }
  markDirty(); refreshAll(); renderRefs();
  toast(`Переименовано: «${oldName}» → «${newName}» (затронуто записей: ${count})`, 'success');
}

function deleteRefCourse(name, cnt) {
  if (cnt > 0) {
    showModal('Удалить курс из справочника?',
      `Курс «${name}» используется в ${cnt} записях. При удалении из справочника записи СОХРАНЯТСЯ, курс просто исчезнет из подсказок.`,
      () => { _removeCustomCourse(name); closeModal(); });
  } else {
    _removeCustomCourse(name);
  }
}

function _removeCustomCourse(name) {
  if (db.customCourses) db.customCourses = db.customCourses.filter(c => c !== name);
  // Drop QR mapping for the deleted course
  if (db.courseQRs) delete db.courseQRs[name];
  // Remove from any group that contains it; drop empty groups
  if (db.courseGroups) {
    Object.keys(db.courseGroups).forEach(g => {
      db.courseGroups[g] = db.courseGroups[g].filter(m => m !== name);
      if (db.courseGroups[g].length === 0) delete db.courseGroups[g];
    });
  }
  markDirty(); refreshAll(); renderRefs();
  toast(`Курс «${name}» удалён из справочника`, 'success');
}

function addRefCourse() {
  const val = normName(document.getElementById('newCourseName').value);
  if (!val) { toast('Введите название курса', 'error'); return; }
  if (!db.customCourses) db.customCourses = [];
  // Case-insensitive duplicate check — "Стропальщик" and "стропальщик" should be one.
  const key = val.toLowerCase();
  if (db.customCourses.some(c => normKey(c) === key)) {
    toast('Курс уже есть в справочнике', 'error'); return;
  }
  db.customCourses.push(val);
  document.getElementById('newCourseName').value = '';
  markDirty(); refreshAll(); renderRefs();
  toast(`Курс «${val}» добавлен`, 'success');
}

async function renameEnterprise(oldName, newName) {
  return _enqueueRename(() => _renameEnterpriseImpl(oldName, newName));
}

async function _renameEnterpriseImpl(oldName, newName) {
  newName = newName.trim();
  if (!newName || newName === oldName) { toast('Введите новое название', 'error'); return; }
  // Same pattern as renameCourse: push to cloud first, then mutate local state.
  // Enterprises are shared across all tools — PATCH must NOT be scoped by tool_type.
  try {
    await updateRecordsByField('enterprise', oldName, newName, { scoped: false });
  } catch (e) {
    toast('Ошибка переименования в облаке: ' + e.message, 'error');
    return;
  }
  let count = 0;
  db.records.forEach(r => { if (r.enterprise === oldName) { r.enterprise = newName; count++; } });
  syncBaseSnapshotRecords();
  if (db.customEnterprises) db.customEnterprises = db.customEnterprises.map(e => e === oldName ? newName : e);
  markDirty(); refreshAll(); renderRefs();
  // Enterprises are shared across tools, so the cloud PATCH above may have touched records
  // we don't see locally. `count` reflects only the currently loaded tool's records.
  const toolLabel = (TOOL_TYPES[currentTool] && TOOL_TYPES[currentTool].short) || currentTool;
  toast(`Переименовано: «${oldName}» → «${newName}» (в ${toolLabel}: ${count})`, 'success');
}

function deleteRefEnterprise(name, cnt) {
  if (cnt > 0) {
    showModal('Удалить предприятие из справочника?',
      `Предприятие «${name}» используется в ${cnt} записях. Записи сохранятся.`,
      () => { _removeCustomEnt(name); closeModal(); });
  } else { _removeCustomEnt(name); }
}

function _removeCustomEnt(name) {
  if (db.customEnterprises) db.customEnterprises = db.customEnterprises.filter(e => e !== name);
  markDirty(); refreshAll(); renderRefs();
  toast(`Предприятие «${name}» удалено из справочника`, 'success');
}

function addRefEnterprise() {
  const val = normName(document.getElementById('newEntName').value);
  if (!val) { toast('Введите название предприятия', 'error'); return; }
  if (!db.customEnterprises) db.customEnterprises = [];
  const key = val.toLowerCase();
  if (db.customEnterprises.some(e => normKey(e) === key)) {
    toast('Предприятие уже есть в справочнике', 'error'); return;
  }
  db.customEnterprises.push(val);
  document.getElementById('newEntName').value = '';
  markDirty(); refreshAll(); renderRefs();
  toast(`Предприятие «${val}» добавлено`, 'success');
}

// ============================================================
// QR CODES — feedback survey link per course, generated on the fly
//
// Storage: db.courseQRs = { "Курс А": "https://...", ... }
// Single modal handles three states: add (no URL yet), view (URL exists),
// edit (replacing existing URL). State swap is via two inner divs: #qrModalView
// and #qrModalEdit — only one visible at a time.
// ============================================================

let qrModalCurrentCourse = null; // course name being edited/viewed

function openQRModal(courseName) {
  qrModalCurrentCourse = courseName;
  document.getElementById('qrModalCourseName').textContent = courseName;
  const url = (db.courseQRs || {})[courseName] || '';
  if (url) {
    qrModalShowView(url);
  } else {
    qrModalShowEdit('');
  }
  document.getElementById('qrModalOverlay').classList.add('open');
}

function closeQRModal() {
  document.getElementById('qrModalOverlay').classList.remove('open');
  qrModalCurrentCourse = null;
}

// Render the view state: QR image + URL + action buttons
function qrModalShowView(url) {
  document.getElementById('qrModalView').style.display = 'block';
  document.getElementById('qrModalEdit').style.display = 'none';
  document.getElementById('qrModalUrlDisplay').textContent = url;
  // Generate QR. Type 0 = auto-pick the smallest size that fits the data.
  // Error-correction level 'M' is a good balance for printed surveys.
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  // 6 = pixel size per module, 4 = quiet zone in modules. Yields ~290px image.
  const wrap = document.getElementById('qrCanvasWrap');
  wrap.innerHTML = qr.createImgTag(6, 4);
  // Style the rendered <img> for centering
  const img = wrap.querySelector('img');
  if (img) { img.style.display = 'block'; img.alt = 'QR-код анкеты'; }
}

// Render the edit/add state with a pre-filled URL field
function qrModalShowEdit(currentUrl) {
  document.getElementById('qrModalView').style.display = 'none';
  document.getElementById('qrModalEdit').style.display = 'block';
  const inp = document.getElementById('qrModalInput');
  inp.value = currentUrl;
  setTimeout(() => inp.focus(), 50);
}

function qrModalEnterEdit() {
  const url = (db.courseQRs || {})[qrModalCurrentCourse] || '';
  qrModalShowEdit(url);
}

function qrModalCancelEdit() {
  // If the course already had a URL, fall back to view; otherwise close the modal entirely
  const url = (db.courseQRs || {})[qrModalCurrentCourse] || '';
  if (url) qrModalShowView(url); else closeQRModal();
}

function qrModalSave() {
  const url = document.getElementById('qrModalInput').value.trim();
  if (!url) { toast('Введите ссылку', 'error'); return; }
  // Light validation — must look like a URL with a scheme
  if (!/^https?:\/\//i.test(url)) {
    toast('Ссылка должна начинаться с http:// или https://', 'error');
    return;
  }
  if (!db.courseQRs) db.courseQRs = {};
  db.courseQRs[qrModalCurrentCourse] = url;
  markDirty();
  renderRefs(); // refresh the icon color in the table
  qrModalShowView(url);
  toast('QR-код сохранён', 'success');
}

function qrModalDelete() {
  if (!confirm('Удалить QR-код для этого курса?')) return;
  if (db.courseQRs) delete db.courseQRs[qrModalCurrentCourse];
  markDirty();
  renderRefs();
  closeQRModal();
  toast('QR-код удалён', 'success');
}

// Print just the QR using window.print().
// We add a print-only style that hides everything except the QR wrap, then revert.
function printQR() {
  const wrap = document.getElementById('qrCanvasWrap');
  if (!wrap || !wrap.querySelector('img')) { toast('Нет QR для печати', 'error'); return; }
  const courseName = qrModalCurrentCourse || '';
  // Inject a print-specific stylesheet that shows only our QR area
  const style = document.createElement('style');
  style.id = 'qrPrintStyle';
  style.textContent = `
    @media print {
      body * { visibility: hidden !important; }
      #qrPrintArea, #qrPrintArea * { visibility: visible !important; }
      #qrPrintArea {
        position: absolute; left: 0; top: 0; width: 100%;
        text-align: center; padding-top: 20mm;
      }
      #qrPrintArea img { width: 90mm; height: 90mm; }
      #qrPrintArea h2 { font-size: 16pt; margin-bottom: 8mm; font-family: sans-serif; }
      @page { size: A4 portrait; margin: 15mm; }
    }
  `;
  document.head.appendChild(style);

  // Build a temporary printable area
  const printArea = document.createElement('div');
  printArea.id = 'qrPrintArea';
  printArea.innerHTML = `<h2>${courseName}</h2>${wrap.innerHTML}`;
  document.body.appendChild(printArea);

  // Cleanup after print dialog closes (whether saved or cancelled)
  const cleanup = () => {
    style.remove();
    printArea.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  setTimeout(() => window.print(), 50);
}

// Click outside the modal closes it
document.addEventListener('DOMContentLoaded', () => {
  const ov = document.getElementById('qrModalOverlay');
  if (ov) ov.addEventListener('click', e => { if (e.target === ov) closeQRModal(); });
});

// ============================================================
// QR COURSES TAB — read-only browser for QR codes
// Data source: db.customCourses (full list) + db.courseQRs (which have URLs)
// Layout: left list (rows) + right preview (card) — reuses .trainers-layout/.trainer-row
// classes. Editing URLs is NOT here — stays in Refs tab.
// ============================================================

let selectedQRCourse = null;

function renderQRCoursesList() {
  const bodyEl = document.getElementById('qrCoursesListBody');
  if (!bodyEl) return;
  const search = (document.getElementById('qrCourseSearch')?.value || '').trim().toLowerCase();
  const qrs = db.courseQRs || {};
  // Dedupe by normalized key: trim + collapse whitespace + lowercase. Same key = same course.
  // Among duplicates, prefer the one that has a QR mapping; otherwise keep the first occurrence.
  const norm = s => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const seen = new Map(); // normKey -> displayName
  (db.customCourses || []).forEach(name => {
    if (!name) return;
    const key = norm(name);
    if (!seen.has(key)) seen.set(key, name);
    else if (!qrs[seen.get(key)] && qrs[name]) seen.set(key, name); // prefer the one with QR
  });
  const unique = [...seen.values()];

  // Split: with QR first (alpha), without QR after (alpha, faded)
  const withQR = [];
  const withoutQR = [];
  unique.forEach(name => {
    if (search && !name.toLowerCase().includes(search)) return;
    if (qrs[name]) withQR.push(name);
    else withoutQR.push(name);
  });
  withQR.sort((a, b) => a.localeCompare(b, 'ru'));
  withoutQR.sort((a, b) => a.localeCompare(b, 'ru'));

  if (!withQR.length && !withoutQR.length) {
    bodyEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text3);font-size:12px">${
      search ? 'Ничего не найдено' : 'Справочник курсов пуст'
    }</div>`;
    return;
  }

  const rowHtml = (name, hasQR) => {
    const safe = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
    const active = (selectedQRCourse === name) ? ' active' : '';
    const muted = hasQR ? '' : 'opacity:0.55;';
    const icon = hasQR
      ? '<i class="ti ti-qrcode" style="font-size:14px;color:var(--text3)"></i>'
      : '<i class="ti ti-qrcode-off" style="font-size:14px;color:var(--text3)"></i>';
    return `<div class="trainer-row${active}" style="${muted}padding:10px 12px" onclick="selectQRCourse('${safe}')">
      <span class="trainer-row-name" style="font-size:12px">${escapeHTML(name)}</span>${icon}
    </div>`;
  };

  bodyEl.innerHTML = [
    ...withQR.map(n => rowHtml(n, true)),
    ...withoutQR.map(n => rowHtml(n, false))
  ].join('');
}

function selectQRCourse(name) {
  selectedQRCourse = name;
  renderQRCoursesList(); // re-render to update active state
  renderQRCourseDetail();
}

function renderQRCourseDetail() {
  const detailEl = document.getElementById('qrCourseDetail');
  if (!detailEl) return;
  if (!selectedQRCourse) {
    detailEl.innerHTML = `<div class="empty-state" style="padding:80px 20px">
      <div class="empty-icon"><i class="ti ti-arrow-left"></i></div>
      <strong>Выберите курс</strong>
      <p>Кликните на название в списке слева, чтобы увидеть QR-код</p>
    </div>`;
    return;
  }
  const url = (db.courseQRs || {})[selectedQRCourse] || '';
  if (!url) {
    detailEl.innerHTML = `<div style="padding:40px 20px;text-align:center">
      <div style="font-size:16px;font-weight:500;margin-bottom:16px">${escapeHTML(selectedQRCourse)}</div>
      <div style="color:var(--text3);font-size:48px;margin:24px 0"><i class="ti ti-qrcode-off"></i></div>
      <div style="color:var(--text2);font-size:13px;margin-bottom:8px">QR-код для этого курса не настроен</div>
      <div style="color:var(--text3);font-size:12px">Добавьте ссылку через вкладку «Справочники»</div>
    </div>`;
    return;
  }
  // Generate the QR preview. pixelSize 6 yields ~340px which fits the right pane without
  // forcing horizontal scroll. CSS on the img scales it down further if the pane is narrow.
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const imgTag = qr.createImgTag(6, 4);
  detailEl.innerHTML = `<div style="padding:24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:16px">
    <div style="font-size:16px;font-weight:500">${escapeHTML(selectedQRCourse)}</div>
    <div id="qrPreviewClickable" style="cursor:pointer;border:1px solid var(--border);border-radius:8px;padding:12px;background:#fff;max-width:100%" onclick="openQRFullscreen()" title="Открыть на весь экран">
      ${imgTag}
    </div>
    <button class="btn btn-secondary btn-sm" onclick="openQRFullscreen()"><i class="ti ti-maximize"></i> На весь экран</button>
  </div>`;
  // Make the QR <img> scale down inside narrow panes
  const previewImg = detailEl.querySelector('#qrPreviewClickable img');
  if (previewImg) { previewImg.style.maxWidth = '100%'; previewImg.style.height = 'auto'; previewImg.style.display = 'block'; }
}

function openQRFullscreen() {
  if (!selectedQRCourse) return;
  const url = (db.courseQRs || {})[selectedQRCourse] || '';
  if (!url) return;
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  // pixelSize 10 + quiet 4 yields ~430px. The modal card has overflow:auto, so on small
  // viewports it'll scroll rather than crop. max-width:100% on the img keeps the quiet
  // zone visible when card width is the constraint.
  const canvasEl = document.getElementById('qrFullscreenCanvas');
  canvasEl.innerHTML = qr.createImgTag(10, 4);
  const img = canvasEl.querySelector('img');
  if (img) {
    img.style.maxWidth = '100%';
    img.style.height = 'auto';
    img.style.display = 'block';
  }
  document.getElementById('qrFullscreenTitle').textContent = selectedQRCourse;
  document.getElementById('qrFullscreenUrl').textContent = url;
  document.getElementById('qrFullscreenOverlay').classList.add('open');
}

function closeQRFullscreen(e) {
  // Called as onclick on the overlay: close only if clicked the overlay itself, not inner card.
  // Also called directly from Esc handler with no argument.
  if (e && e.target && e.target.id && e.target.id !== 'qrFullscreenOverlay') return;
  document.getElementById('qrFullscreenOverlay').classList.remove('open');
}

// Esc closes the fullscreen overlay
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const ov = document.getElementById('qrFullscreenOverlay');
    if (ov && ov.classList.contains('open')) closeQRFullscreen();
  }
});

// ============================================================
// COURSE GROUPS — purely visual grouping in the courses ref table
//
// Storage: db.courseGroups = { "Group A": ["Course 1", "Course 2"], ... }
// Records reference courses by their individual names; groups are only metadata
// that change how the ref table is rendered. Sums in the group row are computed
// from the actual record counts per member course.
// ============================================================

let editingGroupName = null; // null when creating a new group, otherwise name being edited

function openGroupModal(existingName) {
  editingGroupName = existingName || null;
  const isEdit = !!existingName;
  document.getElementById('groupModalTitle').textContent = isEdit ? 'Редактировать группу' : 'Создать группу курсов';
  document.getElementById('groupModalDeleteBtn').style.display = isEdit ? 'inline-flex' : 'none';
  document.getElementById('groupModalName').value = existingName || '';

  // Build checkbox list of all courses. Pre-check those already in the group being edited.
  const all = getAllCourses().map(([name]) => name);
  const currentMembers = isEdit ? new Set((db.courseGroups||{})[existingName] || []) : new Set();

  // Also exclude courses already in OTHER groups (a course can only be in one group)
  const otherGroupMembers = new Set();
  if (db.courseGroups) {
    Object.entries(db.courseGroups).forEach(([gname, members]) => {
      if (gname !== existingName) members.forEach(m => otherGroupMembers.add(m));
    });
  }

  const box = document.getElementById('groupModalMembers');
  box.innerHTML = all.map(name => {
    const inOther = otherGroupMembers.has(name);
    const checked = currentMembers.has(name) ? 'checked' : '';
    const disabled = inOther ? 'disabled' : '';
    const escAttr = name.replace(/"/g,'&quot;');
    const escName = escapeHTML(name);
    const label = inOther ? `${escName} <span style="color:var(--text3);font-size:10px">(в другой группе)</span>` : escName;
    return `<label style="display:flex;align-items:center;gap:8px;padding:5px 4px;font-size:13px;${inOther?'opacity:0.5':'cursor:pointer'}">
      <input type="checkbox" value="${escAttr}" ${checked} ${disabled}> ${label}
    </label>`;
  }).join('') || '<div style="color:var(--text3);font-size:13px;padding:10px;text-align:center">Нет курсов в справочнике</div>';

  document.getElementById('groupModalOverlay').classList.add('open');
}

function closeGroupModal() {
  document.getElementById('groupModalOverlay').classList.remove('open');
  editingGroupName = null;
}

function groupModalSave() {
  const name = document.getElementById('groupModalName').value.trim();
  if (!name) { toast('Введите название группы', 'error'); return; }
  // Collect checked members
  const checks = document.querySelectorAll('#groupModalMembers input[type="checkbox"]:checked');
  const members = [...checks].map(c => c.value);
  if (!members.length) { toast('Выберите хотя бы один курс', 'error'); return; }

  if (!db.courseGroups) db.courseGroups = {};

  // Prevent duplicate group names (other than the one being edited). This check MUST happen
  // BEFORE we delete the old key — otherwise renaming "А" to existing "Б" would silently
  // drop "А" before the duplicate error fires, losing the original group entirely.
  if (db.courseGroups[name] && name !== editingGroupName) {
    toast('Группа с таким названием уже существует', 'error');
    return;
  }

  // Renaming a group: drop the old key (safe to do now — duplicate check above passed)
  if (editingGroupName && editingGroupName !== name) {
    delete db.courseGroups[editingGroupName];
    // Update expanded-state set so the renamed group stays open if it was open
    if (expandedCourseGroups.has(editingGroupName)) {
      expandedCourseGroups.delete(editingGroupName);
      expandedCourseGroups.add(name);
    }
  }

  db.courseGroups[name] = members;
  markDirty();
  closeGroupModal();
  renderRefs();
  toast(editingGroupName ? `Группа «${name}» обновлена` : `Группа «${name}» создана`, 'success');
}

function groupModalDelete() {
  if (!editingGroupName) return;
  if (!confirm(`Удалить группу «${editingGroupName}»? Сами курсы при этом останутся в справочнике.`)) return;
  if (db.courseGroups) delete db.courseGroups[editingGroupName];
  expandedCourseGroups.delete(editingGroupName);
  markDirty();
  closeGroupModal();
  renderRefs();
  toast('Группа удалена', 'success');
}

// Click outside group modal closes it
document.addEventListener('DOMContentLoaded', () => {
  const ov = document.getElementById('groupModalOverlay');
  if (ov) ov.addEventListener('click', e => { if (e.target === ov) closeGroupModal(); });
  const ov2 = document.getElementById('clearDBModalOverlay');
  if (ov2) ov2.addEventListener('click', e => { if (e.target === ov2) closeClearDBModal(); });
});

