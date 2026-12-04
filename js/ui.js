// ============================================================
// HELPERS
// ============================================================
function formatDate(d) {
  if (!d) return '—';
  const [y,m,day] = d.split('-');
  return `${day}.${m}.${y}`;
}

function renderProgress(pct) {
  if (!pct) return '<span style="color:var(--text3)">—</span>';
  const color = pct >= 80 ? 'var(--green)' : pct >= 60 ? 'var(--gold)' : 'var(--red)';
  return `<div class="progress-wrap"><div class="progress-bar"><div class="progress-fill" style="width:${pct}%;background:${color}"></div></div><span class="progress-val">${pct}%</span></div>`;
}

function downloadText(text, filename, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function toast(msg, type = 'success') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show ' + type;
  setTimeout(() => t.classList.remove('show'), 3000);
}

// Last sub-tab the user was on inside Admin — restored when re-opening the gear in the same session.
let adminLastSubTab = 'refs';

// Admin gear tab is virtual — clicking it routes to one of refs/export/history.
// These three IDs share the admin sub-nav (each carries its own copy in HTML) so only
// one .tab-pane.active exists at any time, instead of stacking admin atop a sub-pane.
const ADMIN_SUB_TABS = ['refs', 'export', 'history'];

function switchTab(name, el) {
  // Gear click is virtual — translate it into the most recent admin sub-tab.
  if (name === 'admin') {
    // Admin panes are per-tool and write to the cloud, which summary mode blocks. Entering
    // from summary, load the tool we came from first (same path as adminSwitchTool).
    if (summaryMode) { adminSwitchTool(currentTool, adminLastSubTab); return; }
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
    if (el) el.classList.add('active'); // keep the gear highlighted in the top nav
    setAdminSubTab(adminLastSubTab);
    return;
  }
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  if (el) el.classList.add('active');
  // Admin entry shows only in summary or while an admin pane is active; leaving admin hides it.
  const gearTab = document.getElementById('adminGearTab');
  if (gearTab && !summaryMode) gearTab.style.display = isAdminPaneActive() ? '' : 'none';
  if (name === 'journal') filterRecords();
  if (name === 'trainers') renderTrainersList();
  if (name === 'calendar') showCalendar();
  if (name === 'qrcourses') { renderQRCoursesList(); renderQRCourseDetail(); }
  if (name === 'trash') renderTrash();
}

// Activate one of the admin sub-panes. Each pane contains its own .admin-sub-nav copy,
// so we must set/clear .active on every sub-tab button across the document (not just one
// nav element) so they all stay in sync visually.
function setAdminSubTab(name) {
  if (!ADMIN_SUB_TABS.includes(name)) name = 'refs';
  adminLastSubTab = name;
  // Only one pane active overall
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  // Keep the gear icon highlighted in the top nav (it's the entry point for admin)
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  const gear = document.getElementById('adminGearTab');
  if (gear) { gear.classList.add('active'); gear.style.display = ''; } // keep the admin entry visible while inside admin
  // Activate target pane
  const pane = document.getElementById('tab-' + name);
  if (pane) pane.classList.add('active');
  // Sync sub-nav buttons across all admin panes
  document.querySelectorAll('.admin-sub-tab').forEach(t => {
    t.classList.toggle('active', t.getAttribute('data-admin') === name);
  });
  // Reflect which tool's data is currently shown in the VR/Soldamatic/Прочие switcher
  updateAdminToolButtons(currentTool);
  // Render hook for the selected sub-tab
  if (name === 'refs') renderRefs();
  if (name === 'export') {
    renderBackupsList();
    const importTargetEl = document.getElementById('importTargetTool');
    if (importTargetEl) importTargetEl.textContent = TOOL_TYPES[currentTool].short;
  }
  if (name === 'history') loadHistory();
}

// True when one of the admin panes (Справочники / Экспорт / История) is the active tab.
function isAdminPaneActive() {
  const p = document.querySelector('.tab-pane.active');
  return !!p && ['tab-refs', 'tab-export', 'tab-history'].includes(p.id);
}

// Highlight the active tool in the VR/Soldamatic/Прочие switcher (present in Справочники & История).
function updateAdminToolButtons(tool) {
  document.querySelectorAll('.admin-tool-btn').forEach(b =>
    b.classList.toggle('active', b.getAttribute('data-atool') === tool));
}

// Switcher inside Справочники/История: load a real tool (this exits read-only summary mode and
// reuses all the existing, tested per-tool read/write paths), then stay on the same admin sub-tab.
async function adminSwitchTool(tool, sub) {
  await switchTool(tool);
  setAdminSubTab(sub);
}

// ---- Экспорт / Импорт / Бэкап chooser ----
const ADMIN_ACTIONS = {
  export: { title: 'Экспорт', items: [
    ['По месяцам', () => openReportFilterModal('monthly')],
    ['Факт обучения', () => openReportFilterModal('fact')],
  ]},
  import: { title: 'Импорт', items: [
    ['JSON', () => document.getElementById('importJsonInput').click()],
    ['Excel', () => document.getElementById('importXlsxInput').click()],
  ]},
  backup: { title: 'Бэкап', items: [
    ['Резервная копия (JSON)', () => exportJSON()],
    ['Очищение базы', () => openClearDBModal()],
  ]},
};
function openAdminActionModal(kind) {
  const cfg = ADMIN_ACTIONS[kind];
  if (!cfg) return;
  document.getElementById('adminActionTitle').textContent = cfg.title;
  const box = document.getElementById('adminActionButtons');
  box.innerHTML = '';
  cfg.items.forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.className = 'btn btn-primary';
    b.textContent = label;
    b.onclick = () => { closeAdminActionModal(); fn(); };
    box.appendChild(b);
  });
  document.getElementById('adminActionOverlay').classList.add('open');
}
function closeAdminActionModal() { document.getElementById('adminActionOverlay').classList.remove('open'); }
document.getElementById('adminActionOverlay').addEventListener('click', function(e) {
  if (e.target === this) closeAdminActionModal();
});

function showModal(title, text, onConfirm) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalText').textContent = text;
  document.getElementById('modalConfirmBtn').onclick = onConfirm;
  document.getElementById('modalOverlay').classList.add('open');
}
function closeModal() { document.getElementById('modalOverlay').classList.remove('open'); }

// Close modal on overlay click
document.getElementById('modalOverlay').addEventListener('click', function(e) {
  if (e.target === this) closeModal();
});
document.getElementById('editModalOverlay').addEventListener('click', function(e) {
  if (e.target === this) closeEditModal();
});

