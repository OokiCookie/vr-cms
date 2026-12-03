function activeRecords() {
  return db.records.filter(r => !r.deleted);
}

// Fetch latest db from cloud. Returns parsed db object or null on error.
async function fetchCloudDB() {
  // Two parallel requests: db_state (refs/groups/QRs/flags) + records table (filtered by tool_type).
  // For non-VR tools we ALSO fetch the VR row to read shared customEnterprises.
  const toolId = currentDbStateId();
  const fetches = [
    fetch(`${SUPABASE_URL}/rest/v1/db_state?id=eq.${toolId}&select=data`, { headers: SB_HEADERS }),
    fetchAllRecords()
  ];
  if (currentTool !== 'vr') {
    fetches.push(
      fetch(`${SUPABASE_URL}/rest/v1/db_state?id=eq.1&select=data`, { headers: SB_HEADERS })
    );
  }
  const results = await Promise.all(fetches);
  const stateRes = results[0];
  const records  = results[1];
  const vrRes    = results[2]; // undefined when currentTool === 'vr'
  if (!stateRes.ok) throw new Error('HTTP ' + stateRes.status + ' ' + stateRes.statusText);
  const rows = await stateRes.json();
  let data;
  if (!rows.length) {
    data = { version: '1.0', lastModified: null, records: [] };
  } else {
    data = rows[0].data || { version: '1.0', lastModified: null, records: [] };
  }
  // Capture legacy records count BEFORE overwriting data.records with table contents.
  // The migration trigger uses this to know whether legacy storage has unsynced records
  // — not whether db.records is non-empty (it may already be filled from the table).
  data._legacyRecordsCount = Array.isArray(data.records) ? data.records.length : 0;
  // Records always come from the dedicated table; db_state.data.records is legacy/migration only.
  // If the table has rows, use them. Otherwise (pre-migration), fall back to data.records.
  if (records.length > 0) {
    data.records = records;
  } else if (!data.records) {
    data.records = [];
  }
  // Shared customEnterprises: for non-VR tools, override with VR's value.
  // hiddenInstructorsSummary is shared the same way (global hidden list for the summary
  // dashboard); for VR it's already in `data` since this IS the VR row.
  if (vrRes && vrRes.ok) {
    const vrRows = await vrRes.json();
    const vrData = vrRows[0]?.data || {};
    data.customEnterprises = Array.isArray(vrData.customEnterprises) ? vrData.customEnterprises : [];
    data.hiddenInstructorsSummary = vrData.hiddenInstructorsSummary || {};
  }
  return data;
}

