// ============================================================
// КАЛЕНДАРЬ ТРЕНЕРОВ
// Month grid with one colored initials chip per (trainer, kind of work) per day.
// "Обучение" chips come from records; the other kinds live in the `activities` table
// (not tied to a tool). Custom initials live in `trainer_labels`. See sql/calendar.sql.
// ============================================================
const ACTIVITY_KINDS = {
  training:    { label: 'Обучение',             color: '#3b82f6' },
  dev:         { label: 'Разработка',           color: '#16a34a' },
  household:   { label: 'Хозяйственные работы', color: '#ca8a04' },
  other:       { label: 'Прочее',               color: '#6b7280' },
  absence:     { label: 'Отсутствие',           color: '#dc2626' }
};
const KIND_ORDER = Object.keys(ACTIVITY_KINDS);

let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const CAL_MAX_ROWS = 3;
let calActivities = [];   // non-deleted activities of the shown month
let trainerLabels = {};   // { name: initials } — custom overrides
let calSelectedDate = null;
let calEditId = null;

function calDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function trainerInitials(name) {
  if (trainerLabels[name]) return trainerLabels[name];
  const words = name.replace(/\./g, ' ').split(/\s+/).filter(Boolean);
  return ((words[0] || '')[0] + ((words[1] || '')[0] || '')).toUpperCase();
}

async function loadTrainerLabels() {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/trainer_labels?select=name,initials`, { headers: SB_HEADERS });
    if (!res.ok) throw new Error(await res.text());
    trainerLabels = Object.fromEntries((await res.json()).map(r => [r.name, r.initials]));
  } catch (e) { console.warn('trainer_labels load failed:', e.message); }
}

async function loadCalendarData() {
  const from = calDateStr(calMonth);
  const to = calDateStr(new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0));
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/activities?select=*&deleted=eq.false&date=lte.${to}&date_to=gte.${from}&order=created_at`,
      { headers: SB_HEADERS });
    if (!res.ok) throw new Error(await res.text());
    calActivities = await res.json();
    // «Помощь методологам» was dropped as a duplicate of «Разработка»: show old entries as dev.
    calActivities.forEach(a => { if (a.kind === 'methodology') a.kind = 'dev'; });
  } catch (e) {
    calActivities = [];
    toast('Не удалось загрузить календарь: ' + e.message, 'error');
  }
}

async function showCalendar() {
  renderCalendar();
  await Promise.all([loadCalendarData(), loadTrainerLabels()]);
  renderCalendar();
}

async function calShiftMonth(delta) {
  calMonth = delta === 0
    ? new Date(new Date().getFullYear(), new Date().getMonth(), 1)
    : new Date(calMonth.getFullYear(), calMonth.getMonth() + delta, 1);
  await showCalendar();
}

// Same list as the Trainers tab: trainers of the current view, hidden ones excluded.
function calTrainerNames() {
  return new Set(getAllTrainers().map(([name]) => name));
}

function calVisibleActivities() {
  const names = calTrainerNames();
  return calActivities.filter(a => names.has(a.instructor));
}

// All 'YYYY-MM-DD' days of an activity's period (date..date_to)
function calActivityDays(a) {
  const days = [];
  for (let d = new Date(a.date + 'T00:00'); calDateStr(d) <= a.date_to; d.setDate(d.getDate() + 1)) days.push(calDateStr(d));
  return days;
}

function calVisibleRecords() {
  const names = calTrainerNames();
  return activeRecordsForView().filter(r => r.date && names.has((r.instructor || '').trim()));
}

// { 'YYYY-MM-DD': [{name, kind}] } sorted by name, then kind order
function calChipsByDate() {
  const map = {};
  const add = (date, name, kind) => {
    const list = map[date] || (map[date] = []);
    if (!list.some(c => c.name === name && c.kind === kind)) list.push({ name, kind });
  };
  calVisibleRecords().forEach(r => add(r.date, r.instructor.trim(), 'training'));
  calVisibleActivities().forEach(a => calActivityDays(a).forEach(d => add(d, a.instructor, a.kind)));
  Object.values(map).forEach(list => list.sort((a, b) =>
    a.name.localeCompare(b.name, 'ru') || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)));
  return map;
}

function calChip(name, kind) {
  const k = ACTIVITY_KINDS[kind] || ACTIVITY_KINDS.other;
  return `<span class="cal-chip" style="background:${k.color}" title="${escapeHTML(name)}: ${k.label}">${escapeHTML(trainerInitials(name))}</span>`;
}

