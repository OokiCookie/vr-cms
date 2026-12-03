// ============================================================
// INSTRUCTOR MANAGEMENT — rename / merge / hide
//
// Stored on db_state.data:
//   db.hiddenInstructors = { "Имя Т.Р.": true, ... }
//
// Display logic: instructor breakdown panels filter by hiddenInstructors. Records keep
// their original instructor names (no data loss), so unhiding restores them in the UI.
// Renaming/merging mutates records.instructor in the cloud table (bulk PATCH) and locally.
// ============================================================

// Returns true if instructor should be excluded from the active list.
function isInstructorHidden(name) {
  return !!(db.hiddenInstructors && db.hiddenInstructors[name]);
}

// Rename or merge: pushes new name to all records where instructor == oldName.
// If `newName` is empty string, the field is set to null (effectively un-attributes records).
// Caller is responsible for awaiting and handling errors.
async function renameInstructor(oldName, newName) {
  return _enqueueRename(() => _renameInstructorImpl(oldName, newName));
}

async function _renameInstructorImpl(oldName, newName) {
  newName = (newName || '').trim();
  if (newName === oldName) return;
  // Note: PATCHing instructor to '' results in empty string, not null. We use null
  // to signify "no instructor" so that filters/breakdowns can group these together
  // under "— не указан —".
  const cloudValue = newName || null;
  await updateRecordsByField('instructor', oldName, cloudValue);
  // Mirror locally
  db.records.forEach(r => { if ((r.instructor || '') === oldName) r.instructor = cloudValue || ''; });
  syncBaseSnapshotRecords();
  // Also update db.instructors (custom-saved instructors): remove old, add new if non-empty
  if (db.instructors) db.instructors = db.instructors.filter(i => i !== oldName);
  if (newName && db.instructors && !db.instructors.includes(newName)) db.instructors.push(newName);
  // Drop the hidden flag for old name (no longer exists), preserve for new if it was hidden
  if (db.hiddenInstructors && db.hiddenInstructors[oldName]) {
    delete db.hiddenInstructors[oldName];
  }
}

// Hide / unhide: pure UI state, doesn't touch records.
function setInstructorHidden(name, hidden) {
  if (!db.hiddenInstructors) db.hiddenInstructors = {};
  if (hidden) db.hiddenInstructors[name] = true;
  else delete db.hiddenInstructors[name];
}

// Global (cross-tool) hidden flag for the summary dashboard. Independent of the per-tool
// db.hiddenInstructors. Stored in the VR row (db_state.id=1), same shared-storage pattern
// as customEnterprises, so it's visible from every tool and from summary mode.
function isInstructorHiddenSummary(name) {
  return !!(db.hiddenInstructorsSummary && db.hiddenInstructorsSummary[name]);
}
function setInstructorHiddenSummary(name, hidden) {
  if (!db.hiddenInstructorsSummary) db.hiddenInstructorsSummary = {};
  if (hidden) db.hiddenInstructorsSummary[name] = true;
  else delete db.hiddenInstructorsSummary[name];
}
// Summary mode is read-only (no saveDB), so persist this single field via a direct
// read-modify-write PATCH to the VR row — mirrors the "push shared enterprises to VR row"
// path in saveDB. Returns true on success.
async function persistHiddenInstructorsSummary() {
  try {
    const vrGet = await fetch(`${SUPABASE_URL}/rest/v1/db_state?id=eq.1&select=data`, { headers: SB_HEADERS });
    if (!vrGet.ok) return false;
    const vrRows = await vrGet.json();
    const vrData = vrRows[0]?.data || {};
    vrData.hiddenInstructorsSummary = db.hiddenInstructorsSummary || {};
    vrData.lastModified = new Date().toISOString();
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/db_state?id=eq.1`,
      {
        method: 'PATCH',
        headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
        body: JSON.stringify({ data: vrData })
      }
    );
    return res.ok;
  } catch (e) {
    console.warn('Persist hiddenInstructorsSummary failed:', e);
    return false;
  }
}

// Returns only non-deleted records. Use this for ALL display, statistics, filters and exports.
// Use db.records directly only when adding/modifying records or working with the trash.