// Load DB state from Supabase. Called on page load and on manual refresh.
async function loadDB() {
  isLoading = true;
  setFileStatus('yellow', 'Загрузка из облака…');
  try {
    db = await fetchCloudDB();

    // One-time migration v43: move records from db_state.data.records into dedicated `records` table.
    // Trigger condition: legacy storage (db_state.data.records) has entries AND records table is empty.
    // We check _legacyRecordsCount (captured in fetchCloudDB before overwriting db.records with
    // table contents) — using db.records.length here would be wrong, because that field already
    // reflects the table state if records were imported through the new flow.
    let migratedRecords = 0;
    let migrationFlagJustSet = false;
    const legacyCount = db._legacyRecordsCount || 0;
    const tableHasRecords = db.records.length > 0 && legacyCount === 0;
    if (!db.recordsMigrated && legacyCount > 0 && !tableHasRecords) {
      try {
        setFileStatus('yellow', 'Миграция записей в таблицу…');
        await insertRecordsBatch(db.records);
        migratedRecords = db.records.length;
        db.recordsMigrated = true;
        migrationFlagJustSet = true;
        console.log(`Migrated ${migratedRecords} records to dedicated table`);
      } catch (mErr) {
        console.error('Records migration failed:', mErr);
        toast('Ошибка миграции записей: ' + mErr.message, 'error');
        // Don't continue load — leave the user in a known state where db has old records
        setFileStatus('red', 'Миграция не выполнена');
        return false;
      }
    } else if (!db.recordsMigrated && tableHasRecords) {
      // Table already has records (e.g. populated via JSON import), no legacy left to migrate.
      // Just set the flag so the trigger doesn't fire next time.
      db.recordsMigrated = true;
      migrationFlagJustSet = true;
    }
    // Strip the diagnostic field — don't persist it to db_state
    delete db._legacyRecordsCount;

    // Auto-purge trashed records older than retention period.
    const purged = await purgeOldTrash();
    // One-time migration: backfill ref books from existing records.
    // Only runs if the flag is unset (i.e. before this version of the app).
    // Without this, courses/enterprises/instructors that exist in records but not
    // in refs would silently vanish from autocomplete suggestions when we switched
    // suggestions to "refs only" mode.
    let backfilled = 0;
    let backfillFlagJustSet = false;
    if (!db.refsBackfilled) {
      backfilled = backfillRefBooksFromRecords();
      db.refsBackfilled = true;
      backfillFlagJustSet = true;
    }
    // One-time normalization migration (v60+). Collapses case/whitespace duplicates that
    // accumulated before normName/dedupByNormKey were enforced at every entry point.
    // Touches cloud (PATCHes records) so we set the flag eagerly to make it idempotent
    // even if a later step fails — re-running on subsequent loads would create empty
    // backups for no reason.
    let normalizedCount = 0;
    let normalizeFlagJustSet = false;
    if (!db.refsNormalized) {
      try {
        normalizedCount = await migrateNormalizeRefs();
      } catch (e) {
        console.error('Normalize migration failed:', e);
        toast('Ошибка нормализации справочников: ' + e.message, 'error');
      }
      db.refsNormalized = true;
      normalizeFlagJustSet = true;
    }
    baseSnapshot = cloneDB(db);
    lastFingerprint = null; // set just below from the server, so the cache/poll baseline matches the data we loaded
    try { lastFingerprint = await fetchFingerprint(); } catch (e) { lastFingerprint = null; }
    isDirty = false;
    setFileStatus('green', 'Сохранено');
    document.getElementById('saveBtn').disabled = true;
    refreshAll();
    // If we changed anything during load, persist it back silently
    if (purged > 0 || backfilled > 0 || backfillFlagJustSet || migratedRecords > 0 || migrationFlagJustSet || normalizedCount > 0 || normalizeFlagJustSet) {
      if (purged > 0) console.log(`Auto-purged ${purged} old trashed records`);
      if (backfilled > 0) console.log(`Backfilled ${backfilled} entries into ref books`);
      if (normalizedCount > 0) {
        console.log(`Normalized ${normalizedCount} duplicate ref entries`);
        toast(`Справочники: схлопнуто дублей: ${normalizedCount}`, 'success');
      }
      if (migratedRecords > 0) toast(`Миграция: ${migratedRecords} записей перенесено в новую таблицу`, 'success');
      isDirty = true;
      document.getElementById('saveBtn').disabled = false;
      setTimeout(() => saveDB({ silent: true }), 100);
    }
    return true;
  } catch(e) {
    console.error('loadDB error:', e);
    setFileStatus('red', 'Облако недоступно');
    toast('Ошибка загрузки: ' + e.message, 'error');
    document.getElementById('saveBtn').disabled = true;
    return false;
  } finally {
    isLoading = false;
  }
}

