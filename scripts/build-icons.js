// Draws every icon of Lumen from the two strokes below: npx electron scripts/build-icons.js
// Electron, because it is already here and paints the glow exactly as the app does.
// The app draws the same strokes itself (src/js/icons.js, src/index.html, web/index.html).
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const L = 'M112 372C222 356 334 250 322 158C314 98 252 100 236 166C212 268 210 394 288 394C340 394 374 356 398 312';
const WORD = 'M112 372C222 356 334 250 322 158C314 98 252 100 236 166C212 268 210 394 288 394C345 394 385 330 400 280C385 330 380 394 425 394C470 394 500 340 510 280C498 330 492 394 530 394C558 394 574 330 590 300C602 275 625 274 622 305L610 392C618 340 645 278 675 278C700 278 696 302 693 320L682 392C690 340 717 278 747 278C772 278 767 305 764 325C758 360 752 394 782 394C830 394 890 350 886 308C882 270 828 274 822 335C818 375 840 394 868 394C910 394 930 335 945 300C956 275 982 274 978 305L967 392C975 340 1002 278 1032 278C1057 278 1052 305 1049 325C1043 360 1037 394 1067 394C1092 394 1108 372 1122 346';

const neon = (d, w) => `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
  <path d="${d}" stroke="#ff7a1a" stroke-width="${w * 1.4}" filter="url(#glow)" opacity=".85"/>
  <path d="${d}" stroke="#ffc56b" stroke-width="${w}"/><path d="${d}" stroke="#fff6e2" stroke-width="${w * 0.47}"/></g>`;
const svg = (w, h, box, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${box}">
  <defs><filter id="glow" filterUnits="userSpaceOnUse" x="-100" y="-100" width="1500" height="900"><feGaussianBlur stdDeviation="20"/></filter>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#241912"/><stop offset="1" stop-color="#0d0907"/></linearGradient></defs>${body}</svg>`;

// Small sizes get a thicker stroke: at 80 px the fine one looks thin from the sofa.
const icon = (size, stroke = 32) => svg(size, size, '0 0 512 512',
  `<rect x="24" y="24" width="464" height="464" rx="112" fill="url(#bg)"/>${neon(L, stroke)}`);
// Browser tab, drawn at 16-32 px: no margin around it and a much thicker stroke.
const favicon = svg(64, 64, '24 24 464 464', `<rect x="24" y="24" width="464" height="464" rx="112" fill="url(#bg)"/>${neon(L, 56)}`);
const banner = svg(320, 180, '0 0 320 180',
  `<rect width="320" height="180" fill="url(#bg)"/><g transform="translate(22 32) scale(.224)">${neon(WORD, 30)}</g>`);
const bare = (d, box) => svg(...box.split(' ').slice(2), box, neon(d, 30));

const pngs = [
  ['build/icon.png', 512, 512, icon(512)],
  ['src/favicon.png', 64, 64, favicon],
  ['webos/icon.png', 80, 80, icon(80, 38)],
  ['webos/largeIcon.png', 130, 130, icon(130, 36)],
  ['android/res/mipmap-xhdpi/ic_launcher.png', 96, 96, icon(96, 38)],
  ['android/res/drawable/banner.png', 320, 180, banner],
];

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  for (const [file, w, h, source] of pngs) {
    // Through a canvas: exact pixels whatever the scale of the screen, and transparent corners.
    const data = await win.webContents.executeJavaScript(`new Promise((ok, no) => {
      const img = new Image();
      img.onerror = () => no(new Error('svg'));
      img.onload = () => {
        const c = Object.assign(document.createElement('canvas'), { width: ${w}, height: ${h} });
        c.getContext('2d').drawImage(img, 0, 0, ${w}, ${h});
        ok(c.toDataURL('image/png'));
      };
      img.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(source)});
    })`);
    fs.writeFileSync(path.join(root, file), Buffer.from(data.split(',')[1], 'base64'));
    console.log(file);
  }
  const out = path.join(root, 'design/logo');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icono.svg'), icon(512));
  fs.writeFileSync(path.join(out, 'simbolo.svg'), bare(L, '40 40 432 432'));
  fs.writeFileSync(path.join(out, 'nombre.svg'), bare(WORD, '40 40 1154 430'));
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
