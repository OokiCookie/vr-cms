// REFRESH / RENDER
// ============================================================
function refreshAll() {
  populateYearSelectors(); // keep year dropdowns in sync with current data set
  updateKPIs();
  updateCharts();
  if (!summaryMode) {
    // These render per-tool-only tabs (input/journal). In summary mode those tabs
    // are hidden, so rendering them is wasted work and could read from db.records
    // for a tool that doesn't match what's shown.
    renderRecentInput();
    filterRecords();
    updateFilterOptions();
    updateAutocompleteLists();
  }
  const activeView = activeRecordsForView();
  const trashed = summaryMode ? [] : db.records.filter(r => r.deleted);
  document.getElementById('journalCount').textContent = activeView.length;
  document.getElementById('trashCount').textContent = trashed.length;
  document.getElementById('trainersCount').textContent = getAllTrainers().length;
  const noData = activeView.length === 0;
  document.getElementById('noDataMsg').style.display = noData ? 'flex' : 'none';
  // Refresh trash/trainers views if they are currently visible
  if (!summaryMode && document.getElementById('tab-trash').classList.contains('active')) renderTrash();
  if (document.getElementById('tab-trainers').classList.contains('active')) {
    renderTrainersList();
    if (selectedTrainer) refreshTrainerData();
  }
  if (document.getElementById('tab-calendar').classList.contains('active')) renderCalendar();
}

function updateKPIs() {
  // Apply dashboard year filter to all KPIs and breakdown
  const recs = filterByDashboardYear(activeRecordsForView());
  document.getElementById('kpiTotal').textContent = recs.length.toLocaleString('ru');
  // Average completion % across the filtered records (per-tool KPI card).
  const completionVals = recs.map(r => Number(r.completion)).filter(v => !isNaN(v));
  const avg = completionVals.length
    ? Math.round(completionVals.reduce((s, v) => s + v, 0) / completionVals.length)
    : 0;
  // The third KPI card is dual-purpose: per-tool shows avg completion %,
  // summary shows avg records per active month (a cross-tool baseline that makes sense
  // unlike avg %, which mixes incompatible scales).
  const avgEl = document.getElementById('kpiAvg');
  const titleEl = document.getElementById('kpiAvgTitle');
  const unitEl = document.getElementById('kpiAvgUnit');
  const subEl = document.getElementById('kpiAvgSub');
  const iconEl = document.getElementById('kpiAvgIcon');
  if (summaryMode) {
    // Count records per month (only months with at least one record), then average.
    // We divide by activeMonths, not 12 — otherwise a year that's only 3 months in
    // would be artificially low.
    const perMonth = {};
    recs.forEach(r => { const m = monthFromDate(r); if (m) perMonth[m] = (perMonth[m]||0)+1; });
    const monthsWithData = Object.keys(perMonth).length;
    const avgPerMonth = monthsWithData
      ? Math.round(recs.length / monthsWithData)
      : 0;
    if (avgEl) avgEl.textContent = avgPerMonth;
    if (titleEl) titleEl.textContent = 'Средний в месяц';
    if (unitEl) unitEl.textContent = '';
    if (subEl) subEl.textContent = monthsWithData
      ? `по ${monthsWithData} ${monthsWithData === 1 ? 'месяцу' : 'месяцам'} с данными`
      : 'нет данных';
    if (iconEl) iconEl.className = 'ti ti-calendar-stats';
  } else {
    if (avgEl) avgEl.textContent = avg;
    if (titleEl) titleEl.textContent = 'Средний % курса';
    if (unitEl) unitEl.textContent = '%';
    if (subEl) subEl.textContent = 'по всем курсам за период';
    if (iconEl) iconEl.className = 'ti ti-target';
  }
  // Card is always visible now — content swaps per mode, layout stays stable.
  const totalSub = document.getElementById('kpiTotalSub');
  if (totalSub) totalSub.textContent = summaryMode ? 'по всем инструментам' : 'записей в базе';
  const now = new Date();
  const curMonth = MONTHS[now.getMonth()];
  const curYear  = String(now.getFullYear());
  // "Текущий месяц" must match BOTH month and year — otherwise records from the same month
  // in a different year would be counted in (e.g. May 2025 records in May 2026 KPI).
  const thisMonth = activeRecordsForView().filter(r => monthFromDate(r) === curMonth && recordYear(r) === curYear).length;
  document.getElementById('kpiMonth').textContent = thisMonth;
  document.getElementById('kpiMonthLabel').textContent = curMonth + ' ' + curYear;
  renderInstructorBreakdown(recs);
  renderToolBreakdown(); // no-op in per-tool mode (block stays hidden)
}