// One-time migration helper: scan records for distinct courses/enterprises/instructors,
// add any that are missing from db.customCourses / db.customEnterprises / db.instructors.
// Returns total number of new entries added.
function backfillRefBooksFromRecords() {
  if (!db.customCourses)     db.customCourses = [];
  if (!db.customEnterprises) db.customEnterprises = [];
  if (!db.instructors)       db.instructors = [];

  const recs = db.records || [];
  let added = 0;

  // Dedup by normalized key (collapsed whitespace + lowercase). Without this, records
  // with " Стропальщик" added themselves alongside an existing "Стропальщик" in the
  // ref book — exactly the source of the "ghost duplicates" §3.4 of the v58 review
  // couldn't find a root cause for.
  const courses = new Set(db.customCourses.map(normKey));
  const ents    = new Set(db.customEnterprises.map(normKey));
  const instrs  = new Set(db.instructors.map(normKey));

  recs.forEach(r => {
    const c = normName(r.course);
    const e = normName(r.enterprise);
    const i = normName(r.instructor);
    if (c && !courses.has(c.toLowerCase())) {
      db.customCourses.push(c); courses.add(c.toLowerCase()); added++;
    }
    if (e && !ents.has(e.toLowerCase())) {
      db.customEnterprises.push(e); ents.add(e.toLowerCase()); added++;
    }
    if (i && !instrs.has(i.toLowerCase())) {
      db.instructors.push(i); instrs.add(i.toLowerCase()); added++;
    }
  });
  return added;
}

// One-time migration: collapse case/whitespace duplicates that accumulated before
// normalization was enforced at every entry point (v60+).
//
// Walks customCourses / customEnterprises / instructors. For each group of entries
// that share normKey() (e.g. "Стропальщик", " Стропальщик", "стропальщик"), picks
// the longest/first-seen as canonical and PATCHes records.course / records.enterprise
// / records.instructor in the cloud to the canonical name. Local db.records is
// updated in sync.
//
// Enterprise rename PATCHes are unscoped (shared across tools) — same as
// _renameEnterpriseImpl. Course/instructor PATCHes are scoped to currentTool.
//
// Creates a 'before-normalize' backup first so a botched migration is reversible.
// Returns the number of duplicate entries collapsed (cosmetic, for logging).
async function migrateNormalizeRefs() {
  // Find duplicate groups in a list. Returns array of { canonical, aliases[] }.
  const findDupes = (arr) => {
    const groups = new Map(); // key -> { entries: [original strings] }
    (arr || []).forEach(v => {
      const norm = normName(v);
      if (!norm) return;
      const key = norm.toLowerCase();
      if (!groups.has(key)) groups.set(key, { entries: [] });
      groups.get(key).entries.push(v);
    });
    const out = [];
    for (const { entries } of groups.values()) {
      // Pick first entry whose normName matches the entry as-is (already normalized).
      // If none, pick the first non-empty entry and use its normName as canonical.
      let canonical = entries.find(e => e === normName(e));
      if (!canonical) canonical = normName(entries[0]);
      const aliases = entries.filter(e => e !== canonical);
      if (aliases.length) out.push({ canonical, aliases });
    }
    return out;
  };

  const courseDupes = findDupes(db.customCourses);
  const entDupes    = findDupes(db.customEnterprises);
  const instrDupes  = findDupes(db.instructors);

  const totalDupes = courseDupes.length + entDupes.length + instrDupes.length;
  if (totalDupes === 0) return 0;

  // Safety net before mutating cloud data
  try { await createBackup('before-normalize'); }
  catch (e) { console.warn('Pre-normalize backup failed, continuing anyway:', e.message); }

  let collapsed = 0;

  // Helper: rewrite alias -> canonical in cloud (PATCH records) and locally.
  // `scoped`: pass false for enterprises (shared across tools), true otherwise.
  const rewrite = async (column, canonical, aliases, scoped) => {
    for (const alias of aliases) {
      if (alias === canonical) continue;
      try {
        await updateRecordsByField(column, alias, canonical, { scoped });
      } catch (e) {
        console.warn(`Normalize: failed to PATCH ${column}="${alias}" → "${canonical}":`, e.message);
        // Continue with others — partial cleanup is better than aborting.
      }
      // Mirror locally (works on the camelCase JS field, not snake_case)
      const jsField = column === 'tab_number' ? 'tabNumber' :
                      column === 'full_name'  ? 'fullName'  :
                      column;
      db.records.forEach(r => { if (r[jsField] === alias) r[jsField] = canonical; });
      collapsed++;
    }
  };

  for (const { canonical, aliases } of courseDupes) {
    await rewrite('course', canonical, aliases, true);
    // Migrate QR mapping if it lived under an alias
    if (db.courseQRs) {
      for (const alias of aliases) {
        if (db.courseQRs[alias] && !db.courseQRs[canonical]) db.courseQRs[canonical] = db.courseQRs[alias];
        delete db.courseQRs[alias];
      }
    }
    // Migrate group memberships
    if (db.courseGroups) {
      Object.keys(db.courseGroups).forEach(g => {
        db.courseGroups[g] = db.courseGroups[g].map(m => aliases.includes(m) ? canonical : m);
        // Dedup after substitution
        db.courseGroups[g] = [...new Set(db.courseGroups[g])];
      });
    }
  }
  for (const { canonical, aliases } of entDupes) {
    await rewrite('enterprise', canonical, aliases, false);
  }
  for (const { canonical, aliases } of instrDupes) {
    await rewrite('instructor', canonical, aliases, true);
    // hiddenInstructors flag migrates with the name
    if (db.hiddenInstructors) {
      for (const alias of aliases) {
        if (db.hiddenInstructors[alias]) db.hiddenInstructors[canonical] = true;
        delete db.hiddenInstructors[alias];
      }
    }
  }

  // Finally, dedup the ref-book arrays themselves
  db.customCourses     = dedupByNormKey(db.customCourses);
  db.customEnterprises = dedupByNormKey(db.customEnterprises);
  db.instructors       = dedupByNormKey(db.instructors);
  syncBaseSnapshotRecords();

  return collapsed;
}

