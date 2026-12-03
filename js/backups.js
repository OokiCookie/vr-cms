// ============================================================
// BACKUPS — full DB snapshots stored in Supabase
//
// Stored in `backups` table (separate from db_state). Each backup is a complete copy
// of the live db JSON. Used for:
//   - Auto weekly snapshots (maybeAutoBackup, runs once per page load if last >7d ago)
//   - Pre-clear safety net (made before "Очистить базу")
//   - Manual backups initiated from the UI
//
// Retention: keep at most BACKUPS_MAX_KEEP newest. Older ones auto-deleted on each save.
// ============================================================
const BACKUPS_MAX_KEEP = 4;
const BACKUP_AUTO_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // weekly

// Create a new backup row in Supabase. Returns true on success.
// `reason` is short text shown in the UI list: 'auto-weekly', 'before-clear', 'manual', 'before-restore'.
async function createBackup(reason) {
  try {
    const snapshot = cloneDB(db);
    // Tag the backup with current tool so backups of one tool don't show up under another,
    // and so trim/auto-cron logic counts per-tool.
    const taggedReason = currentTool + ':' + reason;
    const res = await fetch(`${SUPABASE_URL}/rest/v1/backups`, {
      method: 'POST',
      headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' },
      body: JSON.stringify({ data: snapshot, reason: taggedReason })
    });
    if (!res.ok) {
      const t = await res.text();
      console.warn('createBackup failed:', t);
      return false;
    }
    // Trim to BACKUPS_MAX_KEEP newest after a successful insert
    await trimOldBackups();
    return true;
  } catch (e) {
    console.warn('createBackup error:', e.message);
    return false;
  }
}

// Delete all but the newest BACKUPS_MAX_KEEP backups for the current tool (by created_at desc).
async function trimOldBackups() {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/backups?select=id,reason&order=created_at.desc`,
      { headers: SB_HEADERS }
    );
    if (!res.ok) return;
    const rows = await res.json();
    // Only count this tool's backups. Legacy untagged rows (no ":" in reason) belong to VR.
    const isOurs = r => {
      if (!r.reason) return currentTool === 'vr';
      const idx = r.reason.indexOf(':');
      if (idx < 0) return currentTool === 'vr';
      return r.reason.slice(0, idx) === currentTool;
    };
    const ours = rows.filter(isOurs);
    const toDelete = ours.slice(BACKUPS_MAX_KEEP).map(r => r.id);
    if (!toDelete.length) return;
    // PostgREST allows DELETE with `id=in.(1,2,3)` filter
    await fetch(
      `${SUPABASE_URL}/rest/v1/backups?id=in.(${toDelete.join(',')})`,
      { method: 'DELETE', headers: { ...SB_HEADERS, 'Prefer': 'return=minimal' } }
    );
  } catch (e) {
    console.warn('trimOldBackups error:', e.message);
  }
}

// Get list of backups for current tool (newest first). Each item: { id, reason, created_at }.
// `reason` is returned normalized (without tool prefix) so existing UI code works unchanged.
async function listBackups() {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/backups?select=id,reason,created_at&order=created_at.desc`,
      { headers: SB_HEADERS }
    );
    if (!res.ok) return [];
    const rows = await res.json();
    // Filter by current tool prefix. Legacy untagged rows belong to VR.
    return rows.filter(r => {
      if (!r.reason) return currentTool === 'vr';
      const idx = r.reason.indexOf(':');
      if (idx < 0) return currentTool === 'vr';
      return r.reason.slice(0, idx) === currentTool;
    }).map(r => {
      if (!r.reason) return r;
      const idx = r.reason.indexOf(':');
      return (idx < 0) ? r : { ...r, reason: r.reason.slice(idx + 1) };
    });
  } catch (e) {
    console.warn('listBackups error:', e.message);
    return [];
  }
}

// Fetch one backup by id, returning its data field (the full DB snapshot).
async function fetchBackup(id) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/backups?id=eq.${id}&select=data`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const rows = await res.json();
  if (!rows.length) throw new Error('Бэкап не найден');
  return rows[0].data;
}

// Run on page load: if the most recent auto-weekly backup for the current tool is older
// than the interval (or doesn't exist), create one. This is "lazy cron" — depends on someone
// opening the app at least weekly; for our use case (5 active users) that's a safe assumption.
async function maybeAutoBackup() {
  try {
    // reason = '<tool>:auto-weekly' after v57. Legacy 'auto-weekly' without prefix counts for VR.
    const reasonFilter = currentTool === 'vr'
      ? `reason=in.(auto-weekly,vr:auto-weekly)`
      : `reason=eq.${currentTool}:auto-weekly`;
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/backups?select=created_at&${reasonFilter}&order=created_at.desc&limit=1`,
      { headers: SB_HEADERS }
    );
    if (!res.ok) return;
    const rows = await res.json();
    const last = rows[0]?.created_at ? new Date(rows[0].created_at).getTime() : 0;
    if (Date.now() - last >= BACKUP_AUTO_INTERVAL_MS) {
      // Make sure we have data to back up — skip if db is empty (e.g. first load failed)
      if (db && db.records && db.records.length > 0) {
        await createBackup('auto-weekly');
        console.log('Auto-weekly backup created for', currentTool);
      }
    }
  } catch (e) {
    console.warn('maybeAutoBackup error:', e.message);
  }
}