function renderInstructorBreakdown(recs) {
  const counts = {};
  recs.forEach(r => {
    const key = (r.instructor || '').trim() || '— не указан —';
    counts[key] = (counts[key] || 0) + 1;
  });
  // Hidden trainers are excluded from the dashboard view too (managed on the Trainers tab).
  // Per-tool dashboard uses db.hiddenInstructors; summary dashboard uses the global list.
  // "— не указан —" is synthetic and never hidden.
  const isHidden = summaryMode ? isInstructorHiddenSummary : isInstructorHidden;
  const sorted = Object.entries(counts)
    .filter(([name]) => name === '— не указан —' || !isHidden(name))
    .sort((a,b) => b[1]-a[1]);
  const total = recs.length || 1;
  const el = document.getElementById('instructorBreakdown');
  if (!sorted.length) { el.innerHTML = '<span style="color:var(--text3);font-size:12px">Нет данных</span>'; return; }
  el.innerHTML = sorted.map(([name, cnt], idx) => {
    const pct = Math.round(cnt / total * 100);
    const w = Math.round(cnt / sorted[0][1] * 100);
    // Initials for the avatar (first letters of name parts, max 2 chars).
    const initials = name === '— не указан —' ? '—'
      : name.replace(/[.,]/g, '').trim().split(/\s+/).map(p => p[0] || '').join('').slice(0, 2).toUpperCase();
    const palette = [
      'oklch(0.50 0.18 282)', 'oklch(0.62 0.12 200)', 'oklch(0.55 0.14 30)',
      'oklch(0.58 0.13 158)', 'oklch(0.62 0.13 80)',  'oklch(0.55 0.14 320)',
      'oklch(0.62 0.12 240)', 'oklch(0.58 0.13 100)',
    ];
    const color = palette[idx % palette.length];
    return `<div class="instr-card-row" data-color="${color}">
      <div class="instr-card-av" style="background:${color}">${escapeHTML(initials)}</div>
      <div class="instr-card-name" title="${escapeHTML(name)}">${escapeHTML(name)}</div>
      <div class="instr-card-num">${cnt}<span class="instr-card-pct"> · ${pct}%</span></div>
      <div class="instr-card-bar"><div class="instr-card-fill" style="width:${w}%;background:${color}"></div></div>
    </div>`;
  }).join('');
}

