// ============================================================
// SUPABASE CLOUD STORAGE + SMART MERGE + AUTOSAVE + BACKGROUND POLL
// ============================================================
const SB_HEADERS = {
  'apikey': SUPABASE_KEY,
  'Authorization': 'Bearer ' + SUPABASE_KEY,
  'Content-Type': 'application/json'
};

// ============================================================
// RECORDS API — paginated CRUD on the `records` table
//
// Each record gets one row in the `records` table. Columns use snake_case (PG convention),
// while in JS we use camelCase. recordToDB/recordFromDB convert between the two.
//
// Pagination is necessary because Supabase caps SELECTs at 1000 rows per response by default.
// fetchAllRecords loops with Range headers until everything is loaded.
// ============================================================
const RECORDS_PAGE_SIZE = 1000;

// Map a JS record object to a DB row (camelCase → snake_case for column names).
// The id, date, month, course, instructor, completion, hours, deleted fields keep their names.
function recordToDB(rec) {
  return {
    id: rec.id,
    date: rec.date || null,
    month: rec.month || null,
    enterprise: rec.enterprise || null,
    department: rec.department || null,
    tab_number: rec.tabNumber || null,
    full_name: rec.fullName || null,
    position: rec.position || null,
    course: rec.course || null,
    completion: (typeof rec.completion === 'number') ? rec.completion : (parseInt(rec.completion) || 0),
    hours: (typeof rec.hours === 'number') ? rec.hours : (parseInt(rec.hours) || 8),
    instructor: rec.instructor || null,
    survey: !!rec.survey,
    created_at: rec.createdAt || null,
    deleted: !!rec.deleted,
    deleted_at: rec.deletedAt || null,
    tool_type: rec.toolType || currentTool
  };
}

// Inverse of recordToDB: convert a DB row back to a JS record object.
function recordFromDB(row) {
  return {
    id: row.id,
    date: row.date || '',
    month: row.month || '',
    enterprise: row.enterprise || '',
    department: row.department || '',
    tabNumber: row.tab_number || '',
    fullName: row.full_name || '',
    position: row.position || '',
    course: row.course || '',
    completion: row.completion || 0,
    hours: row.hours || 8,
    instructor: row.instructor || '',
    survey: !!row.survey,
    createdAt: row.created_at || '',
    deleted: !!row.deleted,
    deletedAt: row.deleted_at || null,
    toolType: row.tool_type || 'vr'
  };
}

// Fetch ALL records from the `records` table with pagination via Range header.
// Returns array of camelCase JS objects (already converted from DB snake_case).
async function fetchAllRecords() {
  const all = [];
  let from = 0;
  // Safety cap: 50 pages × 1000 = 50k records. Increase if you ever approach this.
  for (let page = 0; page < 50; page++) {
    const to = from + RECORDS_PAGE_SIZE - 1;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/records?select=*&order=date.desc&tool_type=eq.${currentTool}`,
      { headers: { ...SB_HEADERS, 'Range': `${from}-${to}`, 'Range-Unit': 'items' } }
    );
    if (!res.ok) throw new Error('fetchAllRecords HTTP ' + res.status);
    const rows = await res.json();
    if (!rows.length) break;
    all.push(...rows.map(recordFromDB));
    if (rows.length < RECORDS_PAGE_SIZE) break; // last page
    from += RECORDS_PAGE_SIZE;
  }
  return all;
}

// Cross-tool variant: fetch records from ALL tools (no tool_type filter).
// Used only by summary mode. Returns a flat array; consumers group by `toolType`.
async function fetchAllRecordsAcrossTools() {
  const all = [];
  let from = 0;
  for (let page = 0; page < 50; page++) {
    const to = from + RECORDS_PAGE_SIZE - 1;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/records?select=*&order=date.desc`,
      { headers: { ...SB_HEADERS, 'Range': `${from}-${to}`, 'Range-Unit': 'items' } }
    );
    if (!res.ok) throw new Error('fetchAllRecordsAcrossTools HTTP ' + res.status);
    const rows = await res.json();
    if (!rows.length) break;
    all.push(...rows.map(recordFromDB));
    if (rows.length < RECORDS_PAGE_SIZE) break;
    from += RECORDS_PAGE_SIZE;
  }
  return all;
}

// Guard for record-mutating functions. In summary mode, all writes are forbidden:
// the UI hides mutation controls, but defense-in-depth catches any stray code path
// (autosave timers, deferred callbacks, console calls) that bypassed the UI guards.
function assertNotSummary(op) {
  if (summaryMode) throw new Error('Summary mode is read-only (' + op + ')');
}

// Insert a single record into the `records` table.
async function insertRecord(rec) {
  assertNotSummary('insertRecord');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/records`, {
    method: 'POST',
    headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
    body: JSON.stringify(recordToDB(rec))
  });
  if (!res.ok) throw new Error('insertRecord HTTP ' + res.status + ': ' + await res.text());
  crossToolNameIndex = null; // a new record changed the cross-tool name set — rebuild on next use
}

// Insert multiple records in a single POST. Used for group entry, Excel import, migration.
async function insertRecordsBatch(records) {
  assertNotSummary('insertRecordsBatch');
  if (!records.length) return;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/records`, {
    method: 'POST',
    headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
    body: JSON.stringify(records.map(recordToDB))
  });
  if (!res.ok) throw new Error('insertRecordsBatch HTTP ' + res.status + ': ' + await res.text());
  crossToolNameIndex = null; // new records changed the cross-tool name set — rebuild on next use
}