// Restore: replace current db with a backup's snapshot. Creates a 'before-restore'
// backup of current state first so the operation is reversible.
async function restoreBackup(id) {
  toast('Восстановление…', 'success');
  // Pause background polling for the duration of restore. Between the cloud DELETE and
  // INSERT batches the records table is empty in the cloud; if poll fires it would replace
  // local db with that empty state and the snapshot insert (still running) would be
  // followed by another stale local view.
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  try {
    // 1. Snapshot current state
    const ok = await createBackup('before-restore');
    if (!ok) {
      if (!confirm('Не удалось создать резервный снимок текущего состояния. Продолжить восстановление БЕЗ возможности отката?')) return;
    }
    // 2. Fetch the chosen backup
    let snapshot;
    try {
      snapshot = await fetchBackup(id);
    } catch (e) {
      toast('Ошибка загрузки бэкапа: ' + e.message, 'error');
      return;
    }
    // 2b. Warn if backup contains records tagged for a different tool than we're currently in.
    // fetchAllRecords filters by tool_type, so VR records restored while in Soldamatic mode would
    // sit in the cloud table but be invisible in the UI. Better to surface this before doing damage.
    const snapshotRecords = Array.isArray(snapshot.records) ? snapshot.records : [];
    const backupTools = [...new Set(snapshotRecords.map(r => r.toolType).filter(Boolean))];
    const foreign = backupTools.filter(t => t !== currentTool);
    if (foreign.length) {
      const foreignLabels = foreign.map(t => (TOOL_TYPES[t] && TOOL_TYPES[t].short) || t).join(', ');
      const currentLabel = (TOOL_TYPES[currentTool] && TOOL_TYPES[currentTool].short) || currentTool;
      if (!confirm(`В бэкапе есть записи для другого инструмента (${foreignLabels}), а сейчас открыт ${currentLabel}. После восстановления эти записи попадут в облако, но не будут видны в текущем интерфейсе. Продолжить?`)) {
        return;
      }
    }
    // 3. Replace cloud records table: delete all current rows, insert all from snapshot.
    // We do this BEFORE replacing local db so that if it fails, local state isn't half-applied.
    // Keep a copy of pre-restore records so we can attempt recovery if the snapshot insert
    // fails partway through — otherwise the cloud is left empty and the user has to manually
    // restore the 'before-restore' backup we just made.
    const preRestoreRecords = db.records.slice();
    try {
      const currentIds = db.records.map(r => r.id);
      if (currentIds.length) await deleteRecordsBatch(currentIds);
      if (snapshotRecords.length) {
        const CHUNK = 500;
        for (let i = 0; i < snapshotRecords.length; i += CHUNK) {
          await insertRecordsBatch(snapshotRecords.slice(i, i + CHUNK));
        }
      }
    } catch (e) {
      toast('Ошибка восстановления записей: ' + e.message, 'error');
      // Best-effort rollback: try to put the original records back so the cloud table
      // doesn't end up empty (or half-snapshot). If this also fails, the user still has
      // the 'before-restore' backup to fall back on manually.
      try {
        // Clean up whatever made it in during the failed restore, then re-insert originals.
        const partialIds = (await fetchAllRecords()).map(r => r.id);
        if (partialIds.length) await deleteRecordsBatch(partialIds);
        if (preRestoreRecords.length) {
          const CHUNK = 500;
          for (let i = 0; i < preRestoreRecords.length; i += CHUNK) {
            await insertRecordsBatch(preRestoreRecords.slice(i, i + CHUNK));
          }
        }
        toast('Откат к состоянию до восстановления выполнен', 'success');
      } catch (rollbackErr) {
        console.error('Restore rollback also failed:', rollbackErr);
        toast('Откат не удался. Используйте бэкап «before-restore» вручную.', 'error');
      }
      return;
    }
    // 4. Replace local db. Mark dirty + save explicitly so db_state reflects the snapshot too.
    db = snapshot;
    baseSnapshot = cloneDB(db);
    isDirty = true;
    await saveDB({ silent: true });
    refreshAll();
    toast('База восстановлена из бэкапа', 'success');
  } finally {
    // Restart polling regardless of outcome
    pollTimer = setInterval(backgroundPoll, POLL_INTERVAL);
  }
}