// Tool breakdown cards — visible only in summary mode. Shows per-tool totals and "this month".
// Year filter is applied to "всего" (consistent with kpiTotal). "В мае" is always current month/year.
function renderToolBreakdown() {
  const el = document.getElementById('toolBreakdown');
  if (!el) return;
  if (!summaryMode) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.style.display = '';
  const recs = filterByDashboardYear(activeRecordsForView());
  const now = new Date();
  const curMonth = MONTHS[now.getMonth()];
  const curYear  = String(now.getFullYear());
  const grandTotal = recs.length || 1;
  const realCards = TOOL_ORDER.map(t => {
    const toolRecs = recs.filter(r => r.toolType === t);
    const totalCount = toolRecs.length;
    const monthCount = activeRecordsForView().filter(r =>
      r.toolType === t && monthFromDate(r) === curMonth && recordYear(r) === curYear
    ).length;
    const pct = Math.round(totalCount / grandTotal * 100);
    const color = TOOL_COLORS[t] || '#888';
    const label = toolLabel(t);
    return `<div class="kpi-card" style="border-left:3px solid ${color}">
      <div class="kpi-label">
        <span class="kpi-ic" style="background:${color}1A;color:${color}"><i class="ti ti-tool"></i></span>
        ${escapeHTML(label)}
        <span style="margin-left:auto;font-size:11px;color:var(--text3);font-weight:500">${pct}%</span>
      </div>
      <div style="display:flex;align-items:baseline;gap:18px;margin-top:6px">
        <div>
          <div class="kpi-value" style="font-size:24px">${totalCount.toLocaleString('ru')}</div>
          <div class="kpi-sub">всего</div>
        </div>
        <div style="border-left:1px solid var(--border);padding-left:18px">
          <div class="kpi-value" style="font-size:18px;font-weight:500">${monthCount}</div>
          <div class="kpi-sub">в этом месяце</div>
        </div>
      </div>
    </div>`;
  }).join('');
  el.innerHTML = realCards;
}

// Pure HTML/CSS bar chart — full control over label wrapping and spacing
function renderHTMLBarChart(containerId, labels, data, color) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!labels || !labels.length) { el.innerHTML = '<div style="color:var(--text3);font-size:13px;padding:20px">Нет данных</div>'; return; }

  const maxVal = Math.max(...data, 1);

  el.innerHTML = labels.map((label, i) => {
    const pct = (data[i] / maxVal * 100).toFixed(2);
    const isLast = i === labels.length - 1;
    return `
      <div style="display:grid;grid-template-columns:24px 1fr 140px 48px;align-items:center;gap:14px;padding:9px 2px;${isLast ? '' : 'border-bottom:1px solid var(--border);'}">
        <span style="font-family:var(--mono);font-size:11px;color:var(--text3);text-align:center">${i + 1}</span>
        <span style="font-size:13px;color:var(--text);font-family:var(--sans);line-height:1.45;word-break:break-word">${escapeHTML(label)}</span>
        <span style="height:8px;background:var(--card2);border-radius:4px;overflow:hidden;position:relative">
          <span style="position:absolute;top:0;left:0;height:100%;width:${pct}%;background:${color};border-radius:4px;transition:width 0.5s ease;display:block"></span>
        </span>
        <span style="font-family:var(--mono);font-size:13px;font-weight:600;color:var(--text);text-align:right">${data[i]}</span>
      </div>`;
  }).join('');
}