// Smart merge: combine cloud version with our local changes since baseSnapshot.
// Strategy:
//   - records: 3-way merge by id. Detect what we added/updated/deleted vs base, apply atop cloud.
//     For records updated on both sides — last-write-wins (our version).
//   - customCourses, customEnterprises, instructors: "ours wins". Ref books are edited by a
//     single user (admin), never concurrently. Union (the original strategy) leaked stale
//     pre-rename names back into the list as ghosts because it couldn't distinguish
//     "renamed by us" from "still present in cloud". With single-author ref books, "ours" is
//     the authoritative latest state.
//   - Other top-level fields: prefer our version.
function mergeDB(cloud, base, ours) {
  if (!base) return cloneDB(ours); // first save — nothing to merge against

  // ---- Records merge by id ----
  const baseById  = new Map((base.records  || []).map(r => [r.id, r]));
  const cloudById = new Map((cloud.records || []).map(r => [r.id, r]));
  const oursById  = new Map((ours.records  || []).map(r => [r.id, r]));

  // Records we deleted = in base, not in ours
  const ourDeletes = new Set();
  for (const id of baseById.keys()) if (!oursById.has(id)) ourDeletes.add(id);

  // Records we added or modified = in ours, AND (not in base OR different from base)
  const ourMutations = new Map();
  for (const [id, r] of oursById) {
    const baseR = baseById.get(id);
    if (!baseR || JSON.stringify(baseR) !== JSON.stringify(r)) ourMutations.set(id, r);
  }

  // Start from cloud, apply our deletes, then our mutations
  const merged = new Map(cloudById);
  for (const id of ourDeletes) merged.delete(id);
  for (const [id, r] of ourMutations) merged.set(id, r);

  const mergedRecords = [...merged.values()];

  return {
    ...cloud,
    ...ours,
    records: mergedRecords,
    // Ref books: ours wins (see function header).
    customCourses:     ours.customCourses     || cloud.customCourses     || [],
    customEnterprises: ours.customEnterprises || cloud.customEnterprises || [],
    instructors:       ours.instructors       || cloud.instructors       || [],
    // Merge QR map: ours wins on per-key conflict (we know what we just changed locally),
    // but cloud entries we never touched are preserved.
    courseQRs:         { ...(cloud.courseQRs||{}), ...(ours.courseQRs||{}) },
    // Course groups: merge per-key. ours wins on conflict (we just edited it locally),
    // cloud-only groups (set by other users) are preserved.
    courseGroups:      { ...(cloud.courseGroups||{}), ...(ours.courseGroups||{}) },
    lastModified: new Date().toISOString()
  };
}

