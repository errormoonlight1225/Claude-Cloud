// Procedural isometric pixel-art block icons (original artwork).

function rng(seed) {
  let s = 0;
  for (let i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return (s % 10000) / 10000;
  };
}

const pick = (arr, r) => arr[Math.floor(r() * arr.length) % arr.length];

const GREENS = ['#5fbf3a', '#56b032', '#6bcb45', '#4fa52e', '#63c23e'];
const DIRT = ['#8a5a3b', '#7a4e33', '#96643f', '#6f4630', '#835536'];
const STONE = ['#8d9096', '#7f8288', '#9a9da2', '#75787e', '#878a90'];

const BLOCKS = {
  grass: {
    face: (f, x, y, r) => {
      if (f === 'top') return pick(GREENS, r);
      if (y < 2 || (y === 2 && r() > 0.45)) return pick(GREENS, r);
      return pick(DIRT, r);
    },
  },
  dirt: { face: (f, x, y, r) => pick(DIRT, r) },
  stone: { face: (f, x, y, r) => pick(STONE, r) },
  oak: {
    face: (f, x, y, r) => {
      if (f === 'top') {
        const d = Math.max(Math.abs(x - 3.5), Math.abs(y - 3.5));
        if (d > 3) return pick(['#5a3d22', '#4f351d'], r);
        return Math.round(d) % 2 ? '#b98c55' : '#a47744';
      }
      return x % 3 === 0 ? pick(['#4a321c', '#3f2a17'], r) : pick(['#6b4a2b', '#5f4126', '#734f2e'], r);
    },
  },
  diamond: {
    face: (f, x, y, r) => {
      const ore = (x * 7 + y * 13 + (f === 'top' ? 3 : f === 'left' ? 5 : 11)) % 9;
      if (ore === 0 || ore === 4) return pick(['#5ee6e0', '#3fd0d4', '#8ff5ef'], r);
      return pick(STONE, r);
    },
  },
  gold: {
    face: (f, x, y, r) => {
      if (x === 0 || y === 0) return '#fff3a3';
      if (x === 7 || y === 7) return '#c98d12';
      return pick(['#f8d23a', '#f2c42a', '#fbe05a', '#eeb91f'], r);
    },
  },
  redstone: {
    face: (f, x, y, r) => (r() > 0.82 ? '#6e0a0a' : pick(['#d81f1f', '#c41616', '#e53a2c', '#b31212'], r)),
  },
  emerald: {
    face: (f, x, y, r) => {
      if (x === 0 || y === 0 || x === 7 || y === 7) return '#0f8a3e';
      if ((x + y) % 4 === 0) return '#7cf5a8';
      return pick(['#28c766', '#20b85b', '#35d673'], r);
    },
  },
  tnt: {
    face: (f, x, y, r) => {
      if (f === 'top') {
        if (x >= 3 && x <= 4 && y >= 3 && y <= 4) return '#2b2b2b';
        return pick(['#c9372c', '#b8302a', '#d5453a'], r);
      }
      if (y === 3 || y === 4) return x % 2 ? '#f1f1f1' : '#dcdcdc';
      return x % 2 ? '#d13b2f' : '#b72f26';
    },
  },
  netherrack: {
    face: (f, x, y, r) => pick(['#7a2a2a', '#6a2222', '#8a3434', '#5c1c1c', '#943c3c'], r),
  },
  end: {
    face: (f, x, y, r) => pick(['#e7e8b2', '#dcdc9f', '#efefbe', '#d4d496'], r),
  },
  ice: {
    face: (f, x, y, r) => {
      if ((x - y + 8) % 6 === 0) return '#e9f6ff';
      return pick(['#9cc8f5', '#8dbdf0', '#a9d2fa'], r);
    },
  },
};

const MATRIX = {
  top: [26 / 8, 15 / 8, -26 / 8, 15 / 8, 32, 3],
  left: [26 / 8, 15 / 8, 0, 30 / 8, 6, 18],
  right: [26 / 8, -15 / 8, 0, 30 / 8, 32, 33],
};
const SHADE = { top: 0, left: 0.22, right: 0.38 };

function shade(hex, amount) {
  if (!amount) return hex;
  const n = parseInt(hex.slice(1), 16);
  const f = 1 - amount;
  const r = Math.round(((n >> 16) & 255) * f);
  const g = Math.round(((n >> 8) & 255) * f);
  const b = Math.round((n & 255) * f);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

const cache = new Map();

export function blockSvg(type = 'grass', cls = '') {
  const key = type;
  if (!cache.has(key)) {
    const def = BLOCKS[type] || BLOCKS.grass;
    const r = rng(type);
    let body = '';
    for (const face of ['left', 'right', 'top']) {
      let rects = '';
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const c = shade(def.face(face, x, y, r), SHADE[face]);
          rects += `<rect x="${x}" y="${y}" width="1.04" height="1.04" fill="${c}"/>`;
        }
      }
      body += `<g transform="matrix(${MATRIX[face].join(' ')})">${rects}</g>`;
    }
    // subtle edge highlight
    body += '<path d="M6 18 32 33 58 18" fill="none" stroke="rgba(255,255,255,.25)" stroke-width=".8"/>';
    body += '<path d="M32 33V63" fill="none" stroke="rgba(0,0,0,.18)" stroke-width=".8"/>';
    cache.set(key, body);
  }
  return `<svg class="block-icon ${cls}" viewBox="0 0 64 66" shape-rendering="crispEdges">${cache.get(key)}</svg>`;
}

export const BLOCK_TYPES = Object.keys(BLOCKS);

/** Accent colour that matches a block, used for instance card covers. */
export const BLOCK_TINT = {
  grass: ['#1f3b1a', '#10200d'],
  dirt: ['#3a2618', '#1f140c'],
  stone: ['#2c2f35', '#17191d'],
  oak: ['#3a2a18', '#1d150c'],
  diamond: ['#123a3c', '#0a1f20'],
  gold: ['#3d3210', '#201a08'],
  redstone: ['#3d1212', '#200909'],
  emerald: ['#0f3a22', '#081f12'],
  tnt: ['#3d1714', '#200b0a'],
  netherrack: ['#3a1515', '#1f0a0a'],
  end: ['#38382a', '#1d1d15'],
  ice: ['#1a2f45', '#0d1824'],
};
