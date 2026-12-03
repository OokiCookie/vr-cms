// ============================================================
// AUTH
// ============================================================
// SHA-256 hex digest of (salt + text). Used both at login and to compare with stored hash.
async function sha256Hex(text) {
  const buf = new TextEncoder().encode(AUTH_SALT + text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Fetch the current password hash from cloud. Returns null on network/permission failure
// so callers can decide whether to fall back to the stored flag.
async function fetchCloudPasswordHash() {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/app_config?select=password_hash&id=eq.${DB_ROW_ID}`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return rows[0]?.password_hash || null;
  } catch (e) {
    return null;
  }
}

function hideAuthOverlay() {
  const ov = document.getElementById('authOverlay');
  if (ov) ov.style.display = 'none';
}

function showAuthOverlay() {
  const ov = document.getElementById('authOverlay');
  if (ov) {
    ov.style.display = 'flex';
    setTimeout(() => document.getElementById('authPwInput')?.focus(), 50);
  }
}

// Handler for the "Войти" button / Enter in the password field.
async function authSubmit() {
  const input = document.getElementById('authPwInput');
  const errEl = document.getElementById('authError');
  const pw = (input.value || '').trim();
  if (!pw) { errEl.textContent = 'Введите пароль'; return; }
  errEl.textContent = 'Проверка…';
  const cloudHash = await fetchCloudPasswordHash();
  if (!cloudHash) {
    errEl.textContent = 'Не удалось проверить пароль (нет связи с базой)';
    return;
  }
  const inputHash = await sha256Hex(pw);
  if (inputHash !== cloudHash) {
    errEl.textContent = 'Неверный пароль';
    input.value = '';
    input.focus();
    return;
  }
  // Success — persist and start the app.
  localStorage.setItem('vr_auth_hash', inputHash);
  errEl.textContent = '';
  hideAuthOverlay();
  startApp();
}

// Decide on load: skip login if our stored hash matches the cloud one. If cloud is unreachable,
// trust the stored flag (offline-friendly). If stored hash doesn't match cloud — password was
// changed, force re-login.
async function authGate() {
  const stored = localStorage.getItem('vr_auth_hash');
  if (!stored) { showAuthOverlay(); return false; }
  const cloudHash = await fetchCloudPasswordHash();
  if (cloudHash === null) {
    // Offline / API down — trust the stored hash so users aren't locked out on flaky networks.
    return true;
  }
  if (stored !== cloudHash) {
    // Password rotated since last login. Clear stale flag and re-prompt.
    localStorage.removeItem('vr_auth_hash');
    showAuthOverlay();
    return false;
  }
  return true;
}