// Render the backups list table on the Export tab
async function renderBackupsList() {
  const tbody = document.getElementById('backupsBody');
  if (!tbody) return;
  document.getElementById('backupsMaxKeep').textContent = BACKUPS_MAX_KEEP;
  tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text3);padding:20px">Загрузка…</td></tr>';
  const list = await listBackups();
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text3);padding:20px">Нет бэкапов</td></tr>';
    return;
  }
  const reasonLabels = {
    'auto-weekly':    '<span class="badge badge-blue">Авто (еженедельно)</span>',
    'manual':         '<span class="badge badge-green">Вручную</span>',
    'before-clear':   '<span class="badge badge-red">Перед очисткой</span>',
    'before-restore': '<span class="badge badge-gold">Перед восстановлением</span>'
  };
  tbody.innerHTML = list.map(b => {
    const dt = new Date(b.created_at);
    const dateStr = `${formatDate(dt.toISOString().slice(0,10))} ${dt.toTimeString().slice(0,5)}`;
    const label = reasonLabels[b.reason] || `<span class="badge badge-blue">${b.reason||'—'}</span>`;
    return `<tr>
      <td class="mono" style="font-size:12px">${dateStr}</td>
      <td>${label}</td>
      <td><button class="btn btn-secondary btn-sm" onclick="confirmRestoreBackup(${b.id}, '${dateStr}')">↻ Восстановить</button></td>
    </tr>`;
  }).join('');
}

function confirmRestoreBackup(id, dateStr) {
  showModal('Восстановить из бэкапа?',
    `Текущая база будет заменена на снимок от ${dateStr}. Перед восстановлением автоматически создастся бэкап текущего состояния, чтобы можно было откатить.`,
    async () => {
      closeModal();
      await restoreBackup(id);
      renderBackupsList();
    });
}

async function manualBackupAndRefresh() {
  toast('Создаём бэкап…', 'success');
  const ok = await createBackup('manual');
  if (ok) {
    toast('Бэкап создан', 'success');
    renderBackupsList();
  } else {
    toast('Не удалось создать бэкап', 'error');
  }
}

// ============================================================
// CLEAR DB FLOW (3-layer protection)
// ============================================================
let clearDBBackupReady = false;

function openClearDBModal() {
  clearDBBackupReady = false;
  document.getElementById('clearDBCount').textContent = (db.records || []).filter(r => !r.deleted).length;
  document.getElementById('clearDBPhrase').value = '';
  document.getElementById('clearDBConfirmBtn').disabled = true;
  document.getElementById('clearDBBackupSpinner').innerHTML = '<i class="ti ti-loader-2" style="animation:spin 1s linear infinite"></i>';
  document.getElementById('clearDBBackupMsg').textContent = 'Создаём бэкап в облаке…';
  document.getElementById('clearDBModalOverlay').classList.add('open');

  // Kick off backup creation in the background; user can't confirm until it completes.
  createBackup('before-clear').then(ok => {
    if (ok) {
      clearDBBackupReady = true;
      document.getElementById('clearDBBackupSpinner').innerHTML = '<i class="ti ti-circle-check-filled" style="color:var(--green)"></i>';
      document.getElementById('clearDBBackupMsg').textContent = 'Бэкап создан. Доступен в разделе «Бэкапы».';
      // Re-evaluate confirm button enabled state
      document.getElementById('clearDBConfirmBtn').disabled = document.getElementById('clearDBPhrase').value !== 'ОЧИСТИТЬ';
    } else {
      document.getElementById('clearDBBackupSpinner').innerHTML = '<i class="ti ti-alert-triangle" style="color:var(--red)"></i>';
      document.getElementById('clearDBBackupMsg').textContent = 'Не удалось создать бэкап. Очистка заблокирована.';
    }
  });
}

function closeClearDBModal() {
  document.getElementById('clearDBModalOverlay').classList.remove('open');
}

async function confirmClearDB() {
  if (!clearDBBackupReady) { toast('Бэкап ещё не создан', 'error'); return; }
  if (document.getElementById('clearDBPhrase').value !== 'ОЧИСТИТЬ') { toast('Введите слово точно как указано', 'error'); return; }
  // Wipe all records from the cloud records table, then locally
  try {
    const allIds = db.records.map(r => r.id);
    await deleteRecordsBatch(allIds);
  } catch (e) {
    toast('Ошибка очистки: ' + e.message, 'error');
    return;
  }
  db.records = [];
  logRecordChanges();
  syncBaseSnapshotRecords();
  refreshAll();
  closeClearDBModal();
  toast('Журнал очищен. Бэкап доступен для восстановления.', 'success');
  renderBackupsList();
}

