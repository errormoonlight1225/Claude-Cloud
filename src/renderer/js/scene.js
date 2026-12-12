// Procedural blocky landscape used as the home hero background (original art).

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function smoothNoise(r, n, smooth) {
  const raw = Array.from({ length: n }, () => r());
  const out = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let c = 0;
    for (let k = -smooth; k <= smooth; k++) {
      const j = i + k;
      if (j >= 0 && j < n) {
        sum += raw[j];
        c++;
      }
    }
    out.push(sum / c);
  }
  return out;
}

function ridge(W, H, block, base, amp, r, smooth) {
  const cols = Math.ceil(W / block) + 1;
  const noise = smoothNoise(r, cols, smooth);
  const heights = noise.map((v) => Math.round((base + (v - 0.5) * amp * 2) / block) * block);
  let d = `M0 ${H}`;
  heights.forEach((y, i) => {
    d += ` L${i * block} ${H - y} L${(i + 1) * block} ${H - y}`;
  });
  d += ` L${W} ${H} Z`;
  return { d, heights };
}

const THEMES = {
  day: { sky: ['#5aa9f0', '#a8d8ff', '#ffe6b8'], sun: '#fff5c9', far: '#6fa7a0', mid: '#4f9a4a', near: '#3b7d34', dirt: '#6b4a2e', cloud: 'rgba(255,255,255,.9)' },
  dusk: { sky: ['#2b2a5c', '#c25e6e', '#ffb86b'], sun: '#ffd27a', far: '#5b4a73', mid: '#3c5a45', near: '#2a4430', dirt: '#4a3324', cloud: 'rgba(255,214,190,.75)' },
  night: { sky: ['#070b1f', '#142049', '#2a3a6b'], sun: '#e8ecff', far: '#253457', mid: '#1c3b33', near: '#132a24', dirt: '#2d2119', cloud: 'rgba(170,190,255,.25)' },
};

export function themeForTime(date = new Date()) {
  const hr = date.getHours();
  if (hr >= 7 && hr < 17) return 'day';
  if ((hr >= 17 && hr < 20) || (hr >= 5 && hr < 7)) return 'dusk';
  return 'night';
}

export function sceneSvg(seed = 7, themeName = themeForTime()) {
  const th = THEMES[themeName] || THEMES.day;
  const W = 1200;
  const H = 420;
  const r = rng(seed);
  let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges">`;
  s += `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${th.sky[0]}"/><stop offset=".6" stop-color="${th.sky[1]}"/><stop offset="1" stop-color="${th.sky[2]}"/></linearGradient>`;
  s += `<radialGradient id="glow"><stop offset="0" stop-color="${th.sun}" stop-opacity=".55"/><stop offset="1" stop-color="${th.sun}" stop-opacity="0"/></radialGradient></defs>`;
  s += `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;

  if (themeName === 'night') {
    for (let i = 0; i < 90; i++) {
      const x = Math.floor(r() * W);
      const y = Math.floor(r() * H * 0.55);
      const sz = r() > 0.85 ? 3 : 2;
      s += `<rect x="${x}" y="${y}" width="${sz}" height="${sz}" fill="#fff" opacity="${(0.4 + r() * 0.6).toFixed(2)}"/>`;
    }
  }
  // Sun / moon (square, of course)
  const sx = 860;
  const sy = themeName === 'dusk' ? 230 : 70;
  s += `<circle cx="${sx + 30}" cy="${sy + 30}" r="140" fill="url(#glow)"/>`;
  s += `<rect x="${sx}" y="${sy}" width="60" height="60" fill="${th.sun}"/>`;
  if (themeName === 'night') s += `<rect x="${sx + 12}" y="${sy + 14}" width="14" height="10" fill="#cfd6f5"/><rect x="${sx + 34}" y="${sy + 34}" width="10" height="10" fill="#cfd6f5"/>`;

  // Blocky clouds
  for (let i = 0; i < 6; i++) {
    const cx = Math.floor(r() * W);
    const cy = 30 + Math.floor(r() * 110);
    const blocks = 3 + Math.floor(r() * 4);
    for (let b = 0; b < blocks; b++) {
      const bw = 40 + Math.floor(r() * 50);
      s += `<rect x="${cx + b * 34 - 20}" y="${cy + (b % 2 ? -12 : 0)}" width="${bw}" height="${b % 2 ? 24 : 18}" fill="${th.cloud}"/>`;
    }
  }

  // Hills: far, mid, near
  const far = ridge(W, H, 24, 210, 60, r, 3);
  s += `<path d="${far.d}" fill="${th.far}"/>`;
  const mid = ridge(W, H, 20, 150, 50, r, 2);
  s += `<path d="${mid.d}" fill="${th.mid}"/>`;
  const near = ridge(W, H, 16, 90, 36, r, 2);
  s += `<path d="${near.d}" fill="${th.near}"/>`;
  // Dirt layer under the grass on the near ridge
  near.heights.forEach((y, i) => {
    s += `<rect x="${i * 16}" y="${H - y + 16}" width="16" height="${Math.max(0, y - 16)}" fill="${th.dirt}" opacity=".55"/>`;
  });

  // Trees on the mid ridge
  for (let i = 0; i < 9; i++) {
    const col = Math.floor(r() * (mid.heights.length - 2));
    const x = col * 20;
    const y = H - mid.heights[col];
    const trunk = 40 + Math.floor(r() * 30);
    s += `<rect x="${x + 6}" y="${y - trunk}" width="8" height="${trunk}" fill="#5a3d22"/>`;
    s += `<rect x="${x - 14}" y="${y - trunk - 24}" width="48" height="32" fill="${th.near}"/>`;
    s += `<rect x="${x - 6}" y="${y - trunk - 40}" width="32" height="20" fill="${th.mid}"/>`;
  }
  s += '</svg>';
  return s;
}
