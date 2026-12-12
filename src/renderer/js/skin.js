// Player avatar rendering: crops the face from a skin texture, or draws a
// procedural pixel face for accounts without a skin.

const cache = new Map();

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d4a373'];
const HAIR = ['#2b1d0e', '#4a2f1a', '#7a4b26', '#c9a050', '#1c1c1c', '#8c2f1b', '#5b5ea6', '#2f7a5b'];
const EYES = ['#3b6ea5', '#2f7a3b', '#5a3b1f', '#6b3fa0', '#222'];

function proceduralFace(seed) {
  const h = hash(seed || 'player');
  const skin = SKIN[h % SKIN.length];
  const hair = HAIR[(h >> 4) % HAIR.length];
  const eye = EYES[(h >> 8) % EYES.length];
  const fringe = (h >> 12) % 3;
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const g = c.getContext('2d');
  g.fillStyle = skin;
  g.fillRect(0, 0, 8, 8);
  g.fillStyle = hair;
  g.fillRect(0, 0, 8, 2);
  g.fillRect(0, 2, 1, 1 + fringe);
  g.fillRect(7, 2, 1, 1 + fringe);
  if (fringe === 2) g.fillRect(2, 2, 2, 1);
  g.fillStyle = '#fff';
  g.fillRect(1, 4, 2, 1);
  g.fillRect(5, 4, 2, 1);
  g.fillStyle = eye;
  g.fillRect(2, 4, 1, 1);
  g.fillRect(5, 4, 1, 1);
  g.fillStyle = 'rgba(0,0,0,.28)';
  g.fillRect(3, 5, 2, 1);
  g.fillStyle = '#9b4a3c';
  g.fillRect(2, 6, 4, 1);
  return upscale(c);
}

function upscale(src) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(src, 0, 0, 64, 64);
  return c.toDataURL();
}

function faceFromSkin(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 8;
        c.height = 8;
        const g = c.getContext('2d');
        g.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8); // face
        g.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8); // hat layer
        resolve(upscale(c));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** Returns a data URL immediately (procedural) and upgrades `imgEl` when the skin loads. */
export function avatar(account, imgEl) {
  const key = account ? `${account.uuid}:${account.skinUrl || ''}` : 'none';
  const fallback = proceduralFace(account ? account.uuid || account.name : 'guest');
  if (cache.has(key)) return cache.get(key);
  cache.set(key, fallback);
  if (account && account.skinUrl) {
    faceFromSkin(account.skinUrl)
      .then((url) => {
        cache.set(key, url);
        if (imgEl) imgEl.src = url;
      })
      .catch(() => {});
  }
  return fallback;
}