function renderCalendar() {
  document.getElementById('calTitle').textContent = `${MONTHS[calMonth.getMonth()]} ${calMonth.getFullYear()}`;
  document.getElementById('calLegend').innerHTML = KIND_ORDER.map(k =>
    `<span class="cal-legend-item"><span class="cal-dot" style="background:${ACTIVITY_KINDS[k].color}"></span>${ACTIVITY_KINDS[k].label}</span>`).join('');

  const chips = calChipsByDate();
  const today = calDateStr(new Date());
  const daysInMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0).getDate();
  const lead = (calMonth.getDay() + 6) % 7; // Monday-first
  let html = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => `<div class="cal-head">${d}</div>`).join('');
  html += '<div class="cal-cell cal-empty"></div>'.repeat(lead);
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(calMonth.getFullYear(), calMonth.getMonth(), day);
    const ds = calDateStr(d);
    const list = chips[ds] || [];
    const cls = ['cal-cell', d.getDay() === 0 || d.getDay() === 6 ? 'cal-weekend' : '', ds === today ? 'cal-today' : ''].join(' ');
    html += `<div class="${cls}" onclick="openCalendarDay('${ds}')">
      <div class="cal-daynum">${day}</div>
      <div class="cal-chips">${list.map(c => calChip(c.name, c.kind)).join('')}</div>
    </div>`;
  }
  document.getElementById('calGrid').innerHTML = html;
  fitCalChips();
}

// Keep at most CAL_MAX_ROWS rows of chips per day; the rest fold into "+N".
// How many chips fit in a row depends on the cell width, so this runs after layout.
function fitCalChips() {
  document.querySelectorAll('#calGrid .cal-chips').forEach(box => {
    const chips = [...box.children];
    const rows = [...new Set(chips.map(c => c.offsetTop))];
    if (rows.length <= CAL_MAX_ROWS) return;
    const lastRow = rows[CAL_MAX_ROWS - 1];
    const visible = chips.filter(c => c.offsetTop <= lastRow);
    chips.slice(visible.length).forEach(c => { c.style.display = 'none'; });
    const more = document.createElement('span');
    more.className = 'cal-more';
    box.appendChild(more);
    more.textContent = '+' + (chips.length - visible.length);
    while (more.offsetTop > lastRow && visible.length) { // "+N" itself must fit in the last row
      visible.pop().style.display = 'none';
      more.textContent = '+' + (chips.length - visible.length);
    }
  });
}
// Chips per row change with the window width: redraw to refit.
window.addEventListener('resize', () => {
  if (document.getElementById('tab-calendar').classList.contains('active')) renderCalendar();
});

function openCalendarDay(date) {
  calSelectedDate = date;
  renderCalendarDay();
  document.getElementById('calDayOverlay').classList.add('open');
}
function closeCalendarDay() { calSelectedDate = null; document.getElementById('calDayOverlay').classList.remove('open'); }

function renderCalendarDay() {
  const date = calSelectedDate;
  document.getElementById('calDayTitle').textContent = formatDate(date);

  // Trainings: per trainer, count of people and per-course breakdown
  const byTrainer = {};
  calVisibleRecords().filter(r => r.date === date).forEach(r => {
    const t = byTrainer[r.instructor.trim()] || (byTrainer[r.instructor.trim()] = { total: 0, courses: {} });
    t.total++;
    t.courses[r.course || '—'] = (t.courses[r.course || '—'] || 0) + 1;
  });
  const trainings = Object.entries(byTrainer).sort((a, b) => a[0].localeCompare(b[0], 'ru')).map(([name, t]) =>
    `<div class="cal-day-row">${calChip(name, 'training')}<div><strong>${escapeHTML(name)}</strong>: ${t.total} чел.
      <div class="cal-day-note">${Object.entries(t.courses).map(([c, n]) => `${escapeHTML(c)}: ${n}`).join('; ')}</div></div></div>`).join('');

  const acts = calVisibleActivities().filter(a => a.date <= date && date <= a.date_to)
    .sort((a, b) => a.instructor.localeCompare(b.instructor, 'ru'));
  const works = acts.map(a => `<div class="cal-day-row">${calChip(a.instructor, a.kind)}
      <div style="flex:1"><strong>${escapeHTML(a.instructor)}</strong>: ${(ACTIVITY_KINDS[a.kind] || ACTIVITY_KINDS.other).label}
        ${a.date !== a.date_to ? `<div class="cal-day-note">${calPeriodText(a)}</div>` : ''}
        ${a.note ? `<div class="cal-day-note">${escapeHTML(a.note)}</div>` : ''}</div>
      <button class="trainer-row-icon" title="Изменить" onclick="openCalendarForm('${a.id}')"><i class="ti ti-pencil"></i></button>
      <button class="trainer-row-icon" title="Удалить" onclick="deleteCalendarActivity('${a.id}')"><i class="ti ti-trash"></i></button>
    </div>`).join('');

  document.getElementById('calDayBody').innerHTML = `
    <div class="cal-day-section">Обучения</div>
    ${trainings || '<div class="cal-day-empty">Нет обучений</div>'}
    <div class="cal-day-section">Прочие работы</div>
    ${works || '<div class="cal-day-empty">Нет записей</div>'}`;
}

