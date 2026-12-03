// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
  const ok = await authGate();
  if (ok) {
    hideAuthOverlay();
    startApp();
  }
  // If not OK — overlay is visible, user types password, authSubmit() will call startApp().
});
