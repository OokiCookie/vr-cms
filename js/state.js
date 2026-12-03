// ============================================================
// STATE
// ============================================================
let db = { version: '1.0', lastModified: null, records: [] };
let baseSnapshot = null;     // snapshot of db at last load/save — used to compute our changes during merge
let lastFingerprint = null;  // tiny "did anything change?" signature from the last reconciled poll/load.
                             // null = data is fresh (just loaded/saved); next poll captures a baseline.
// Per-tool in-memory cache so switching back to an already-opened tool is instant (no reload).
// tool -> { db, baseSnapshot, fingerprint }. Populated when leaving a tool, restored on return,
// then verified by one quiet backgroundPoll. Cleared by reloadDB ("Обновить").
const toolCache = {};
let summaryCache = null;     // { records, fingerprint } | null — same idea as toolCache, for "Общая сводка"
let isDirty = false;
let isSaving = false;        // prevents concurrent saves (e.g. autosave timer firing during manual save)
let isLoading = false;       // true while loadDB is running — blocks backgroundPoll to prevent duplicate records
let autosaveTimer = null;    // debounce timer for autosave
let pollTimer = null;        // background poll timer
const AUTOSAVE_DELAY = 3000; // ms — wait this long after last change before autosaving
const POLL_INTERVAL = 30000; // ms — how often to check cloud for updates from others
// Serialize reference rename operations (renameCourse / renameEnterprise / renameInstructor).
// Without this, rapid consecutive renames race: each function is async and awaits a network
// PATCH; they interleave, can mutate db.customCourses / db.records in the wrong order, leak
// intermediate values into the refs list, and get autosaved as garbage entries.
let _renameQueue = Promise.resolve();
function _enqueueRename(fn) {
  const next = _renameQueue.then(fn, fn); // run regardless of previous failure
  _renameQueue = next.catch(() => {}); // swallow rejection on the queue itself, propagate to caller
  return next;
}
let filteredRecords = [];
let currentPage = 1;
const PAGE_SIZE = 30;
let selectedIds = new Set();
let charts = {};
let sortField = 'date';
let sortDir = 'desc';

const MONTHS = ['Январь','Февраль','Март','Апрель','Май','Июнь',
                 'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];

// Источник истины для месяца — поле `date`. Поле `r.month` исторически заполнялось из Excel,
// в нём может быть мусор ("Пятница"), разный регистр ("март"/"Март"), лишние пробелы.
// Все места отображения/фильтрации/группировки используют этот хелпер вместо r.month напрямую.
// Если r.date пустой или битый — возвращает '' (запись не попадёт в фильтр по месяцу).
function monthFromDate(r) {
  if (!r || !r.date) return '';
  const d = new Date(r.date);
  const m = d.getMonth();
  if (isNaN(m)) return '';
  return MONTHS[m];
}

// Day-of-month (1..31) from a record's date, or null if unparseable.
// Used by the chart drill-down (month bar → per-day breakdown).
function dayFromDate(r) {
  if (!r || !r.date) return null;
  const d = new Date(r.date);
  const day = d.getDate();
  return isNaN(day) ? null : day;
}

// Drill-down state per chart canvas id. null = monthly view; a number 0..11 = that month's daily view.
// Keyed by id so dashboard ('chartMonths') and trainer ('t_chartMonths') drill independently.
const drillState = {};

// Year filtering for dashboard and journal.
// Records are tagged with `month: "Март"` only — no year. Year must be derived from
// the full `date` field. Without this filter, records from different years collapse
// into the same month bar on the chart.
let selectedDashboardYear = String(new Date().getFullYear()); // '2026' or 'all'

// Returns the year (as string) of a record, derived from its date.
// Returns null if the record has no parseable date.
function recordYear(r) {
  if (!r || !r.date) return null;
  const y = String(r.date).slice(0, 4);
  return /^\d{4}$/.test(y) ? y : null;
}

// Returns sorted list of distinct years present in active records.
// Empty array if no records.
function getYearsFromRecords() {
  const ys = new Set();
  activeRecordsForView().forEach(r => { const y = recordYear(r); if (y) ys.add(y); });
  return [...ys].sort();
}

// Filter records by the dashboard's selected year. Returns all records if 'all'.
function filterByDashboardYear(recs) {
  if (selectedDashboardYear === 'all') return recs;
  return recs.filter(r => recordYear(r) === selectedDashboardYear);
}

// Populate the year selector dropdown from the set of years present in records.
// Always includes the current year (even if no records yet) and an "all years" option.
function populateYearSelectors() {
  const yearsInData = getYearsFromRecords();
  const currentYear = String(new Date().getFullYear());
  const allYears = new Set(yearsInData);
  allYears.add(currentYear);
  const sortedDesc = [...allYears].sort().reverse(); // newest year first in dropdown

  // If selected year is no longer present (e.g. all records of that year were deleted),
  // fall back to current year
  if (selectedDashboardYear !== 'all' && !allYears.has(selectedDashboardYear)) {
    selectedDashboardYear = currentYear;
  }

  const sel = document.getElementById('dashboardYear');
  if (sel) {
    sel.innerHTML = sortedDesc.map(y => `<option value="${y}">${y}</option>`).join('') +
                    `<option value="all">Все годы</option>`;
    sel.value = selectedDashboardYear;
  }

  // Same for journal year filter
  const jSel = document.getElementById('filterYear');
  if (jSel) {
    const cur = jSel.value;
    jSel.innerHTML = `<option value="">Все годы</option>` +
                     sortedDesc.map(y => `<option value="${y}">${y}</option>`).join('');
    jSel.value = cur;
  }
}

function onDashboardYearChange(value) {
  selectedDashboardYear = value;
  refreshAll();
}