// Add (no id) or edit (id) form. Opens on top of the day window when called from it.
function openCalendarForm(id) {
  calEditId = id || null;
  const editing = calEditId ? calActivities.find(a => a.id === calEditId) : null;
  const names = [...calTrainerNames()].sort((a, b) => a.localeCompare(b, 'ru'));
  const opt = (v, label, sel) => `<option value="${escapeHTML(v)}"${sel ? ' selected' : ''}>${escapeHTML(label)}</option>`;
  const today = calDateStr(new Date());
  document.getElementById('calFormTitle').textContent = editing ? 'Изменить запись' : 'Добавить работу';
  document.getElementById('calFormBody').innerHTML = `
    <div class="cal-day-form">
      <select id="cal_trainer">${opt('', 'Тренер…', !editing)}${names.map(n => opt(n, n, editing?.instructor === n)).join('')}</select>
      <select id="cal_kind">${KIND_ORDER.filter(k => k !== 'training').map(k => opt(k, ACTIVITY_KINDS[k].label, (editing?.kind || 'dev') === k)).join('')}</select>
      <div style="display:flex;gap:8px;align-items:center">
        <label style="font-size:12px;color:var(--text2)">С</label>
        <input type="date" id="cal_from" value="${editing?.date || today}" onchange="const t=document.getElementById('cal_to');if(t.value<this.value)t.value=this.value" style="flex:1">
        <label style="font-size:12px;color:var(--text2)">по</label>
        <input type="date" id="cal_to" value="${editing?.date_to || today}" style="flex:1">
      </div>
      <input type="text" id="cal_note" placeholder="Комментарий (необязательно)" value="${escapeHTML(editing?.note || '')}">
    </div>`;
  document.getElementById('calFormOverlay').classList.add('open');
}
function closeCalendarForm() { document.getElementById('calFormOverlay').classList.remove('open'); }

function calPeriodText(a) {
  return a.date === a.date_to ? formatDate(a.date) : `${formatDate(a.date)} - ${formatDate(a.date_to)}`;
}

function calActivityText(a) {
  return `Календарь: ${a.instructor}, ${calPeriodText(a)}, ${ACTIVITY_KINDS[a.kind].label}${a.note ? ' (' + a.note + ')' : ''}`;
}

async function calRequest(url, method, body) {
  const res = await fetch(url, {
    method, headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' }, body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(await res.text());
}

async function saveCalendarActivity() {
  const instructor = document.getElementById('cal_trainer').value;
  const kind = document.getElementById('cal_kind').value;
  const note = document.getElementById('cal_note').value.trim() || null;
  const date = document.getElementById('cal_from').value;
  const date_to = document.getElementById('cal_to').value;
  if (!instructor) { toast('Выберите тренера', 'error'); return; }
  if (!date || !date_to || date_to < date) { toast('Проверьте даты периода', 'error'); return; }
  const row = { date, date_to, instructor, kind, note };
  try {
    if (calEditId) {
      await calRequest(`${SUPABASE_URL}/rest/v1/activities?id=eq.${calEditId}`, 'PATCH', { ...row, updated_at: new Date().toISOString() });
      logAuditEvents([{ action: 'update', summary: 'Изменено. ' + calActivityText(row) }]);
    } else {
      await calRequest(`${SUPABASE_URL}/rest/v1/activities`, 'POST', row);
      logAuditEvents([{ action: 'add', summary: 'Добавлено. ' + calActivityText(row) }]);
    }
  } catch (e) { toast('Не удалось сохранить: ' + e.message, 'error'); return; }
  calEditId = null;
  closeCalendarForm();
  await loadCalendarData();
  renderCalendar();
  if (calSelectedDate) renderCalendarDay();
  toast('Сохранено');
}

function deleteCalendarActivity(id) {
  const a = calActivities.find(x => x.id === id);
  if (!a) return;
  showModal('Удалить запись?', calActivityText(a), async () => {
    closeModal();
    try {
      await calRequest(`${SUPABASE_URL}/rest/v1/activities?id=eq.${id}`, 'PATCH', { deleted: true, updated_at: new Date().toISOString() });
      logAuditEvents([{ action: 'delete', summary: 'Удалено. ' + calActivityText(a) }]);
    } catch (e) { toast('Не удалось удалить: ' + e.message, 'error'); return; }
    await loadCalendarData();
    renderCalendar();
    renderCalendarDay();
  });
}

// Trainer card button: set or reset custom calendar initials
async function editTrainerInitials() {
  const name = selectedTrainer;
  await loadTrainerLabels();
  const val = prompt(`Метка «${name}» в календаре.\nОставьте пустым, чтобы вернуть автоматическую.`, trainerLabels[name] || trainerInitials(name));
  if (val === null) return;
  const initials = val.trim();
  try {
    if (initials) {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/trainer_labels?on_conflict=name`, {
        method: 'POST',
        headers: { ...SB_HEADERS, 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ name, initials })
      });
      if (!res.ok) throw new Error(await res.text());
      trainerLabels[name] = initials;
    } else {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/trainer_labels?name=eq.${encodeURIComponent(name)}`, { method: 'DELETE', headers: SB_HEADERS });
      if (!res.ok) throw new Error(await res.text());
      delete trainerLabels[name];
    }
  } catch (e) { toast('Не удалось сохранить метку: ' + e.message, 'error'); return; }
  logAuditEvents([{ action: 'update', summary: `Метка в календаре: ${name} → ${trainerInitials(name)}` }]);
  renderTrainerDetail();
}
