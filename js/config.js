// ============================================================
// SUPABASE CONFIG — два проекта: боевой и тестовый.
// Переключение CURRENT_ENV меняет к какому подключаемся.
// Тестовый проект имеет ключ нового формата (sb_publishable_*),
// боевой — старого (eyJ... JWT). Оба формата принимаются API
// одинаковыми хедерами apikey: и Authorization: Bearer.
// ============================================================
const SUPABASE_PROD = {
  URL: 'https://uvfydjqvurttsuaahfwb.supabase.co',
  KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV2ZnlkanF2dXJ0dHN1YWFoZndiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyMjIyMjIsImV4cCI6MjA5Mjc5ODIyMn0.HeQYXLLOx3bmc2JGaiIPs_Lap27aQGCziaiR--DiZsc'
};
const SUPABASE_TEST = {
  URL: 'https://tffkyrvmayznndnkffut.supabase.co',
  KEY: 'sb_publishable_b9BpCHHqmCVjM427clWI3A_4nRd-xVa'
};

// Меняй между 'prod' и 'test' для переключения окружения.
// На GitHub Pages должен быть 'prod'. Локально для тестов — 'test'.
const CURRENT_ENV = 'prod';

const SUPABASE_URL = (CURRENT_ENV === 'test' ? SUPABASE_TEST : SUPABASE_PROD).URL;
const SUPABASE_KEY = (CURRENT_ENV === 'test' ? SUPABASE_TEST : SUPABASE_PROD).KEY;
const DB_ROW_ID = 1; // ID единственной строки в таблице db_state

// Salt for password hashing. Not a secret — its purpose is just to make sure that two systems
// with the same password don't end up with the same hash, and that pre-computed rainbow tables
// for SHA-256 don't trivially crack it.
const AUTH_SALT = 'vr-cms-erg-2026';

// ============================================================
// MULTI-CMS (v57): tool switcher in header.
// Each tool has its own db_state row, its own course/instructor refs, its own backups.
// Enterprises are shared: always read from db_state.id=1 (VR row).
// Records live in one table with tool_type column.
// ============================================================
const TOOL_TYPES = {
  vr:     { dbStateId: 1, label: 'VR обучение', short: 'VR' },
  welder: { dbStateId: 2, label: 'Soldamatic',  short: 'Soldamatic' },
  other:  { dbStateId: 3, label: 'Прочие обучения', short: 'Прочие' }
};
let currentTool = 'vr';
function currentDbStateId() { return TOOL_TYPES[currentTool].dbStateId; }

// ============================================================
// SUMMARY MODE (v63): cross-tool read-only aggregated view.
// When active, dashboard and trainers tab show data across all tools combined.
// All mutations are disabled; record-writing tabs are hidden in the nav.
// `currentTool` keeps its previous value so a tool switch returns to its data
// without a network reload.
// ============================================================
let summaryMode = false;
let trainerToolFilter = ''; // when set, trainer card shows only this tool_type (clicked breakdown chip)
let summaryRecords = []; // cross-tool records, populated by loadSummaryDB()
// Shared accessor used by dashboard/trainers: returns summaryRecords in summary mode,
// otherwise activeRecords() (per-tool). All non-deleted only.
function activeRecordsForView() {
  return summaryMode
    ? summaryRecords.filter(r => !r.deleted)
    : activeRecords();
}
// Display color per tool — kept in one place so dashboard, breakdown cards and
// stacked chart all stay in sync.
const TOOL_COLORS = {
  vr:     '#378ADD',
  welder: '#D85A30',
  other:  '#1D9E75'
};
const TOOL_ORDER = ['vr', 'welder', 'other']; // tools to show in summary aggregation
function toolLabel(t) {
  return (TOOL_TYPES[t] && TOOL_TYPES[t].short) || t;
}

