// ============================================================
// EXPORT
// ============================================================
// Filename helpers — current tool's short label (e.g. "VR" or "Soldamatic") so an admin
// working in Soldamatic mode doesn't get files named "vr_export".
function exportSlug() {
  return (TOOL_TYPES[currentTool] && TOOL_TYPES[currentTool].short) || currentTool;
}
function exportSlugSafe() {
  return exportSlug().replace(/[^a-zA-Zа-яА-Я0-9]/g, '_');
}

function exportCSV() {
  const rows = [['Дата','Месяц','Предприятие','Цех','Табельный №','ФИО','Должность','Курс','% прохождения','Часы','Инструктор']];
  filteredRecords.forEach(r => rows.push([r.date,monthFromDate(r),r.enterprise,r.department,r.tabNumber,r.fullName,r.position,r.course,r.completion,r.hours,r.instructor]));
  const csv = rows.map(r => r.map(v => `"${(v||'').toString().replace(/"/g,'""')}"`).join(',')).join('\n');
  downloadText('\uFEFF' + csv, `${exportSlugSafe()}_export.csv`, 'text/csv;charset=utf-8');
  toast('CSV скачан', 'success');
}

function exportJSON() {
  downloadText(JSON.stringify(db, null, 2), `${exportSlugSafe()}_training_backup.json`, 'application/json');
  toast('JSON резервная копия скачана', 'success');
}

// Build one flat sheet (список записей) for a set of records — used by the «По месяцам» report.
// Records passed in already belong to a single tool+year; caller names the sheet.
function buildMonthlySheet(recs) {
  const data = [['№','Предприятие','Табельный №','ФИО','Должность/профессия','Курс обучения','Дата обучения','Месяц','% прохождения','Инструктор']];
  recs.slice().sort((a,b) => (a.date||'').localeCompare(b.date||''))
    .forEach((r,i) => data.push([i+1, r.enterprise, r.tabNumber, r.fullName, r.position, r.course, r.date, monthFromDate(r), r.completion, r.instructor]));
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [5,14,12,24,24,28,12,11,8,16].map(w=>({wch:w}));
  ws['!autofilter'] = { ref: ws['!ref'] }; // enables month/enterprise/course filtering inside Excel
  return ws;
}

// Build one «Факт обучения» matrix sheet (enterprise × course × month + totals + course summary)
// for a set of records that all belong to a single tool+year. Caller names the sheet.
function buildFactSheet(recs) {
  const GREEN = { patternType:'solid', fgColor:{ rgb:'FF92D050' } }; // grand total row
  const BLUE  = { patternType:'solid', fgColor:{ rgb:'FFDDEBF7' } }; // enterprise subtotal / summary title
  const styleCell = (ws, r, c, s) => {
    const addr = XLSX.utils.encode_cell({ r, c });
    if (!ws[addr]) ws[addr] = { t:'s', v:'' };
    ws[addr].s = Object.assign({}, ws[addr].s, s);
  };
  const header = ['Предприятие','Вид обучения','Итого обучено',...MONTHS];

  // enterprise × course × month matrix
  const matrix = {};
  recs.forEach(r => {
    const m = monthFromDate(r);
    if (!m) return;
    if (!matrix[r.enterprise]) matrix[r.enterprise] = {};
    if (!matrix[r.enterprise][r.course]) matrix[r.enterprise][r.course] = {};
    matrix[r.enterprise][r.course][m] = (matrix[r.enterprise][r.course][m]||0)+1;
  });

  const rows = [header];
  const grandRowIdx = rows.length;                 // = 1
  rows.push([]);                                   // grand total row, filled after the loop
  const grandMonths = new Array(12).fill(0);
  let grandTotal = 0;
  const entMerges = [];
  const courseTotals = {};

  Object.entries(matrix).forEach(([ent, courses]) => {
    const subRowIdx = rows.length;
    const entMonths = new Array(12).fill(0);
    let entTotal = 0;
    const courseRows = [];
    Object.entries(courses).forEach(([course, months]) => {
      const mArr = MONTHS.map((m,i) => {
        const v = months[m] || 0;
        entMonths[i] += v; grandMonths[i] += v;
        return v || '';
      });
      const total = Object.values(months).reduce((a,b)=>a+b,0);
      entTotal += total;
      courseTotals[course] = (courseTotals[course]||0) + total;
      courseRows.push([ent, course, total, ...mArr]);
    });
    grandTotal += entTotal;
    rows.push([ent, '', entTotal, ...entMonths]);
    courseRows.forEach(cr => rows.push(cr));
    entMerges.push([subRowIdx, rows.length - 1]);
  });

  rows[grandRowIdx] = ['Всего обучено', '', grandTotal, ...grandMonths];

  rows.push(new Array(header.length).fill(''));     // blank spacer
  const summaryTitleIdx = rows.length;
  rows.push(['', 'Сводка по курсам за год', '']);
  Object.entries(courseTotals)
    .filter(([,t]) => t > 0)
    .sort((a,b) => b[1]-a[1])
    .forEach(([course,t]) => rows.push(['', course, t]));

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [20,36,8,...Array(12).fill(8)].map(w=>({wch:w}));

  const merges = [{ s:{r:grandRowIdx,c:0}, e:{r:grandRowIdx,c:1} }];
  entMerges.forEach(([a,b]) => merges.push({ s:{r:a,c:0}, e:{r:b,c:0} }));
  merges.push({ s:{r:summaryTitleIdx,c:1}, e:{r:summaryTitleIdx,c:2} });
  ws['!merges'] = merges;

  for (let c=0; c<header.length; c++) styleCell(ws, 0, c, { font:{bold:true} });
  for (let c=0; c<header.length; c++) styleCell(ws, grandRowIdx, c, { fill:GREEN });
  styleCell(ws, grandRowIdx, 0, { fill:GREEN, alignment:{ vertical:'center', horizontal:'right' } });
  entMerges.forEach(([a]) => {
    for (let c=1; c<header.length; c++) styleCell(ws, a, c, { fill:BLUE });
    styleCell(ws, a, 0, { alignment:{ vertical:'center', horizontal:'center' } });
  });
  styleCell(ws, summaryTitleIdx, 1, { fill:BLUE, font:{bold:true} });
  styleCell(ws, summaryTitleIdx, 2, { fill:BLUE });
  return ws;
}

