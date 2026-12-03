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
  methodology: { label: 'Помощь методологам',   color: '#8b5cf6' },
  other:       { label: 'Прочее',               color: '#6b7280' },
  absence:     { label: 'Отсутствие',           color: '#dc2626' }
};
const KIND_ORDER = Object.keys(ACTIVITY_KINDS);
const CAL_MAX_CHIPS = 6;

let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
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
      `${SUPABASE_URL}/rest/v1/activities?select=*&deleted=eq.false&date=gte.${from}&date=lte.${to}&order=created_at`,
      { headers: SB_HEADERS });
    if (!res.ok) throw new Error(await res.text());
    calActivities = await res.json();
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

// Trainers of the current view: summary = everyone; a tool = names in its records + its ref list.
function calTrainerNames() {
  const names = new Set(activeRecordsForView().map(r => (r.instructor || '').trim()).filter(Boolean));
  if (!summaryMode) (db.instructors || []).forEach(n => names.add(n));
  else calActivities.forEach(a => names.add(a.instructor));
  return names;
}

function calVisibleActivities() {
  if (summaryMode) return calActivities;
  const names = calTrainerNames();
  return calActivities.filter(a => names.has(a.instructor));
}

// { 'YYYY-MM-DD': [{name, kind}] } sorted by name, then kind order
function calChipsByDate() {
  const map = {};
  const add = (date, name, kind) => {
    const list = map[date] || (map[date] = []);
    if (!list.some(c => c.name === name && c.kind === kind)) list.push({ name, kind });
  };
  activeRecordsForView().forEach(r => {
    const name = (r.instructor || '').trim();
    if (name && r.date) add(r.date, name, 'training');
  });
  calVisibleActivities().forEach(a => add(a.date, a.instructor, a.kind));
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
    const shown = list.length > CAL_MAX_CHIPS ? list.slice(0, CAL_MAX_CHIPS - 1) : list;
    const more = list.length - shown.length;
    const cls = ['cal-cell', d.getDay() === 0 || d.getDay() === 6 ? 'cal-weekend' : '', ds === today ? 'cal-today' : ''].join(' ');
    html += `<div class="${cls}" onclick="openCalendarDay('${ds}')">
      <div class="cal-daynum">${day}</div>
      <div class="cal-chips">${shown.map(c => calChip(c.name, c.kind)).join('')}${more ? `<span class="cal-more">+${more}</span>` : ''}</div>
    </div>`;
  }
  document.getElementById('calGrid').innerHTML = html;
}

function openCalendarDay(date) {
  calSelectedDate = date;
  calEditId = null;
  renderCalendarDay();
  document.getElementById('calDayOverlay').classList.add('open');
}
function closeCalendarDay() { document.getElementById('calDayOverlay').classList.remove('open'); }

function renderCalendarDay() {
  const date = calSelectedDate;
  document.getElementById('calDayTitle').textContent = formatDate(date);

  // Trainings: per trainer, count of people and per-course breakdown
  const byTrainer = {};
  activeRecordsForView().filter(r => r.date === date && (r.instructor || '').trim()).forEach(r => {
    const t = byTrainer[r.instructor.trim()] || (byTrainer[r.instructor.trim()] = { total: 0, courses: {} });
    t.total++;
    t.courses[r.course || '—'] = (t.courses[r.course || '—'] || 0) + 1;
  });
  const trainings = Object.entries(byTrainer).sort((a, b) => a[0].localeCompare(b[0], 'ru')).map(([name, t]) =>
    `<div class="cal-day-row">${calChip(name, 'training')}<div><strong>${escapeHTML(name)}</strong>: ${t.total} чел.
      <div class="cal-day-note">${Object.entries(t.courses).map(([c, n]) => `${escapeHTML(c)}: ${n}`).join('; ')}</div></div></div>`).join('');

  const acts = calVisibleActivities().filter(a => a.date === date)
    .sort((a, b) => a.instructor.localeCompare(b.instructor, 'ru'));
  const works = acts.map(a => `<div class="cal-day-row">${calChip(a.instructor, a.kind)}
      <div style="flex:1"><strong>${escapeHTML(a.instructor)}</strong>: ${(ACTIVITY_KINDS[a.kind] || ACTIVITY_KINDS.other).label}
        ${a.note ? `<div class="cal-day-note">${escapeHTML(a.note)}</div>` : ''}</div>
      <button class="trainer-row-icon" title="Изменить" onclick="editCalendarActivity('${a.id}')"><i class="ti ti-pencil"></i></button>
      <button class="trainer-row-icon" title="Удалить" onclick="deleteCalendarActivity('${a.id}')"><i class="ti ti-trash"></i></button>
    </div>`).join('');

  const editing = calEditId ? calActivities.find(a => a.id === calEditId) : null;
  const isHidden = summaryMode ? isInstructorHiddenSummary : isInstructorHidden;
  const names = [...calTrainerNames()].filter(n => !isHidden(n) || n === editing?.instructor)
    .sort((a, b) => a.localeCompare(b, 'ru'));
  const opt = (v, label, sel) => `<option value="${escapeHTML(v)}"${sel ? ' selected' : ''}>${escapeHTML(label)}</option>`;

  document.getElementById('calDayBody').innerHTML = `
    <div class="cal-day-section">Обучения</div>
    ${trainings || '<div class="cal-day-empty">Нет обучений</div>'}
    <div class="cal-day-section">Прочие работы</div>
    ${works || '<div class="cal-day-empty">Нет записей</div>'}
    <div class="cal-day-section">${editing ? 'Изменить запись' : 'Добавить работу'}</div>
    <div class="cal-day-form">
      <select id="cal_trainer">${opt('', 'Тренер…', !editing)}${names.map(n => opt(n, n, editing?.instructor === n)).join('')}</select>
      <select id="cal_kind">${KIND_ORDER.filter(k => k !== 'training').map(k => opt(k, ACTIVITY_KINDS[k].label, (editing?.kind || 'dev') === k)).join('')}</select>
      <input type="text" id="cal_note" placeholder="Комментарий (необязательно)" value="${escapeHTML(editing?.note || '')}">
      <div style="display:flex;gap:8px;justify-content:flex-end">
        ${editing ? '<button class="btn btn-secondary" onclick="calEditId=null;renderCalendarDay()">Отмена</button>' : ''}
        <button class="btn btn-primary" onclick="saveCalendarActivity()">${editing ? 'Сохранить' : 'Добавить'}</button>
      </div>
    </div>`;
}

function editCalendarActivity(id) {
  calEditId = id;
  renderCalendarDay();
}

function calActivityText(a) {
  return `Календарь: ${a.instructor}, ${formatDate(a.date)}, ${ACTIVITY_KINDS[a.kind].label}${a.note ? ' (' + a.note + ')' : ''}`;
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
  if (!instructor) { toast('Выберите тренера', 'error'); return; }
  const row = { date: calSelectedDate, instructor, kind, note };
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
  await loadCalendarData();
  renderCalendar();
  renderCalendarDay();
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
    if (calEditId === id) calEditId = null;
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
