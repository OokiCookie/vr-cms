// ============================================================
// ИСТОРИЯ ИЗМЕНЕНИЙ (Audit log)
// ============================================================
const AUDIT_RETENTION_DAYS = 30;

// Compute diff between two db snapshots, return array of human-readable events.
// Used at save time: compares baseSnapshot (last sync) with current db.
function computeAuditEvents(base, current) {
  const events = [];
  if (!base) return events;

  const baseMap = new Map((base.records || []).map(r => [r.id, r]));
  const curMap  = new Map((current.records || []).map(r => [r.id, r]));

  let added = 0, restored = 0, deleted = 0, updated = 0, purged = 0;
  const updatedSamples = [];

  for (const [id, cur] of curMap) {
    const old = baseMap.get(id);
    if (!old) {
      // New record in current that wasn't in base
      if (cur.deleted) continue; // imported as deleted? skip, edge case
      added++;
      if (added <= 3) events.push({ action: 'add', summary: `Добавлена запись: ${cur.fullName||'?'} — ${cur.course||'?'}` });
    } else {
      // Existed in base
      if (!old.deleted && cur.deleted) {
        deleted++;
        if (deleted <= 3) events.push({ action: 'delete', summary: `В корзину: ${cur.fullName||'?'} — ${cur.course||'?'}` });
      } else if (old.deleted && !cur.deleted) {
        restored++;
        if (restored <= 3) events.push({ action: 'restore', summary: `Восстановлено: ${cur.fullName||'?'} — ${cur.course||'?'}` });
      } else if (!old.deleted && !cur.deleted) {
        // Check for content change (excluding deleted/deletedAt)
        const oldClean = { ...old }; delete oldClean.deleted; delete oldClean.deletedAt;
        const curClean = { ...cur }; delete curClean.deleted; delete curClean.deletedAt;
        if (JSON.stringify(oldClean) !== JSON.stringify(curClean)) {
          updated++;
          if (updated <= 3) updatedSamples.push(`${cur.fullName||'?'} — ${cur.course||'?'}`);
        }
      }
    }
  }
  // Records that existed in base but disappeared completely from current = purged from trash
  for (const [id, old] of baseMap) {
    if (!curMap.has(id)) purged++;
  }

  if (updated > 0) {
    events.push({ action: 'update', summary: `Изменено записей: ${updated}` + (updatedSamples.length ? ` (${updatedSamples.join(', ')}${updated > 3 ? '…' : ''})` : '') });
  }
  // Aggregated counts when many at once (importing, bulk ops)
  if (added > 3) events.push({ action: 'add', summary: `Всего добавлено: ${added} записей` });
  if (deleted > 3) events.push({ action: 'delete', summary: `Всего перемещено в корзину: ${deleted}` });
  if (restored > 3) events.push({ action: 'restore', summary: `Всего восстановлено: ${restored}` });
  if (purged > 0) events.push({ action: 'delete', summary: `Удалено навсегда: ${purged}` });

  // Reference list changes (rename detection is hard without stable IDs — log as additions only)
  const baseRef = (key) => new Set(base[key] || []);
  const curRef  = (key) => new Set(current[key] || []);
  const compareList = (key, label) => {
    const b = baseRef(key), c = curRef(key);
    const addedItems = [...c].filter(x => !b.has(x));
    const removedItems = [...b].filter(x => !c.has(x));
    // Heuristic: if equal count added & removed → likely rename
    if (addedItems.length && removedItems.length && addedItems.length === removedItems.length) {
      events.push({ action: 'rename', summary: `Переименовано в "${label}": ${removedItems.join(', ')} → ${addedItems.join(', ')}` });
    } else {
      addedItems.forEach(x => events.push({ action: 'add', summary: `Добавлено в "${label}": ${x}` }));
      removedItems.forEach(x => events.push({ action: 'delete', summary: `Удалено из "${label}": ${x}` }));
    }
  };
  compareList('customCourses',     'Курсы');
  compareList('customEnterprises', 'Предприятия');
  compareList('instructors',       'Инструкторы');

  return events;
}

// Record changes go straight to the `records` table and then reset baseSnapshot.records,
// so the diff in saveDB never sees them. Call this right BEFORE syncBaseSnapshotRecords()
// in user actions: baseSnapshot still holds the pre-action records at that point.
function logRecordChanges() {
  if (!baseSnapshot) return;
  logAuditEvents(computeAuditEvents({ records: baseSnapshot.records }, { records: db.records }));
}

// Push an audit event to Supabase. Called after each successful save.
async function logAuditEvents(events) {
  if (!events || !events.length) return;
  // tool_type tags every event with the currently active tool (vr/welder/...). loadHistory
  // filters by it so each tool sees its own history; legacy rows with NULL tool_type from
  // pre-v62 are shown in every tool's history (no way to disambiguate them).
  const rows = events.map(e => ({
    action: e.action,
    summary: e.summary,
    tool_type: currentTool,
    created_at: new Date().toISOString()
  }));
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/audit_log`, {
      method: 'POST',
      headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
      body: JSON.stringify(rows)
    });
    if (!res.ok) {
      const err = await res.text();
      console.warn('Audit log write failed:', err);
    }
  } catch(e) {
    console.warn('Audit log network error:', e.message);
  }
}

// Purge audit_log entries older than retention period. Called once on load.
async function purgeOldAudit() {
  const cutoff = new Date(Date.now() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/audit_log?created_at=lt.${encodeURIComponent(cutoff)}`, {
      method: 'DELETE',
      headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' }
    });
  } catch(e) {
    console.warn('Audit purge failed:', e.message);
  }
}

let historyCache = []; // most recent fetched events

