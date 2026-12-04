// ============================================================
// TOOL SWITCHER (v57): change active tool, persist choice, reload db.
// ============================================================
function updateToolSwitcherUI() {
  // Header label reflects current tool, or "Общая сводка" in summary mode
  const lbl = document.getElementById('toolSwitcherLabel');
  if (lbl) lbl.textContent = summaryMode ? 'Общая сводка' : TOOL_TYPES[currentTool].short;
  // Highlight active menu item + show/hide its check icon.
  // In summary mode the "summary" pseudo-item is active; in per-tool mode the real tool is.
  document.querySelectorAll('#toolMenu .tool-menu-item[data-tool]').forEach(item => {
    const t = item.dataset.tool;
    const isActive = summaryMode ? (t === 'summary') : (t === currentTool && !summaryMode);
    item.classList.toggle('active', isActive);
    const check = item.querySelector('.ti-check');
    if (check) check.style.visibility = isActive ? 'visible' : 'hidden';
  });
}

function toggleToolMenu(e) {
  if (e) e.stopPropagation();
  const sw = document.getElementById('toolSwitcher');
  const btn = document.getElementById('toolSwitcherBtn');
  const open = sw.classList.toggle('open');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeToolMenu() {
  const sw = document.getElementById('toolSwitcher');
  const btn = document.getElementById('toolSwitcherBtn');
  if (sw) sw.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

// Close dropdown on click outside or Esc
document.addEventListener('click', e => {
  const sw = document.getElementById('toolSwitcher');
  if (!sw || !sw.classList.contains('open')) return;
  if (!sw.contains(e.target)) closeToolMenu();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  // Only close the tool menu if it's actually open — otherwise Esc fires here on every
  // keypress and interferes with other Esc-driven UI (e.g. closing modals, fullscreen QR).
  const sw = document.getElementById('toolSwitcher');
  if (sw && sw.classList.contains('open')) closeToolMenu();
});

async function switchTool(tool) {
  closeToolMenu();
  if (!TOOL_TYPES[tool]) return;
  // If we're in summary mode, switching to a real tool always exits summary mode,
  // even if that tool happens to equal currentTool — currentTool was kept as the
  // "previous" tool during summary mode, so a no-op return here would leave UI stuck.
  if (!summaryMode && tool === currentTool) return;
  // Pause background polling for the duration of the switch. Without this, a poll that fires
  // after currentTool is reassigned (line below) but before loadDB finishes would fetch with
  // the new tool, compare against baseSnapshot that's still for the old tool, see a "diff",
  // and overwrite db with a partial mid-switch state. Restart the timer once loadDB returns.
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  // Flush unsaved local changes for the current tool before switching
  if (!summaryMode && isDirty) {
    try { await saveDB({ silent: true }); } catch (e) { console.warn('Pre-switch save failed:', e); }
  }
  // Stash the tool we're leaving (now clean) so returning to it is instant — no network reload.
  if (!summaryMode && db && Array.isArray(db.records)) {
    toolCache[currentTool] = {
      db: cloneDB(db),
      baseSnapshot: baseSnapshot ? cloneDB(baseSnapshot) : null,
      fingerprint: lastFingerprint
    };
  }
  const wasInSummary = summaryMode;
  summaryMode = false;
  localStorage.removeItem('vr_summary_mode');
  summaryRecords = [];
  applySummaryModeUI(); // unhide tabs, restore admin gear etc.
  // If we're returning to the SAME tool we were on before summary mode, we don't need
  // to reload from the network — db.records was preserved untouched.
  // baseSnapshot is null if the page was opened straight into summary (tool not loaded yet).
  if (wasInSummary && tool === currentTool && baseSnapshot) {
    updateToolSwitcherUI();
    refreshAll();
    setFileStatus('green', 'Сохранено'); // clear the "Общая сводка" label left by summary mode
    pollTimer = setInterval(backgroundPoll, POLL_INTERVAL);
    return;
  }
  currentTool = tool;
  localStorage.setItem('vr_current_tool', tool);
  updateToolSwitcherUI();
  document.getElementById('f_completion').value = defaultCompletion(); // tool-specific %: 100 for "Прочие", empty otherwise
  // Reset selected trainer — it belongs to the previous tool
  if (typeof selectedTrainer !== 'undefined') selectedTrainer = null;
  const cached = toolCache[tool];
  if (cached) {
    // Instant restore from this session's cache — no "Загрузка из облака".
    db = cloneDB(cached.db);
    baseSnapshot = cached.baseSnapshot ? cloneDB(cached.baseSnapshot) : null;
    lastFingerprint = cached.fingerprint;
    refreshAll();
    setFileStatus('green', 'Сохранено'); // restore the per-tool status; cache restore skips loadDB which would set it
    pollTimer = setInterval(backgroundPoll, POLL_INTERVAL);
    // One immediate, quiet freshness check: if a colleague changed this tool while we were
    // away, the fingerprint differs and backgroundPoll pulls the update in the background.
    backgroundPoll();
  } else {
    // First visit to this tool this session — load it once; it joins the cache when we leave.
    try {
      await loadDB();
    } finally {
      // Always restart polling, even if loadDB threw — otherwise the user gets stuck with no
      // background sync until they refresh the page.
      pollTimer = setInterval(backgroundPoll, POLL_INTERVAL);
    }
  }
}

// ============================================================
// SUMMARY MODE: enter/exit + cross-tool data loading + UI hiding.
// ============================================================

// Enter summary (cross-tool) view. Preserves currentTool and db.records untouched
// so a switch back is instant. Fetches a fresh cross-tool snapshot into summaryRecords.
async function enterSummaryMode() {
  closeToolMenu();
  if (summaryMode) return;
  // Pause polling — backgroundPoll uses currentTool which we're not changing, but the
  // poll's job is to keep db.records fresh. In summary mode we look at summaryRecords
  // instead, so polling against the previous tool's data is just wasted work.
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  // Flush any unsaved per-tool changes BEFORE entering summary — once in summary,
  // mutations are blocked and isDirty would be stuck.
  if (isDirty) {
    try { await saveDB({ silent: true }); } catch (e) { console.warn('Pre-summary save failed:', e); }
  }
  summaryMode = true;
  localStorage.setItem('vr_summary_mode', '1');
  if (typeof selectedTrainer !== 'undefined') selectedTrainer = null;
  updateToolSwitcherUI();
  applySummaryModeUI();
  // If user is on a now-hidden tab, fall back to dashboard.
  ensureSummaryAllowedTabActive();
  if (summaryCache) {
    // Instant restore from this session's summary cache — no "Загрузка сводки".
    summaryRecords = summaryCache.records;
    setFileStatus('green', `Общая сводка · ${summaryRecords.length} записей`);
    refreshAll();
    checkSummaryFreshness(); // quiet: reloads only if cross-tool data changed while away
  } else {
    await loadSummaryDB();
  }
}

// Quiet background check: if the cross-tool fingerprint moved since the summary was cached,
// reload it. Otherwise the cached snapshot stays.
async function checkSummaryFreshness() {
  try {
    const fp = await fetchFingerprint('all');
    if (!summaryMode) return;
    if (summaryCache && fp === summaryCache.fingerprint) return; // unchanged — keep cache
    await loadSummaryDB(); // changed → refresh quietly (updates cache + UI)
  } catch (e) { console.warn('summary freshness check failed:', e.message); }
}

// Fetch cross-tool records into summaryRecords. Does NOT touch db / db.records.
async function loadSummaryDB() {
  setFileStatus('yellow', 'Загрузка сводки…');
  try {
    summaryRecords = await fetchAllRecordsAcrossTools();
    // db still holds the last per-tool snapshot. Refresh the global hidden list from the
    // VR row so the summary dashboard filters by current cross-tool state, not stale data.
    try {
      const vrGet = await fetch(`${SUPABASE_URL}/rest/v1/db_state?id=eq.1&select=data`, { headers: SB_HEADERS });
      if (vrGet.ok) {
        const vrRows = await vrGet.json();
        db.hiddenInstructorsSummary = vrRows[0]?.data?.hiddenInstructorsSummary || {};
      }
    } catch (e) { console.warn('Load hiddenInstructorsSummary failed:', e); }
    try { summaryCache = { records: summaryRecords, fingerprint: await fetchFingerprint('all') }; }
    catch (e) { summaryCache = null; }
    setFileStatus('green', `Общая сводка · ${summaryRecords.length} записей`);
    refreshAll();
  } catch (e) {
    console.error('loadSummaryDB error:', e);
    setFileStatus('red', 'Ошибка загрузки сводки: ' + e.message);
    toast('Не удалось загрузить сводку: ' + e.message, 'error');
  }
}

// Show/hide nav tabs and header buttons for summary mode.
// Visible in summary: Dashboard, Trainers, PDF export. Hidden: input/journal/qr/trash/admin gear,
// Save button. Save is hidden (not just disabled) to make it visually clear no writes happen here.
function applySummaryModeUI() {
  const hideTabs = ['input', 'journal', 'qrcourses', 'trash'];
  document.querySelectorAll('.nav-tab').forEach(t => {
    const onclick = t.getAttribute('onclick') || '';
    const match = onclick.match(/switchTab\('(\w+)'/);
    const tabName = match ? match[1] : null;
    if (tabName && hideTabs.includes(tabName)) {
      t.style.display = summaryMode ? 'none' : '';
    }
  });
  // Admin entry (refs/export/history) now lives inside «Общая сводка»: shown in summary,
  // or while an admin pane is open (e.g. after the Справочники switcher loaded a tool).
  const gear = document.getElementById('adminGearTab');
  if (gear) gear.style.display = (summaryMode || isAdminPaneActive()) ? '' : 'none';
  // Save button — hidden in summary (no writes possible)
  const saveBtn = document.getElementById('saveBtn');
  if (saveBtn) saveBtn.style.display = summaryMode ? 'none' : '';
  // Reload button text/title — make it clear it reloads the summary, not a single tool
  const reloadBtn = document.querySelector('button[onclick="reloadDB()"]');
  if (reloadBtn) reloadBtn.title = summaryMode ? 'Перезагрузить сводку' : 'Перезагрузить из облака';
}

// If summary mode hides the currently-active tab, switch to dashboard.
function ensureSummaryAllowedTabActive() {
  if (!summaryMode) return;
  const allowed = new Set(['dashboard', 'trainers', 'calendar', 'refs', 'export', 'history']);
  const activePane = document.querySelector('.tab-pane.active');
  const activeId = activePane ? activePane.id.replace('tab-', '') : '';
  if (!allowed.has(activeId)) {
    // Find dashboard tab element and activate it
    const dashTab = document.querySelector('.nav-tab[onclick*="dashboard"]');
    switchTab('dashboard', dashTab);
  }
}

// Extracted from DOMContentLoaded so it can run either immediately (already authed) or
// after successful login.
async function startApp() {
  // Restore last-used tool from localStorage (default 'vr')
  const savedTool = localStorage.getItem('vr_current_tool');
  if (savedTool && TOOL_TYPES[savedTool]) currentTool = savedTool;
  updateToolSwitcherUI();
  // Env badge — visible only in test mode so test stand can't be confused with prod
  if (CURRENT_ENV === 'test') {
    const badge = document.getElementById('envBadge');
    if (badge) {
      badge.textContent = 'ТЕСТ';
      badge.style.cssText = 'background:#f5a623;color:#fff;font-size:10px;font-weight:700;padding:2px 8px;border-radius:3px;margin-left:8px;letter-spacing:0.5px;vertical-align:middle';
    }
  }
  updateAutocompleteLists();
  // Set default date to today
  document.getElementById('f_date').value = new Date().toISOString().slice(0,10);
  document.getElementById('f_completion').value = defaultCompletion();
  // Wire up the journal enterprise chip-multi filter
  setupChipMulti('filterEnterprise', filterRecords);
  refreshAll();

  // Warn before leaving with unsaved changes — and try to flush pending autosave
  window.addEventListener('beforeunload', e => {
    if (autosaveTimer) {
      clearTimeout(autosaveTimer);
      autosaveTimer = null;
      // Best-effort sync save attempt — modern browsers ignore async work in beforeunload,
      // but the warning will give user a chance to wait before closing.
      saveDB({ silent: true });
    }
    if (isDirty) { e.preventDefault(); e.returnValue = ''; }
  });

  // Auto-load database from Supabase
  if (SUPABASE_URL.startsWith('https://YOUR-')) {
    setFileStatus('red', 'Supabase не настроен');
    toast('Откройте HTML в редакторе и впишите ваши SUPABASE_URL и SUPABASE_KEY', 'error');
    return;
  }
  if (localStorage.getItem('vr_summary_mode') === '1') {
    // Page was reloaded in summary: open it directly. The tool's data loads on first switch.
    await enterSummaryMode();
  } else {
    await loadDB();
    // Background poll: pull cloud changes from coworkers every POLL_INTERVAL ms
    pollTimer = setInterval(backgroundPoll, POLL_INTERVAL);
  }
  loadTrainerLabels();

  // One-time housekeeping: purge audit log entries older than retention period
  purgeOldAudit();

  // Lazy-cron weekly backup: create one if last is older than 7 days (or none exist)
  maybeAutoBackup();
}

