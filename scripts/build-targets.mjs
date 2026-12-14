import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const DIST_HTML = path.join(ROOT, 'dist', 'index.html');
const PWA_DIR = path.join(ROOT, 'dist-pwa');
const ANDROID_ASSETS_DIR = path.join(ROOT, 'android-app', 'app', 'src', 'main', 'assets', 'www');
const ANDROID_RES_DIR = path.join(ROOT, 'android-app', 'app', 'src', 'main', 'res');

if (!fs.existsSync(DIST_HTML)) {
  console.error('dist/index.html 不存在，请先执行 npm run build');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Minimal zero-dependency PNG generator for crisp Material You app icons
// ---------------------------------------------------------------------------
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const cornerR = size * 0.24;
  const pitchR = size * 0.34;
  const lineW = Math.max(2, size * 0.036);

  const bgR = 0xb1, bgG = 0xf2, bgB = 0xb8; // Material You Primary Container (#b1f2b8)
  const fgR = 0x16, fgG = 0x52, fgB = 0x26; // Material You On Primary Container / Deep Pitch Green
  const hiR = 0x2d, hiG = 0x6a, hiB = 0x3c; // Primary (#2d6a3c)

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square mask
      const dxBox = Math.max(0, Math.abs(x + 0.5 - cx) - (cx - cornerR));
      const dyBox = Math.max(0, Math.abs(y + 0.5 - cy) - (cy - cornerR));
      const distBox = Math.hypot(dxBox, dyBox);
      if (distBox > cornerR) {
        raw[px] = bgR;
        raw[px + 1] = bgG;
        raw[px + 2] = bgB;
        raw[px + 3] = 255;
        continue;
      }

      let r = bgR, g = bgG, b = bgB;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);

      // Subtle diagonal turf stripe inside rounded container
      if (((Math.floor((x + y) / (size * 0.12)) & 1) === 0)) {
        r = 0xa4; g = 0xeb; b = 0xad;
      }

      // Outer football circle
      if (Math.abs(d - pitchR) <= lineW * 0.65) {
        r = fgR; g = fgG; b = fgB;
      } else if (d < pitchR) {
        // Inner white-tinted ball surface
        r = 0xf6; g = 0xfb; b = 0xf2;
        // Center pentagon-like mark
        const angle = Math.atan2(dy, dx);
        const spoke = Math.abs(((angle + Math.PI) % ((Math.PI * 2) / 5)) - Math.PI / 5);
        if (d < pitchR * 0.36) {
          r = hiR; g = hiG; b = hiB;
        } else if (spoke * d < lineW * 0.42) {
          r = fgR; g = fgG; b = fgB;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="124" fill="#b1f2b8"/>
  <circle cx="256" cy="256" r="168" fill="#f6fbf2" stroke="#165226" stroke-width="24"/>
  <polygon points="256,166 340,227 308,324 204,324 172,227" fill="#2d6a3c"/>
  <g stroke="#165226" stroke-width="20" stroke-linecap="round">
    <line x1="256" y1="88" x2="256" y2="166"/>
    <line x1="340" y1="227" x2="416" y2="202"/>
    <line x1="308" y1="324" x2="360" y2="394"/>
    <line x1="204" y1="324" x2="152" y2="394"/>
    <line x1="172" y1="227" x2="96" y2="202"/>
  </g>
</svg>
`;

const MANIFEST = {
  name: '野球FC',
  short_name: '野球FC',
  description: '十一人制与八人制草根足球游戏，支持自建球队与局域网联机。',
  start_url: './index.html',
  scope: './',
  display: 'fullscreen',
  orientation: 'landscape',
  background_color: '#f6fbf2',
  theme_color: '#2d6a3c',
  icons: [
    { src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
    { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    { src: './icon.svg', sizes: 'any', type: 'image/svg+xml' },
  ],
};

const SW_JS = `const CACHE_NAME = 'campus-football-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
`;

// 1. Build dist-pwa/
fs.mkdirSync(PWA_DIR, { recursive: true });
const rawHtml = fs.readFileSync(DIST_HTML, 'utf8');
const pwaHeadInject = `    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="icon" type="image/svg+xml" href="./icon.svg" />
    <link rel="apple-touch-icon" href="./icon-192.png" />`;
const pwaSwInject = `    <script>
      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        window.addEventListener('load', function () {
          navigator.serviceWorker.register('./sw.js').catch(function () {});
        });
      }
    </script>`;

const pwaHtml = rawHtml
  .replace('</head>', `${pwaHeadInject}\n  </head>`)
  .replace('</body>', `${pwaSwInject}\n  </body>`);

fs.writeFileSync(path.join(PWA_DIR, 'index.html'), pwaHtml, 'utf8');
fs.writeFileSync(path.join(PWA_DIR, 'manifest.webmanifest'), JSON.stringify(MANIFEST, null, 2), 'utf8');
fs.writeFileSync(path.join(PWA_DIR, 'sw.js'), SW_JS, 'utf8');
fs.writeFileSync(path.join(PWA_DIR, 'icon.svg'), ICON_SVG, 'utf8');
const png192 = renderIconPng(192);
const png512 = renderIconPng(512);
fs.writeFileSync(path.join(PWA_DIR, 'icon-192.png'), png192);
fs.writeFileSync(path.join(PWA_DIR, 'icon-512.png'), png512);

// 2. Sync offline bundle & launcher icons into android-app/
fs.mkdirSync(ANDROID_ASSETS_DIR, { recursive: true });
fs.writeFileSync(path.join(ANDROID_ASSETS_DIR, 'index.html'), rawHtml, 'utf8');

const mipmaps = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];
for (const [folder, sz] of mipmaps) {
  const dir = path.join(ANDROID_RES_DIR, folder);
  fs.mkdirSync(dir, { recursive: true });
  const buf = sz === 192 ? png192 : renderIconPng(sz);
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), buf);
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), buf);
}

console.log('[build-targets] 已同步输出：');
console.log('  - 单文件网页版: dist/index.html');
console.log('  - 离线 PWA 包:  dist-pwa/');
console.log('  - 安卓离线资源: android-app/app/src/main/assets/www/index.html');