// Update specific fields of a record. `patch` is in camelCase; converted to snake_case here.
async function updateRecord(id, patch) {
  assertNotSummary('updateRecord');
  // Build snake_case patch
  const snakePatch = {};
  if ('deleted' in patch)    snakePatch.deleted    = patch.deleted;
  if ('deletedAt' in patch)  snakePatch.deleted_at = patch.deletedAt;
  if ('date' in patch)       snakePatch.date       = patch.date;
  if ('month' in patch)      snakePatch.month      = patch.month;
  if ('enterprise' in patch) snakePatch.enterprise = patch.enterprise;
  if ('tabNumber' in patch)  snakePatch.tab_number = patch.tabNumber;
  if ('fullName' in patch)   snakePatch.full_name  = patch.fullName;
  if ('position' in patch)   snakePatch.position   = patch.position;
  if ('course' in patch)     snakePatch.course     = patch.course;
  if ('completion' in patch) snakePatch.completion = patch.completion;
  if ('survey' in patch) snakePatch.survey = !!patch.survey;
  if ('hours' in patch)      snakePatch.hours      = patch.hours;
  if ('instructor' in patch) snakePatch.instructor = patch.instructor;

  const res = await fetch(`${SUPABASE_URL}/rest/v1/records?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
    body: JSON.stringify(snakePatch)
  });
  if (!res.ok) throw new Error('updateRecord HTTP ' + res.status + ': ' + await res.text());
  crossToolNameIndex = null; // a delete/restore/edit may change the cross-tool name set — rebuild on next use
}

// Permanently delete one record from the `records` table.
async function deleteRecordRow(id) {
  assertNotSummary('deleteRecordRow');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/records?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' }
  });
  if (!res.ok) throw new Error('deleteRecordRow HTTP ' + res.status + ': ' + await res.text());
}

// Permanently delete many records in a single DELETE call (using PostgREST `id=in.(...)` filter).
// Keeps the URL under typical limits by chunking IDs into groups of 100.
async function deleteRecordsBatch(ids) {
  assertNotSummary('deleteRecordsBatch');
  if (!ids.length) return;
  const CHUNK = 100;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const filter = chunk.map(id => encodeURIComponent(id)).join(',');
    const res = await fetch(`${SUPABASE_URL}/rest/v1/records?id=in.(${filter})`, {
      method: 'DELETE',
      headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' }
    });
    if (!res.ok) throw new Error('deleteRecordsBatch HTTP ' + res.status + ': ' + await res.text());
  }
}

// Bulk update all records where a column equals a given value.
// Used by renameCourse/renameEnterprise to propagate the new name through every record.
// Both `column` and `oldValue` are encoded for the URL filter; `newValue` goes in the body.
// `scoped` (default true) restricts PATCH to the current tool. Enterprises are shared
// across tools, so renameEnterprise calls this with scoped=false.
async function updateRecordsByField(column, oldValue, newValue, { scoped = true } = {}) {
  assertNotSummary('updateRecordsByField');
  const toolFilter = scoped ? `&tool_type=eq.${currentTool}` : '';
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/records?${column}=eq.${encodeURIComponent(oldValue)}${toolFilter}`,
    {
      method: 'PATCH',
      headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
      body: JSON.stringify({ [column]: newValue })
    }
  );
  if (!res.ok) throw new Error('updateRecordsByField HTTP ' + res.status + ': ' + await res.text());
}

// Deep clone via JSON. Used to snapshot db state.
function cloneDB(obj) { return JSON.parse(JSON.stringify(obj)); }

// Normalize a free-text entity name for storage: trim ends, collapse internal whitespace
// to single spaces. Doesn't lowercase — display case is preserved. Used at every entry
// point where a name is added to db.records, db.customCourses, db.customEnterprises, or
// db.instructors. Without this, " Стропальщик" and "Стропальщик " accumulate as separate
// entries in ref books and pollute autocomplete/filters.
function normName(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/\s+/g, ' ').trim();
}

// Key for case-insensitive duplicate detection. Used inside addRefCourse/Enterprise/Instructor
// Whitespace already collapsed by normName.
function normKey(s) {
  return normName(s).toLowerCase();
}

// Dedupe an array of names by normKey, preserving first occurrence's display form.
// Returns a new array.
function dedupByNormKey(arr) {
  const seen = new Set();
  const out = [];
  (arr || []).forEach(v => {
    const norm = normName(v);
    if (!norm) return;
    const key = norm.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(norm); }
  });
  return out;
}

// Keep baseSnapshot.records in sync with db.records after a successful cloud sync.
// Records now sync directly to the records table without going through saveDB/markDirty.
// If we don't update baseSnapshot here, the next saveDB will see all those record changes
// as "ours" diff and log them again to the audit log.
function syncBaseSnapshotRecords() {
  if (baseSnapshot) baseSnapshot.records = cloneDB(db.records);
}

