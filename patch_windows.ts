import { readFileSync } from 'fs';

const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

const splashCode = `
  const splash = new BrowserWindow({
    width: 656,
    height: 341,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    vibrancy: "under-window",
    backgroundMaterial: "acrylic",
    backgroundColor: "#00000000",
    center: true,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const logoUrl = nativeImage.createFromPath(iconPath()).toDataURL();
  splash.loadURL(\`data:text/html;charset=utf-8,
    <html>
      <head>
        <style>
          body {
            margin: 0;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            background: rgba(100, 100, 100, 0.1);
            overflow: hidden;
            -webkit-app-region: drag;
            border-radius: 12px;
          }
          img {
            width: 120px;
            height: auto;
            filter: drop-shadow(0 4px 6px rgba(0,0,0,0.2));
          }
        </style>
      </head>
      <body>
        <img src="\${logoUrl}" />
      </body>
    </html>
  \`);
`;

content = content.replace(
  '  const mode = tone()',
  splashCode + '\n  const mode = tone()'
);

const showCode = `
  win.once("ready-to-show", () => {
    setTimeout(() => {
      if (!splash.isDestroyed()) {
        splash.destroy();
      }
      win.show();
    }, 1500); // 1.5s delay to show off the splash
  })
`;

content = content.replace(
  /  win\.once\("ready-to-show", \(\) => \{\n    win\.show\(\)\n  \}\)/,
  showCode.trim()
);

fs.writeFileSync(file, content, 'utf8');
console.log("Patched!");