function updateCharts() {
  // All dashboard charts respect the year filter. Pick year from selector.
  const recs = filterByDashboardYear(activeRecordsForView());
  // Update months chart title to indicate the period
  const titleEl = document.getElementById('chartMonthsTitle');
  if (titleEl) {
    const yearPart = selectedDashboardYear === 'all' ? '(все годы)' : `· ${selectedDashboardYear}`;
    titleEl.textContent = `Обучено по месяцам ${yearPart}`;
  }
  // Monthly chart — in summary mode stacked by tool_type, else by enterprise.
  // Drill-down (month → day) is enabled only when a single year is selected,
  // because in "all years" mode a month bar aggregates multiple years and a
  // day axis would be ambiguous.
  const drillEnabled = selectedDashboardYear !== 'all';
  const drillOpts = {
    titleId: 'chartMonthsTitle',
    drillMonth: drillEnabled ? (drillState['chartMonths'] ?? null) : null,
    onMonthClick: drillEnabled ? (monthIdx) => {
      drillState['chartMonths'] = monthIdx;
      updateCharts();
    } : undefined,
    redraw: () => { drillState['chartMonths'] = null; updateCharts(); },
  };
  if (!drillEnabled) drillState['chartMonths'] = null;
  if (summaryMode) {
    updateStackedBarChartByTool('chartMonths', recs, drillOpts);
  } else {
    updateStackedBarChart('chartMonths', recs, undefined, drillOpts);
  }

  // Right-side donut: tool share in summary mode, enterprises in per-tool mode
  const donutTitleEl = document.getElementById('chartEnterprisesTitle');
  if (donutTitleEl) donutTitleEl.textContent = summaryMode ? 'По тренажёрам' : 'По предприятиям';
  if (summaryMode) {
    const counts = TOOL_ORDER.map(t => ({
      label: toolLabel(t),
      val: recs.filter(r => r.toolType === t).length,
      color: TOOL_COLORS[t] || '#888'
    })).filter(x => x.val > 0);
    updateDonut('chartEnterprises',
      counts.map(c => c.label),
      counts.map(c => c.val),
      undefined,
      counts.map(c => c.color)
    );
  } else {
    const entCounts = {};
    recs.forEach(r => { entCounts[r.enterprise] = (entCounts[r.enterprise]||0)+1; });
    const entSorted = Object.entries(entCounts).sort((a,b)=>b[1]-a[1]).slice(0,8);
    updateDonut('chartEnterprises', entSorted.map(e=>e[0]), entSorted.map(e=>e[1]));
  }

  // Top courses – wrap long labels into multiple lines for Chart.js
  const coCounts = {};
  recs.forEach(r => {
    const name = String(r.course||'').trim();
    if (name) coCounts[name] = (coCounts[name]||0)+1;
  });
  const coSorted = Object.entries(coCounts).sort((a,b)=>b[1]-a[1]).slice(0,10);
  renderHTMLBarChart('chartCourses',
    coSorted.map(e => e[0]),
    coSorted.map(e => e[1]),
    '#5b4ed1');


}

// --- Chart drill-down (month → day) -------------------------------------
// When a month bar is clicked, we re-filter the records to that month and
// re-render the SAME canvas with day-of-month labels. A "back" link in the
// chart title returns to the monthly view. Shared by dashboard + trainer.

// month index (0..11) of a record, or -1 if unparseable
function monthIndexFromDate(r) {
  if (!r || !r.date) return -1;
  const m = new Date(r.date).getMonth();
  return isNaN(m) ? -1 : m;
}

// Show/hide a "← back" link inside a chart title element.
// titleId is the title element; redraw() re-renders the monthly view.
function setDrillBackLink(titleId, monthIdx, redraw) {
  const titleEl = document.getElementById(titleId);
  if (!titleEl) return;
  let link = titleEl.querySelector('.drill-back');
  if (monthIdx === null) {
    if (link) link.remove();
    return;
  }
  if (!link) {
    link = document.createElement('button');
    link.className = 'drill-back pdf-hide';
    link.type = 'button';
    link.style.cssText = 'margin-left:8px;font-size:11px;padding:2px 8px;border:1px solid var(--border);border-radius:6px;background:transparent;cursor:pointer;color:inherit';
    link.innerHTML = '<i class="ti ti-arrow-left" style="vertical-align:-1px"></i> к месяцам';
    link.addEventListener('click', () => { redraw(); });
    titleEl.appendChild(link);
  }
}