// ---- Report filter modal (тренажёр × год → отдельные листы) ----
let reportFilterRecords = [];   // cross-tool records cached when the modal opens
let reportFilterType = '';      // 'monthly' | 'fact'

async function openReportFilterModal(type) {
  reportFilterType = type;
  document.getElementById('reportFilterTitle').textContent =
    type === 'fact' ? 'Экспорт «Факт обучения»' : 'Экспорт «По месяцам»';
  const body = document.getElementById('reportFilterBody');
  body.innerHTML = '<div style="color:var(--text3);padding:12px 0">Загрузка данных…</div>';
  document.getElementById('reportFilterOverlay').classList.add('open');
  try {
    reportFilterRecords = (await fetchAllRecordsAcrossTools()).filter(r => !r.deleted);
  } catch (e) {
    body.innerHTML = '<div style="color:var(--red);padding:12px 0">Ошибка загрузки: ' + e.message + '</div>';
    return;
  }
  const years = [...new Set(reportFilterRecords.map(recordYear).filter(Boolean))].sort();
  const toolBoxes = TOOL_ORDER.map(t =>
    `<label style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 6px 0">
       <input type="checkbox" class="rf-tool" value="${t}" checked> ${TOOL_TYPES[t].short}</label>`).join('');
  const yearBoxes = years.length
    ? years.map(y =>
        `<label style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 6px 0">
           <input type="checkbox" class="rf-year" value="${y}" checked> ${y}</label>`).join('')
    : '<span style="color:var(--text3)">нет данных</span>';
  body.innerHTML =
    `<div style="margin-bottom:12px"><div style="font-size:12px;color:var(--text2);margin-bottom:6px">Тренажёр</div>${toolBoxes}</div>
     <div><div style="font-size:12px;color:var(--text2);margin-bottom:6px">Год</div>${yearBoxes}</div>`;
}

function runReportExport() {
  if (!window.XLSX) { toast('SheetJS не загружен', 'error'); return; }
  const tools = [...document.querySelectorAll('.rf-tool:checked')].map(c => c.value);
  const years = [...document.querySelectorAll('.rf-year:checked')].map(c => c.value);
  if (!tools.length || !years.length) { toast('Выберите тренажёр и год', 'error'); return; }
  const wb = XLSX.utils.book_new();
  // One sheet per non-empty тренажёр × год pair.
  tools.forEach(tool => {
    years.forEach(year => {
      const recs = reportFilterRecords.filter(r => (r.toolType || 'vr') === tool && recordYear(r) === year);
      if (!recs.length) return;
      const ws = reportFilterType === 'fact' ? buildFactSheet(recs) : buildMonthlySheet(recs);
      XLSX.utils.book_append_sheet(wb, ws, `${TOOL_TYPES[tool].short} ${year}`);
    });
  });
  if (!wb.SheetNames.length) { toast('Нет данных по выбранным фильтрам', 'error'); return; }
  const base = reportFilterType === 'fact' ? 'Факт_обучения' : 'Обученные_по_месяцам';
  XLSX.writeFile(wb, `${base}_${exportSlugSafe()}.xlsx`);
  closeReportFilterModal();
  toast('Excel файл скачан', 'success');
}

