// ============================================================
// КОРЗИНА (Trash)
// ============================================================
const TRASH_RETENTION_DAYS = 30;

// Permanently remove records that have been in trash longer than retention period.
// Called once on page load. Returns number of records purged.
async function purgeOldTrash() {
  const cutoff = Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const toPurge = db.records.filter(r => {
    if (!r.deleted) return false;
    if (!r.deletedAt) return false; // safety: don't purge if missing timestamp
    return new Date(r.deletedAt).getTime() <= cutoff;
  });
  if (!toPurge.length) return 0;
  // Delete from cloud first (we want cloud as source of truth). If it fails,
  // local records remain — they'll be re-tried on next load.
  try {
    await deleteRecordsBatch(toPurge.map(r => r.id));
  } catch (e) {
    console.warn('purgeOldTrash: cloud delete failed:', e.message);
    return 0;
  }
  const purgedIds = new Set(toPurge.map(r => r.id));
  db.records = db.records.filter(r => !purgedIds.has(r.id));
  syncBaseSnapshotRecords();
  return toPurge.length;
}

// Days remaining before this record gets auto-purged
function trashDaysLeft(rec) {
  if (!rec.deletedAt) return TRASH_RETENTION_DAYS;
  const elapsedMs = Date.now() - new Date(rec.deletedAt).getTime();
  const elapsedDays = Math.floor(elapsedMs / (24 * 60 * 60 * 1000));
  return Math.max(0, TRASH_RETENTION_DAYS - elapsedDays);
}

function renderTrash() {
  const tbody = document.getElementById('trashBody');
  const search = (document.getElementById('trashSearch')?.value || '').toLowerCase();
  let trashed = db.records.filter(r => r.deleted);
  if (search) {
    trashed = trashed.filter(r =>
      [r.fullName, r.tabNumber, r.course, r.enterprise, r.position].join(' ').toLowerCase().includes(search)
    );
  }
  // Newest deletions first
  trashed.sort((a,b) => (b.deletedAt||'').localeCompare(a.deletedAt||''));
  if (!trashed.length) {
    tbody.innerHTML = '<tr><td colspan="9"><div class="empty-state"><div class="empty-icon"><i class="ti ti-trash"></i></div><strong>Корзина пуста</strong><p>Удалённые записи будут появляться здесь</p></div></td></tr>';
    return;
  }
  tbody.innerHTML = trashed.map(r => {
    const days = trashDaysLeft(r);
    const daysClass = days <= 3 ? 'badge-red' : days <= 7 ? 'badge-gold' : 'badge-green';
    return `<tr>
      <td class="mono" style="font-size:11px">${r.deletedAt ? formatDate(r.deletedAt.slice(0,10)) : '—'}</td>
      <td class="mono">${formatDate(r.date)}</td>
      <td>${escapeHTML(r.enterprise||'—')}</td>
      <td class="mono">${escapeHTML(r.tabNumber||'—')}</td>
      <td>${escapeHTML(r.fullName||'—')}</td>
      <td>${escapeHTML(r.course||'—')}</td>
      <td><span class="badge badge-blue">${r.completion||0}%</span></td>
      <td><span class="badge ${daysClass}">${days} дн.</span></td>
      <td style="white-space:nowrap">
        <button class="btn btn-secondary btn-sm" onclick="restoreFromTrash('${r.id}')" title="Восстановить"><i class="ti ti-arrow-back-up"></i></button>
        <button class="btn btn-danger btn-sm" onclick="purgeFromTrash('${r.id}')" title="Удалить навсегда"><i class="ti ti-x"></i></button>
      </td>
    </tr>`;
  }).join('');
}

async function restoreFromTrash(id) {
  const rec = db.records.find(r => r.id === id);
  if (!rec) return;
  try {
    // Cloud: clear deleted flag (set to false instead of deleting field — column always exists)
    await updateRecord(id, { deleted: false, deletedAt: null });
  } catch (e) {
    toast('Ошибка восстановления: ' + e.message, 'error');
    return;
  }
  delete rec.deleted;
  delete rec.deletedAt;
  logRecordChanges();
  syncBaseSnapshotRecords();
  refreshAll();
  toast('Запись восстановлена', 'success');
}

function purgeFromTrash(id) {
  showModal('Удалить навсегда?', 'Запись будет удалена окончательно, без возможности восстановления.', async () => {
    try {
      await deleteRecordRow(id);
    } catch (e) {
      toast('Ошибка удаления: ' + e.message, 'error');
      return;
    }
    db.records = db.records.filter(r => r.id !== id);
    logRecordChanges();
    syncBaseSnapshotRecords();
    refreshAll();
    closeModal();
    toast('Запись удалена навсегда', 'success');
  });
}

function restoreAllTrash() {
  const trashed = db.records.filter(r => r.deleted);
  if (!trashed.length) { toast('Корзина пуста', 'success'); return; }
  showModal('Восстановить все записи?', `Будет восстановлено ${trashed.length} записей.`, async () => {
    // Process in batches of 100 sequentially. Used to fire all updateRecord calls in parallel
    // via Promise.all — at 500+ trashed records Supabase started returning rate-limit errors,
    // and a partial failure left local + cloud out of sync with no rollback. Now we apply
    // each successful batch locally before moving to the next; if one fails mid-way, the
    // user gets a partial count and can re-run the operation on what's still in trash.
    const BATCH = 100;
    const restoredIds = [];
    let firstError = null;
    for (let i = 0; i < trashed.length; i += BATCH) {
      const chunk = trashed.slice(i, i + BATCH);
      try {
        await Promise.all(chunk.map(r => updateRecord(r.id, { deleted: false, deletedAt: null })));
        chunk.forEach(r => restoredIds.push(r.id));
      } catch (e) {
        firstError = e;
        break;
      }
    }
    // Apply local state for whichever records did succeed
    if (restoredIds.length) {
      const successSet = new Set(restoredIds);
      db.records.forEach(r => {
        if (successSet.has(r.id)) { delete r.deleted; delete r.deletedAt; }
      });
      logRecordChanges();
      syncBaseSnapshotRecords();
    }
    refreshAll(); closeModal();
    if (firstError) {
      toast(`Восстановлено: ${restoredIds.length} из ${trashed.length}. Ошибка: ${firstError.message}`, 'error');
    } else {
      toast(`Восстановлено: ${trashed.length}`, 'success');
    }
  });
}

function emptyTrash() {
  const trashed = db.records.filter(r => r.deleted);
  if (!trashed.length) { toast('Корзина пуста', 'success'); return; }
  showModal('Очистить корзину?', `Будет удалено навсегда: ${trashed.length} записей. Это действие необратимо.`, async () => {
    try {
      await deleteRecordsBatch(trashed.map(r => r.id));
    } catch (e) {
      toast('Ошибка очистки: ' + e.message, 'error');
      return;
    }
    db.records = db.records.filter(r => !r.deleted);
    logRecordChanges();
    syncBaseSnapshotRecords();
    refreshAll(); closeModal();
    toast(`Удалено навсегда: ${trashed.length}`, 'success');
  });
}