// Save DB to Supabase with conflict-resolution merge.
async function saveDB(opts = {}) {
  const silent = opts.silent === true; // suppress toast for autosave

  // Summary mode is read-only — no per-tool db_state to save into.
  // This guard protects against any code path that might trigger saveDB indirectly
  // (autosave timer firing right after summary mode entry, etc.).
  if (summaryMode) {
    if (!silent) toast('Сводка — режим только просмотра', 'info');
    return;
  }

  if (!isDirty) {
    if (!silent) toast('Нет изменений для сохранения', 'success');
    return;
  }
  if (isSaving) return; // another save in progress
  isSaving = true;

  // Cancel pending autosave — we're saving now
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }

  setFileStatus('yellow', 'Сохранение…');
  try {
    // 0. Compute audit events (what WE changed since last sync) BEFORE merging
    const auditEvents = computeAuditEvents(baseSnapshot, db);

    // 1. Read current cloud version
    const cloud = await fetchCloudDB();

    // 2. Detect if cloud changed since our last sync
    const cloudStr = JSON.stringify(cloud);
    const baseStr  = baseSnapshot ? JSON.stringify(baseSnapshot) : null;
    const conflicted = baseStr !== null && cloudStr !== baseStr;

    // 3. Merge if needed, otherwise just stamp & send our version
    let toSave;
    if (conflicted) {
      toSave = mergeDB(cloud, baseSnapshot, db);
      console.log('saveDB: conflict detected — merged with cloud version');
    } else {
      toSave = cloneDB(db);
      toSave.lastModified = new Date().toISOString();
    }

    // 4. Strip records before persisting db_state.
    // After migration, records live in the dedicated `records` table — they're inserted/updated
    // by addRecord/deleteRecord/etc directly. db_state.data should hold only refs, groups,
    // QRs, instructors, flags. Sending `records: []` keeps the field present (so old code that
    // checks `data.records` still works) without bloating the row.
    const stateForCloud = { ...toSave, records: [] };
    // For non-VR tools, customEnterprises is shared via the VR row — strip it from the body
    // sent to this tool's row, and push changes to the VR row separately below.
    let enterprisesToPushToVR = null;
    if (currentTool !== 'vr') {
      // Did we change customEnterprises since last load?
      const baseEnts = JSON.stringify((baseSnapshot && baseSnapshot.customEnterprises) || []);
      const oursEnts = JSON.stringify(stateForCloud.customEnterprises || []);
      if (baseEnts !== oursEnts) {
        enterprisesToPushToVR = stateForCloud.customEnterprises || [];
      }
      delete stateForCloud.customEnterprises;
      // hiddenInstructorsSummary is global too — lives only in the VR row. Editing happens
      // in summary mode via persistHiddenInstructorsSummary, never through a per-tool save,
      // so just strip it from non-VR rows to avoid a stale duplicate.
      delete stateForCloud.hiddenInstructorsSummary;
    }

    // 5. Upsert to cloud (db_state only — records were already synced individually)
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/db_state?on_conflict=id`,
      {
        method: 'POST',
        headers: { ...SB_HEADERS, 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ id: currentDbStateId(), data: stateForCloud })
      }
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error('HTTP ' + res.status + ': ' + errText);
    }

    // 5b. If customEnterprises changed and we're not in VR — push them into the VR row.
    // Read-modify-write to avoid clobbering other fields in id=1.
    if (enterprisesToPushToVR !== null) {
      try {
        const vrGet = await fetch(`${SUPABASE_URL}/rest/v1/db_state?id=eq.1&select=data`, { headers: SB_HEADERS });
        if (vrGet.ok) {
          const vrRows = await vrGet.json();
          const vrData = vrRows[0]?.data || {};
          vrData.customEnterprises = enterprisesToPushToVR;
          vrData.lastModified = new Date().toISOString();
          await fetch(
            `${SUPABASE_URL}/rest/v1/db_state?id=eq.1`,
            {
              method: 'PATCH',
              headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
              body: JSON.stringify({ data: vrData })
            }
          );
        }
      } catch (eEnt) {
        console.warn('Push shared enterprises to VR row failed:', eEnt);
      }
    }

    // 6. Update local state to match what we saved
    db = toSave;
    baseSnapshot = cloneDB(toSave);
    lastFingerprint = null; // our own write bumped updated_at — recapture baseline so the next poll doesn't re-fetch it as a "change"
    isDirty = false;
    document.getElementById('saveBtn').disabled = true;
    setFileStatus('green', 'Сохранено');

    // 7. Log audit events to Supabase (fire-and-forget — don't block save success)
    if (auditEvents.length) logAuditEvents(auditEvents);

    if (conflicted) {
      // Re-render so user sees merged state
      refreshAll();
      toast('Сохранено (объединено с изменениями коллег)', 'success');
    } else if (!silent) {
      toast('Сохранено в облако', 'success');
    }
  } catch(e) {
    console.error('saveDB error:', e);
    setFileStatus('red', 'Ошибка сохранения');
    toast('Ошибка сохранения: ' + e.message, 'error');
  } finally {
    isSaving = false;
  }
}

// Manual refresh — reload from cloud. Warns if local changes would be lost.
async function reloadDB() {
  if (summaryMode) {
    // In summary mode, "reload" means re-fetch the cross-tool snapshot.
    await loadSummaryDB();
    toast('Сводка перезагружена', 'success');
    return;
  }
  if (isDirty && !confirm('Есть несохранённые изменения. Перезагрузить из облака? Локальные изменения будут потеряны.')) return;
  await loadDB();
  for (const k in toolCache) delete toolCache[k]; // manual refresh — force a fresh load of every tool on next visit
  summaryCache = null;       // and a fresh summary on next entry
  crossToolNameIndex = null; // rebuild the cross-tool suggestion index on next use
  toast('База перезагружена из облака', 'success');
}

// Background poll — quietly pull latest cloud version every POLL_INTERVAL ms.
// Skips if user has unsaved changes (don't clobber their work).
// Lightweight "did anything change?" check. Returns a tiny signature string built from the
// newest updated_at + row count of the current tool's records, plus the newest updated_at of
// the relevant db_state rows (this tool's row + the shared VR row id=1 used for enterprises/
// flags). Tens of bytes instead of the whole table — the basis for cheap polling.
async function fetchFingerprint(scope = 'tool') {
  // scope 'tool' → current tool only; scope 'all' → across all tools (used by summary mode).
  const recFilter = scope === 'all' ? '' : `tool_type=eq.${currentTool}&`;
  // records: newest updated_at (1 row) + total count (count=exact returns it in a header).
  const recRes = await fetch(
    `${SUPABASE_URL}/rest/v1/records?${recFilter}select=updated_at&order=updated_at.desc&limit=1`,
    { headers: { ...SB_HEADERS, 'Prefer': 'count=exact' } }
  );
  if (!recRes.ok) throw new Error('fingerprint records HTTP ' + recRes.status);
  const recRows = await recRes.json();
  const recMax = recRows[0]?.updated_at || '';
  const recCount = (recRes.headers.get('content-range') || '').split('/')[1] || '';
  // db_state: all rows for 'all', else this tool's row + shared VR row (id=1). Newest wins.
  const stFilter = scope === 'all' ? '' : `id=in.(1,${currentDbStateId()})&`;
  const stRes = await fetch(
    `${SUPABASE_URL}/rest/v1/db_state?${stFilter}select=updated_at`,
    { headers: SB_HEADERS }
  );
  if (!stRes.ok) throw new Error('fingerprint db_state HTTP ' + stRes.status);
  const stRows = await stRes.json();
  const stateMax = stRows.map(r => r.updated_at || '').sort().pop() || '';
  return `${recMax}|${recCount}|${stateMax}`;
}

async function backgroundPoll() {
  if (isDirty || isSaving || isLoading || document.hidden) return;
  // In summary mode the background poll exists but doesn't read db_state — there's no
  // per-tool state to refresh. Skip it: the user can manually press "Обновить" to reload
  // summaryRecords. Auto-refresh of summary cross-tool data is not implemented to avoid
  // extra full-table fetches on every interval.
  if (summaryMode) return;
  // Pin the tool we're polling for. fetchCloudDB reads currentTool internally; if the user
  // switches tools mid-poll, the cloud snapshot we get back will be for the wrong tool and
  // applying it to `db` would overwrite the just-loaded data for the new tool.
  const polledTool = currentTool;
  try {
    // Cheap step: ask the server only "did anything change?" (a tiny fingerprint) instead of
    // downloading every record. The expensive full fetch below runs ONLY when it differs.
    const fp = await fetchFingerprint();
    // Re-check after this short call — conditions may have changed while it was in flight.
    if (currentTool !== polledTool || summaryMode || isDirty || isSaving) return;
    // A null baseline means we just loaded/saved and haven't reconciled a fingerprint yet.
    // Force one full sync so any change that landed between the load and this first check
    // gets pulled in (a lazy "capture baseline and skip" here would silently swallow it).
    // Once lastFingerprint is set, the equality check skips all unchanged ticks cheaply.
    if (lastFingerprint !== null && fp === lastFingerprint) return; // nothing changed remotely — the common case, no download

    // Fingerprint moved → something changed. NOW do the full fetch and adopt it.
    const cloud = await fetchCloudDB();
    // Re-check AFTER the network call. fetchCloudDB can take 1-3 sec; during that window
    // the user may have started typing — isDirty would now be true, but the original guard
    // at function entry already passed. Applying the cloud snapshot would clobber their work.
    // (Leave lastFingerprint stale here so a later poll re-detects and adopts once it's safe.)
    if (isDirty || isSaving) return;
    // Same idea for tool: if currentTool changed while we were waiting, discard this snapshot.
    if (currentTool !== polledTool) return;
    // Also: if user entered summary mode while we were fetching, drop the snapshot — we're
    // not displaying per-tool data right now and applying it would be wasted work.
    if (summaryMode) return;
    const cloudStr = JSON.stringify(cloud);
    const baseStr  = baseSnapshot ? JSON.stringify(baseSnapshot) : null;
    lastFingerprint = fp; // reconciled with this fingerprint either way (own save or colleague's change)
    if (cloudStr === baseStr) return; // the change was our own save — nothing new to show
    // Remote has newer data — adopt it
    db = cloud;
    baseSnapshot = cloneDB(cloud);
    refreshAll();
    setFileStatus('green', 'Обновлено из облака');
    toast('Подгружены изменения от коллег', 'success');
  } catch(e) {
    console.warn('backgroundPoll error:', e.message);
    // Don't show error toast for background poll — silent failure is fine
  }
}

function setFileStatus(color, text) {
  document.getElementById('statusDot').className = 'status-dot ' + color;
  document.getElementById('filePath').textContent = text;
}

// Called by every mutation (addRecord, deleteRecord, import, rename, etc).
// Marks dirty + schedules autosave.
function markDirty() {
  // Summary mode is read-only — no path through here should fire, but if it does
  // (e.g. legacy code path we missed), don't corrupt state. Just no-op.
  if (summaryMode) return;
  isDirty = true;
  document.getElementById('saveBtn').disabled = false;
  setFileStatus('yellow', 'Есть несохранённые изменения');

  // Reset debounce timer — save AUTOSAVE_DELAY ms after last change
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    saveDB({ silent: true });
  }, AUTOSAVE_DELAY);
}

