// ============================================================
// NEW YEAR DECOR — shown from NY_FROM to NY_TO (month-day), on by default.
// The header toggle turns it off; the choice is kept per browser in localStorage.
// Outside the season neither the decor nor the toggle appear.
// ============================================================
const NY_FROM = '12-01', NY_TO = '01-15';
const NY_KEY = 'ny_decor';
const NY_COLORS = ['#e5484d', '#f5b301', '#30a46c', '#3e63dd', '#d6409f'];

function isNewYearSeason() {
  const now = new Date();
  const md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  return md >= NY_FROM || md <= NY_TO;
}

function toggleNewYear() {
  const on = document.body.classList.toggle('ny-on');
  try { localStorage.setItem(NY_KEY, on ? '1' : '0'); } catch (e) {}
}

function nyGarlandSVG(width) {
  const sag = 14, step = 150, r = 4;
  let d = 'M0 0', bulbs = '';
  for (let x = 0, k = 0; x < width; x += step, k++) {
    d += ` Q${x + step / 2} ${sag} ${x + step} 0`;
    for (let j = 1; j <= 3; j++) {
      const t = j / 4, bx = x + step * t, by = sag * 2 * t * (1 - t);
      const c = NY_COLORS[(k * 3 + j) % NY_COLORS.length];
      bulbs += `<g class="ny-bulb" style="animation-delay:${((k * 3 + j) % 5) * 0.45}s">`
        + `<rect x="${bx - 2}" y="${by}" width="4" height="4" rx="1" fill="#6b7280"/>`
        + `<ellipse cx="${bx}" cy="${by + 4 + r}" rx="${r * 0.75}" ry="${r}" fill="${c}"/>`
        + `<ellipse cx="${bx}" cy="${by + 4 + r}" rx="${r * 2}" ry="${r * 2}" fill="${c}" opacity=".18"/></g>`;
    }
  }
  return `<svg width="${width}" height="${sag + 30}" style="display:block"><path d="${d}" fill="none" stroke="#4b5563" stroke-width="1.2" opacity=".6"/>${bulbs}</svg>`;
}

function nyBallSVG(len, size, color) {
  const cx = size / 2 + 2, cy = len + 6 + size / 2, hx = size / 2 - size * 0.12, hy = len + 6 + size * 0.32;
  return `<svg width="${size + 4}" height="${len + size + 8}">`
    + `<line x1="${cx}" y1="0" x2="${cx}" y2="${len}" stroke="#9ca3af" stroke-width="1"/>`
    + `<rect x="${size / 2 - 3}" y="${len}" width="10" height="6" rx="1.5" fill="#c9a227"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${size / 2}" fill="${color}"/>`
    + `<ellipse cx="${hx}" cy="${hy}" rx="${size * 0.14}" ry="${size * 0.09}" fill="#fff" opacity=".55" transform="rotate(-30 ${hx} ${hy})"/>`
    + `<path d="M${2 + size * 0.08} ${len + 6 + size * 0.55} q${size * 0.42} ${size * 0.12} ${size * 0.84} 0" stroke="#fff" stroke-width="1.5" fill="none" opacity=".5"/></svg>`;
}

function initNewYear() {
  if (!isNewYearSeason()) return;
  let on = true;
  try { on = localStorage.getItem(NY_KEY) !== '0'; } catch (e) {}
  document.body.classList.toggle('ny-on', on);
  document.getElementById('nyToggle').style.display = '';

  // Snow
  const snow = document.createElement('div');
  snow.id = 'nySnow'; snow.className = 'ny-decor';
  for (let i = 0; i < 55; i++) {
    const f = document.createElement('div');
    const dur = 12 + Math.random() * 14;
    f.className = 'ny-flake';
    f.textContent = Math.random() < 0.5 ? '❄' : '❅';
    f.style.cssText = `left:${Math.random() * 100}%;font-size:${8 + Math.random() * 12}px;`
      + `opacity:${0.25 + Math.random() * 0.3};animation-duration:${dur}s;`
      + `animation-delay:-${Math.random() * dur}s;--dx:${(Math.random() - 0.5) * 120}px`;
    snow.appendChild(f);
  }
  document.body.appendChild(snow);

  // Garland (redrawn on resize to span the full width)
  const nav = document.querySelector('.nav');
  const garland = document.createElement('div');
  garland.className = 'ny-garland ny-decor';
  nav.appendChild(garland);
  const drawGarland = () => { garland.innerHTML = nyGarlandSVG(nav.clientWidth); };
  drawGarland();
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawGarland, 150); });

  // Baubles: [string length, size, color]
  const balls = document.createElement('div');
  balls.className = 'ny-balls ny-decor';
  [[4, 22, '#e5484d'], [14, 18, '#c9a227'], [2, 24, '#3e63dd'], [12, 18, '#d6409f'], [4, 22, '#30a46c'], [14, 18, '#e5484d']]
    .forEach(([len, size, color], i) => {
      balls.insertAdjacentHTML('beforeend', `<div class="ny-ball" style="animation-delay:${i * 0.3}s">${nyBallSVG(len, size, color)}</div>`);
    });
  nav.appendChild(balls);

  // Santa hat
  document.querySelector('.header-logo .logo-icon').insertAdjacentHTML('beforeend',
    '<svg class="ny-hat ny-decor" width="30" height="24" aria-hidden="true"><path d="M3 18 Q12 -2 26 8 L22 18 Z" fill="#e5484d"/>'
    + '<rect x="1" y="16" width="24" height="6" rx="3" fill="#fff" stroke="#e6e8ef"/>'
    + '<circle cx="26" cy="8" r="3.5" fill="#fff" stroke="#e6e8ef"/></svg>');
}

initNewYear();