function closeReportFilterModal() { document.getElementById('reportFilterOverlay').classList.remove('open'); }
document.getElementById('reportFilterOverlay').addEventListener('click', function(e) {
  if (e.target === this) closeReportFilterModal();
});

function showImportProgress(label, pct) {
  const p = document.getElementById('importPreview');
  p.style.display = 'block';
  document.getElementById('importProgressBar').style.display = 'block';
  document.getElementById('importProgressLabel').textContent = label;
  document.getElementById('importProgressFill').style.width = pct + '%';
  document.getElementById('importResultBody').innerHTML = '';
}

function showImportResult(rows) {
  document.getElementById('importProgressBar').style.display = 'none';
  const html = `<table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="background:var(--card2)">
      ${rows[0].map(h=>`<th style="padding:8px 12px;text-align:left;font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;border-bottom:1px solid var(--border)">${h}</th>`).join('')}
    </tr></thead>
    <tbody>
      ${rows.slice(1).map(row=>`<tr>${row.map(v=>`<td style="padding:8px 12px;border-bottom:1px solid var(--border);color:var(--text2)">${v}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>`;
  document.getElementById('importResultBody').innerHTML = html;
}

function importJSON(event) {
  const file = event.target.files[0];
  if (!file) return;
  showImportProgress('Читаем JSON файл…', 30);
  document.getElementById('importPreviewTitle').textContent = 'Импорт из JSON: ' + file.name;
  const reader = new FileReader();
  reader.onerror = () => { toast('Не удалось прочитать файл', 'error'); document.getElementById('importPreview').style.display='none'; };
  reader.onload = async e => {
    showImportProgress('Разбираем данные…', 70);
    try {
      const text = e.target.result.replace(/^\uFEFF/, '');
      const imported = JSON.parse(text);
      if (!imported || !Array.isArray(imported.records)) {
        toast('Неверный формат JSON — не найдено поле "records"', 'error');
        document.getElementById('importPreview').style.display='none'; return;
      }
      // Fetch ALL occupied IDs from the records table (no tool_type filter) so we don't
      // collide with records of other tools that aren't loaded into db.records right now.
      showImportProgress('Проверяем ID в облаке…', 50);
      let allCloudIds = new Set(db.records.map(r => r.id));
      try {
        const idsRes = await fetch(`${SUPABASE_URL}/rest/v1/records?select=id`, { headers: SB_HEADERS });
        if (idsRes.ok) {
          const idsRows = await idsRes.json();
          idsRows.forEach(row => allCloudIds.add(row.id));
        }
      } catch (e) {
        console.warn('importJSON: could not fetch all cloud IDs, falling back to local:', e.message);
      }
      const newRecs = imported.records.filter(nr => nr.id).map(nr => {
        if (allCloudIds.has(nr.id)) {
          const newId = generateId();
          allCloudIds.add(newId);
          return { ...nr, id: newId };
        }
        allCloudIds.add(nr.id);
        return nr;
      });
      const dupCount = imported.records.length - imported.records.filter(nr => nr.id).length;
      // Normalize entity fields on every imported record. JSON exports from older versions
      // or from other tools may contain trailing whitespace / mixed case that would otherwise
      // sneak past the ref-book dedup.
      newRecs.forEach(r => {
        r.enterprise = normName(r.enterprise);
        r.fullName   = normName(r.fullName);
        r.position   = normName(r.position);
        r.course     = normName(r.course);
        r.instructor = normName(r.instructor);
      });

      // Batch-insert into records table. Chunked by 500 to avoid hitting URL/payload limits.
      const CHUNK = 500;
      for (let i = 0; i < newRecs.length; i += CHUNK) {
        showImportProgress(`Загружаем в облако (${i}/${newRecs.length})…`, 70 + Math.floor(25 * i / newRecs.length));
        await insertRecordsBatch(newRecs.slice(i, i + CHUNK));
      }
      db.records.push(...newRecs);
      logRecordChanges();
      syncBaseSnapshotRecords();

      // If the imported JSON has refs/groups/QRs/instructors, merge them into local state
      // (deduping by normalized key) and mark dirty so they get written via saveDB.
      let refsChanged = false;
      ['customCourses','customEnterprises','instructors'].forEach(key => {
        if (Array.isArray(imported[key])) {
          if (!Array.isArray(db[key])) db[key] = [];
          const before = db[key].length;
          db[key] = dedupByNormKey([...db[key], ...imported[key]]);
          if (db[key].length !== before) refsChanged = true;
        }
      });
      ['courseQRs','courseGroups'].forEach(key => {
        if (imported[key] && typeof imported[key] === 'object') {
          if (!db[key]) db[key] = {};
          Object.entries(imported[key]).forEach(([k, v]) => {
            if (!(k in db[key])) { db[key][k] = v; refsChanged = true; }
          });
        }
      });
      if (refsChanged) markDirty();

      refreshAll();
      showImportProgress('Готово', 100);
      showImportResult([
        ['Параметр','Значение'],
        ['Файл', file.name],
        ['Всего записей в файле', imported.records.length],
        ['Добавлено новых', newRecs.length],
        ['Пропущено (нет ID)', dupCount],
        ['Итого в базе', db.records.length],
      ]);
      toast(`Импортировано ${newRecs.length} записей`, 'success');
    } catch(ex) {
      console.error('JSON import error:', ex);
      toast('Ошибка JSON: ' + ex.message, 'error');
      document.getElementById('importPreview').style.display='none';
    }
  };
  reader.readAsText(file, 'UTF-8');
  event.target.value = '';
}

function importExcel(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (!window.XLSX) {
    toast('Библиотека XLSX не загружена — проверьте интернет и перезагрузите страницу', 'error');
    return;
  }
  showImportProgress('Читаем Excel файл…', 20);
  document.getElementById('importPreviewTitle').textContent = 'Импорт из Excel: ' + file.name;
  const reader = new FileReader();
  reader.onerror = () => { toast('Не удалось прочитать файл', 'error'); document.getElementById('importPreview').style.display='none'; };
  reader.onload = async e => {
    try {
      const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: false, raw: true });
      showImportProgress('Обрабатываем данные… (листов: ' + wb.SheetNames.length + ')', 60);
      let added = 0, skipped = 0;
      // Buffer all parsed records here, then batch-insert at the end.
      const addedRecords = [];

      wb.SheetNames.forEach(shName => {
        const ws = wb.Sheets[shName];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
        if (!rows || rows.length < 2) return;

        // Find header row — search first 10 rows for key words
        let headerIdx = 0;
        for (let i = 0; i < Math.min(rows.length, 10); i++) {
          const rowText = rows[i].map(c => String(c || '').toLowerCase()).join(' ');
          if (rowText.includes('фамилия') || rowText.includes('фио') || rowText.includes('ф.и.о')) {
            headerIdx = i; break;
          }
        }

        // Build column map from header names
        const headers = rows[headerIdx].map(c => String(c || '').toLowerCase().trim());
        const col = {};
        headers.forEach((h, i) => {
          if (h.includes('фамилия') || h === 'фио' || h.includes('ф.и.о')) col.name = i;
          else if (h.includes('табельн'))                                    col.tab = i;
          else if (h.includes('предприяти'))                                 col.enterprise = i;
          else if (h.includes('цех') || h.includes('подразд'))               col.dept = i;
          else if (h.includes('должност') || h.includes('профессия'))        col.position = i;
          // '%' / 'прохождени' MUST come before 'курс' —
          // «% прохождения курса» contains 'курс' and would otherwise map to col.course!
          else if (h.includes('%') || h.includes('процент') || h.includes('прохождени')) col.completion = i;
          else if (h.includes('тема') || h.includes('курс') || h.includes('вид обучения')) col.course = i;
          else if (h.includes('дата'))                                       col.date = i;
          else if (h.includes('месяц'))                                      col.month = i;
          else if (h.includes('час'))                                        col.hours = i;
          else if (h.includes('инструктор') || h.includes('проводивший'))   col.instructor = i;
        });

        // Fallback: if not enough columns detected, use fixed positions
        // (Format: №, Месяц, Дата, Часы, Предприятие, Цех, Таб.№, ФИО, Должность, Тема, %, Инструктор)
        if (Object.keys(col).length < 3) {
          col.month = 1; col.date = 2; col.hours = 3;
          col.enterprise = 4; col.dept = 5; col.tab = 6;
          col.name = 7; col.position = 8; col.course = 9;
          col.completion = 10; col.instructor = 11;
        }

        const get = (row, key) => {
          const idx = col[key];
          if (idx === undefined || idx >= row.length) return '';
          // Normalize whitespace so "Стропальщик" and "Стропальщик " from messy Excel
          // exports don't end up as separate records (and later as separate ref-book entries).
          return normName(row[idx] ?? '');
        };

        const parseExcelDate = (raw) => {
          if (raw === '' || raw === null || raw === undefined) return '';
          // Excel serial number (days since 1900-01-01)
          if (typeof raw === 'number' && raw > 40000 && raw < 60000) {
            const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
            return d.toISOString().slice(0, 10);
          }
          const str = String(raw).trim();
          if (!str) return '';
          // Try ISO or common formats
          const d = new Date(str);
          return isNaN(d.getTime()) ? str : d.toISOString().slice(0, 10);
        };

        for (let i = headerIdx + 1; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.every(c => c === '' || c === null || c === undefined)) continue;

          const name  = get(row, 'name');
          const tab   = get(row, 'tab').replace(/\D/g, ''); // digits only
          const course = get(row, 'course');

          // Skip rows without essential data
          if (!name && !tab) { skipped++; continue; }
          if (!course)       { skipped++; continue; }

          const date  = parseExcelDate(col.date !== undefined ? row[col.date] : '');
          let month   = get(row, 'month');
          if (!month && date) {
            const d = new Date(date);
            if (!isNaN(d.getTime())) month = MONTHS[d.getMonth()];
          }

          const newRec = {
            id: generateId(),
            date, month,
            enterprise:  get(row, 'enterprise'),
            department:  get(row, 'dept'),
            tabNumber:   tab,
            fullName:    name,
            position:    get(row, 'position'),
            course,
            completion:  parseInt(get(row, 'completion')) || 0,
            hours:       parseInt(get(row, 'hours'))      || 8,
            instructor:  get(row, 'instructor'),
            createdAt:   new Date().toISOString()
          };
          addedRecords.push(newRec);
          added++;
        }
      });

      if (added === 0 && skipped === 0) {
        toast('Данные не найдены — проверьте формат файла', 'error');
        document.getElementById('importPreview').style.display='none';
      } else {
        // Batch-insert into records table in chunks of 500, with progress feedback.
        try {
          const CHUNK = 500;
          for (let i = 0; i < addedRecords.length; i += CHUNK) {
            showImportProgress(`Загружаем в облако (${i}/${addedRecords.length})…`, 70 + Math.floor(25 * i / addedRecords.length));
            await insertRecordsBatch(addedRecords.slice(i, i + CHUNK));
          }
          db.records.push(...addedRecords);
          logRecordChanges();
          syncBaseSnapshotRecords();
          // Extend ref books with any new entities from the imported records, dedup by
          // normalized key so case/whitespace variants don't pollute the lists. Marks
          // dirty so the next save persists the updated refs to db_state.
          const refsBefore = JSON.stringify([
            db.customCourses, db.customEnterprises, db.instructors
          ]);
          db.customCourses     = dedupByNormKey([...(db.customCourses||[]),     ...addedRecords.map(r => r.course)]);
          db.customEnterprises = dedupByNormKey([...(db.customEnterprises||[]), ...addedRecords.map(r => r.enterprise)]);
          db.instructors       = dedupByNormKey([...(db.instructors||[]),       ...addedRecords.map(r => r.instructor)]);
          const refsAfter = JSON.stringify([
            db.customCourses, db.customEnterprises, db.instructors
          ]);
          if (refsBefore !== refsAfter) markDirty();
        } catch (e) {
          toast('Ошибка загрузки в облако: ' + e.message, 'error');
          document.getElementById('importPreview').style.display='none';
          return;
        }
        refreshAll();
        showImportProgress('Готово', 100);
        showImportResult([
          ['Параметр','Значение'],
          ['Файл', file.name],
          ['Листов обработано', wb.SheetNames.length],
          ['Добавлено записей', added],
          ['Пропущено пустых строк', skipped],
          ['Итого в базе', db.records.length],
        ]);
        toast(`Импортировано: ${added} записей`, 'success');
      }
    } catch(ex) {
      console.error('Excel import error:', ex);
      toast('Ошибка импорта: ' + ex.message, 'error');
      document.getElementById('importPreview').style.display='none';
    }
  };
  reader.readAsArrayBuffer(file);
  event.target.value = '';
}

