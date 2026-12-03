// ============================================================
// PDF EXPORT — native browser print dialog
//
// We use window.print() instead of html2pdf/html2canvas because the latter has
// long-standing bugs rendering Chart.js canvases and inline SVG. The browser's
// native print engine renders both perfectly and gives the user a real preview
// with pagination. Tradeoff: user must pick "Save as PDF" in the print dialog
// instead of getting a direct download.
// ============================================================
let currentPDFTarget = null; // 'dashboard' or 'trainer'

// Build the modal: scan target container for elements with data-pdf-section,
// create a checkbox for each. Sections with data-pdf-default="off" are unchecked.
function openPDFModal(target) {
  if (target === 'trainer' && !selectedTrainer) { toast('Сначала выберите тренера', 'error'); return; }
  currentPDFTarget = target;

  const root = target === 'dashboard'
    ? document.getElementById('tab-dashboard')
    : document.getElementById('trainerDetail');
  const sections = root.querySelectorAll('[data-pdf-section]');

  const box = document.getElementById('pdfSectionsBox');
  if (!sections.length) {
    box.innerHTML = '<div style="color:var(--text3);font-size:13px;padding:8px">Нет настраиваемых секций</div>';
  } else {
    box.innerHTML = [...sections].map(el => {
      const id    = el.getAttribute('data-pdf-section');
      const label = el.getAttribute('data-pdf-label') || id;
      const def   = el.getAttribute('data-pdf-default');
      const checked = def === 'off' ? '' : 'checked';
      return `<label style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--card2);border:1px solid var(--border);border-radius:var(--radius2);cursor:pointer;font-size:13px">
        <input type="checkbox" data-pdf-section-key="${id}" ${checked}> ${label}
      </label>`;
    }).join('');
  }
  document.getElementById('pdfModalOverlay').classList.add('open');
}

function closePDFModal() {
  document.getElementById('pdfModalOverlay').classList.remove('open');
}

// Read settings, hide unchecked sections, set @page orientation, call window.print(),
// then restore everything once print dialog closes.
function confirmPDFExport() {
  const orient = 'landscape'; // hardcoded — no orientation choice in UI
  const checks = document.querySelectorAll('#pdfSectionsBox input[type="checkbox"]');
  const enabled = new Set();
  checks.forEach(c => { if (c.checked) enabled.add(c.getAttribute('data-pdf-section-key')); });

  closePDFModal();

  const root = currentPDFTarget === 'dashboard'
    ? document.getElementById('tab-dashboard')
    : document.getElementById('trainerDetail');

  // Hide deselected sections via class (so they're invisible to print engine too)
  const skipped = [];
  root.querySelectorAll('[data-pdf-section]').forEach(el => {
    const id = el.getAttribute('data-pdf-section');
    if (!enabled.has(id)) {
      el.classList.add('pdf-skip');
      skipped.push(el);
    }
  });

  // Inject @page rule for orientation. The print dialog respects this as the
  // default but the user can still change it manually if they want.
  let pageStyle = document.getElementById('pdfPageStyle');
  if (!pageStyle) {
    pageStyle = document.createElement('style');
    pageStyle.id = 'pdfPageStyle';
    document.head.appendChild(pageStyle);
  }
  pageStyle.textContent = `@page { size: A4 ${orient}; margin: 10mm; }`;

  // Restore once the print dialog closes (afterprint fires whether user saved or cancelled)
  const cleanup = () => {
    skipped.forEach(el => el.classList.remove('pdf-skip'));
    if (pageStyle) pageStyle.textContent = '';
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  // Small delay so layout reflows after pdf-skip is applied, then open print dialog
  setTimeout(() => window.print(), 50);
}

// Close PDF modal on backdrop click
document.addEventListener('DOMContentLoaded', () => {
  const ov = document.getElementById('pdfModalOverlay');
  if (ov) ov.addEventListener('click', e => { if (e.target === ov) closePDFModal(); });
});