// Stacked bar chart: each month split by enterprise. Top-8 enterprises shown
// individually (matching donut colors), the rest aggregated as "Прочие".
// `chartsObj` lets us reuse for both dashboard (charts) and trainer page (trainerCharts).
// `opts.drillMonth` (0..11) renders per-day for that month; null = monthly.
// `opts.onMonthClick(monthIdx)` enables click-to-drill when provided.
// `opts.titleId` is the chart title element used for the back link.
function updateStackedBarChart(id, recs, chartsObj, opts) {
  const dict = chartsObj || charts;
  if (dict[id]) dict[id].destroy();
  const ctx = document.getElementById(id)?.getContext('2d');
  if (!ctx) return;

  opts = opts || {};
  const drillMonth = (opts.drillMonth === 0 || opts.drillMonth) ? opts.drillMonth : null;

  // Same colors as donut so the two charts are visually consistent
  const colors = ['#5b4ed1','#2dadb5','#d9a432','#15a571','#e85a6d','#9968e3','#f08648','#84cc16'];
  const otherColor = '#9ca0b3';

  // Axis: months (default) or days-of-month (when drilled into one month).
  let axisLabels, recBucketIndex, recordsInScope;
  if (drillMonth === null) {
    axisLabels = MONTHS;
    recordsInScope = recs;
    recBucketIndex = (r) => MONTHS.indexOf(monthFromDate(r)); // -1 if no date
  } else {
    const daysInMonth = new Date(2000, drillMonth + 1, 0).getDate(); // year-agnostic upper bound
    axisLabels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
    recordsInScope = recs.filter(r => monthIndexFromDate(r) === drillMonth);
    recBucketIndex = (r) => { const d = dayFromDate(r); return d ? d - 1 : -1; };
  }

  // Find top-8 enterprises by total record count (within scope)
  const totals = {};
  recordsInScope.forEach(r => { if (r.enterprise) totals[r.enterprise] = (totals[r.enterprise]||0) + 1; });
  const topEnterprises = Object.entries(totals).sort((a,b) => b[1]-a[1]).slice(0,8).map(e => e[0]);
  const topSet = new Set(topEnterprises);

  // Build label × enterprise matrix
  const matrix = axisLabels.map(() => {
    const o = {}; topEnterprises.forEach(e => o[e] = 0); o['__other'] = 0; return o;
  });
  recordsInScope.forEach(r => {
    const idx = recBucketIndex(r);
    if (idx < 0 || !r.enterprise) return;
    const bucket = topSet.has(r.enterprise) ? r.enterprise : '__other';
    if (matrix[idx]) matrix[idx][bucket]++;
  });

  // Build datasets — one per enterprise. Skip "Прочие" if always zero.
  const otherTotal = matrix.reduce((sum, col) => sum + col['__other'], 0);
  const datasets = topEnterprises.map((ent, i) => ({
    label: ent,
    data: matrix.map(col => col[ent]),
    backgroundColor: colors[i % colors.length],
    borderWidth: 0,
  }));
  if (otherTotal > 0) {
    datasets.push({
      label: 'Прочие',
      data: matrix.map(col => col['__other']),
      backgroundColor: otherColor,
      borderWidth: 0,
    });
  }

  // Inline plugin: draw the total of each stacked bar above the bar.
  // In day view with many bars, only label non-zero bars (skip clutter on empty days).
  const totalsPlugin = {
    id: 'stackedBarTotals',
    afterDatasetsDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.x || !scales.y) return;
      const totals = chart.data.labels.map((_, idx) =>
        chart.data.datasets.reduce((sum, ds) => sum + (ds.data[idx] || 0), 0)
      );
      ctx.save();
      ctx.fillStyle = '#5a5040';
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      totals.forEach((total, i) => {
        if (total === 0) return;
        const x = scales.x.getPixelForValue(i);
        const y = scales.y.getPixelForValue(total);
        ctx.fillText(String(total), x, y - 4);
      });
      ctx.restore();
    }
  };

  // Manage the "← к месяцам" back link in the chart title
  if (opts.titleId && opts.onMonthClick) {
    setDrillBackLink(opts.titleId, drillMonth, opts.redraw);
  }

  dict[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: axisLabels, datasets },
    plugins: [totalsPlugin],
    options: {
      layout: { padding: { top: 16 } },
      // Click a month bar to drill into its days (only in monthly view, only if enabled)
      onClick: (drillMonth === null && opts.onMonthClick) ? (evt, els) => {
        if (els && els.length) opts.onMonthClick(els[0].index);
      } : undefined,
      onHover: (drillMonth === null && opts.onMonthClick) ? (evt, els) => {
        evt.native.target.style.cursor = els.length ? 'pointer' : 'default';
      } : undefined,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#5a5040', font: { family: 'Exo 2', size: 10 }, padding: 6, boxWidth: 10 } },
        tooltip: {
          filter: (item) => item.parsed.y > 0,
          callbacks: {
            label: (ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y}`
          }
        }
      },
      scales: {
        x: { stacked: true, grid: { color: '#e6e8ef', drawBorder: false }, ticks: { color: '#9ca0b3', font: { family: 'JetBrains Mono', size: 11 } } },
        y: { stacked: true, grid: { color: '#e6e8ef', drawBorder: false }, ticks: { color: '#9ca0b3', font: { family: 'JetBrains Mono', size: 11 } } }
      },
      responsive: true, maintainAspectRatio: false
    }
  });
}

// Summary-mode variant: stack months chart by tool_type (VR / Soldamatic / ...).
// Mirrors updateStackedBarChart but groups by tool instead of enterprise.
// `opts.drillMonth`, `opts.onMonthClick`, `opts.titleId`, `opts.redraw` — see updateStackedBarChart.
function updateStackedBarChartByTool(id, recs, opts) {
  if (charts[id]) charts[id].destroy();
  const ctx = document.getElementById(id)?.getContext('2d');
  if (!ctx) return;

  opts = opts || {};
  const drillMonth = (opts.drillMonth === 0 || opts.drillMonth) ? opts.drillMonth : null;

  let axisLabels, recBucketIndex, recordsInScope;
  if (drillMonth === null) {
    axisLabels = MONTHS;
    recordsInScope = recs;
    recBucketIndex = (r) => MONTHS.indexOf(monthFromDate(r));
  } else {
    const daysInMonth = new Date(2000, drillMonth + 1, 0).getDate();
    axisLabels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
    recordsInScope = recs.filter(r => monthIndexFromDate(r) === drillMonth);
    recBucketIndex = (r) => { const d = dayFromDate(r); return d ? d - 1 : -1; };
  }

  const matrix = axisLabels.map(() => {
    const o = {}; TOOL_ORDER.forEach(t => o[t] = 0); return o;
  });
  recordsInScope.forEach(r => {
    const idx = recBucketIndex(r);
    if (idx < 0 || !TOOL_ORDER.includes(r.toolType)) return;
    if (matrix[idx]) matrix[idx][r.toolType]++;
  });

  const datasets = TOOL_ORDER.map(t => ({
    label: toolLabel(t),
    data: matrix.map(col => col[t]),
    backgroundColor: TOOL_COLORS[t] || '#888',
    borderWidth: 0,
  })).filter(ds => ds.data.some(v => v > 0));

  // Same totals-above-bars plugin as enterprise version
  const totalsPlugin = {
    id: 'stackedBarTotalsByTool',
    afterDatasetsDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.x || !scales.y) return;
      const totals = chart.data.labels.map((_, idx) =>
        chart.data.datasets.reduce((sum, ds) => sum + (ds.data[idx] || 0), 0)
      );
      ctx.save();
      ctx.fillStyle = '#5a5040';
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      totals.forEach((total, i) => {
        if (total === 0) return;
        const x = scales.x.getPixelForValue(i);
        const y = scales.y.getPixelForValue(total);
        ctx.fillText(String(total), x, y - 4);
      });
      ctx.restore();
    }
  };

  if (opts.titleId && opts.onMonthClick) {
    setDrillBackLink(opts.titleId, drillMonth, opts.redraw);
  }

  charts[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: axisLabels, datasets },
    plugins: [totalsPlugin],
    options: {
      layout: { padding: { top: 16 } },
      onClick: (drillMonth === null && opts.onMonthClick) ? (evt, els) => {
        if (els && els.length) opts.onMonthClick(els[0].index);
      } : undefined,
      onHover: (drillMonth === null && opts.onMonthClick) ? (evt, els) => {
        evt.native.target.style.cursor = els.length ? 'pointer' : 'default';
      } : undefined,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#5a5040', font: { family: 'Exo 2', size: 10 }, padding: 6, boxWidth: 10 } },
        tooltip: { filter: (item) => item.parsed.y > 0, callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y}` } }
      },
      scales: {
        x: { stacked: true, grid: { color: '#e6e8ef', drawBorder: false }, ticks: { color: '#9ca0b3', font: { family: 'JetBrains Mono', size: 11 } } },
        y: { stacked: true, grid: { color: '#e6e8ef', drawBorder: false }, ticks: { color: '#9ca0b3', font: { family: 'JetBrains Mono', size: 11 } } }
      },
      responsive: true, maintainAspectRatio: false
    }
  });
}
// `chartsObj` is the dict where the Chart instance is stored (charts or trainerCharts).
// `customColors` optionally overrides the default palette (used in summary mode for tool colors).
function updateDonut(id, labels, data, chartsObj, customColors) {
  const dict = chartsObj || charts;
  if (dict[id]) dict[id].destroy();
  const ctx = document.getElementById(id)?.getContext('2d');
  if (!ctx) return;
  const colors = customColors || ['#5b4ed1','#2dadb5','#d9a432','#15a571','#e85a6d','#9968e3','#f08648','#84cc16'];
  const total = data.reduce((a,b) => a + b, 0) || 1;
  dict[id] = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderColor: '#ffffff', borderWidth: 2 }] },
    options: {
      plugins: {
        legend: {
          position: 'right',
          labels: {
            color: '#5a5040',
            font: { family: 'Exo 2', size: 11 },
            padding: 8,
            boxWidth: 12,
            // Custom labels: "Name — count (percent%)" so the static legend is informative
            // without requiring tooltip hover. Especially important for printed reports.
            generateLabels: (chart) => {
              const ds = chart.data.datasets[0];
              if (!ds) return [];
              return chart.data.labels.map((label, i) => {
                const v = ds.data[i];
                const pct = Math.round((v / total) * 100);
                return {
                  text: `${label} — ${v} (${pct}%)`,
                  fillStyle: ds.backgroundColor[i],
                  strokeStyle: ds.backgroundColor[i],
                  lineWidth: 0,
                  hidden: !chart.getDataVisibility(i),
                  index: i
                };
              });
            }
          }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const v = ctx.parsed;
              const pct = Math.round((v / total) * 100);
              return ` ${ctx.label}: ${v} (${pct}%)`;
            }
          }
        }
      },
      // Don't force a square aspect ratio — let the chart fill the card and Chart.js
      // will give the donut the leftover space after the legend is laid out.
      // Combined with a fixed-height container this keeps the donut compact and the
      // legend fully visible.
      responsive: true, maintainAspectRatio: false
    }
  });
}

function renderRecentInput() {
  const active = activeRecords();
  // Same sort logic as the dashboard: explicit date desc + createdAt desc for stability
  const recent = active.slice().sort((a, b) => {
    const d = (b.date || '').localeCompare(a.date || '');
    if (d !== 0) return d;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  }).slice(0, 10);
  const tbody = document.getElementById('recentBody');
  if (!recent.length) { tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--text3);padding:30px">Нет записей</td></tr>'; return; }
  tbody.innerHTML = recent.map((r, i) => `
    <tr>
      <td class="mono" style="color:var(--text3)">${active.length - i}</td>
      <td class="mono">${formatDate(r.date)}</td>
      <td class="mono">${escapeHTML(r.tabNumber)}</td>
      <td>${escapeHTML(r.fullName)}</td>
      <td>${escapeHTML(r.enterprise)}</td>
      <td>${escapeHTML(r.course)}</td>
      <td>${renderProgress(r.completion)}</td>
      <td class="mono" style="font-size:11px">${escapeHTML(r.instructor||'—')}</td>
      <td><button class="btn btn-danger btn-sm" onclick="deleteRecord('${r.id}')"><i class="ti ti-x"></i></button></td>
    </tr>`).join('');
}

