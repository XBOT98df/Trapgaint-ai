const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

const oldHtml = content.substring(content.indexOf('    <html>'), content.indexOf('</html>') + 7);

const newHtml = `    <html>
      <head>
        <style>
          body {
            margin: 0;
            padding: 0;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            background: transparent;
            overflow: hidden;
            -webkit-app-region: drag;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          }
          .card {
            display: flex;
            width: 100%;
            height: 100%;
            \${bgCss}
            border-radius: 12px;
            overflow: hidden;
            box-shadow: 0 4px 24px rgba(0,0,0,0.1);
          }
          .left {
            flex: 1;
            padding: 40px;
            display: flex;
            flex-direction: column;
            justify-content: flex-end;
            position: relative;
            background: rgba(255, 255, 255, 0.15); 
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border-right: 1px solid rgba(255, 255, 255, 0.2);
            color: #fff; 
            max-width: 320px;
          }
          .logo {
            position: absolute;
            top: 40px;
            left: 40px;
            width: 80px;
            height: auto;
            border-radius: 18px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
          }
          .actions {
            display: flex;
            flex-direction: column;
            gap: 12px;
            margin-bottom: 24px;
            -webkit-app-region: no-drag;
          }
          .btn-primary {
            background: rgba(255, 255, 255, 0.9);
            color: #111;
            border: none;
            padding: 10px 20px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 14px;
            cursor: pointer;
            width: 100%;
          }
          .btn-secondary {
            background: rgba(0, 0, 0, 0.2);
            color: #fff;
            border: 1px solid rgba(255, 255, 255, 0.3);
            padding: 10px 16px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 14px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            width: 100%;
          }
          .footer-text {
            font-size: 13px;
            color: rgba(255, 255, 255, 0.7);
            margin: 0;
            font-weight: 500;
            text-align: center;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="left">
            <img class="logo" src="\${logoUrl}" />
            <div class="actions">
              <button class="btn-primary">Log in immediately</button>
              <button class="btn-secondary">English 
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
              </button>
            </div>
            <p class="footer-text">Can't sign in? Send feedback</p>
          </div>
        </div>
      </body>
    </html>`;

// Insert the dynamic background logic before the splash.loadURL call
const bgLogic = `  let bgCss = "background: #222220;";
  try {
    const fs = require("node:fs");
    const gifPath = join(root, "../../resources/ascii-dither-export.gif");
    if (fs.existsSync(gifPath)) {
      const gifBase64 = fs.readFileSync(gifPath).toString("base64");
      bgCss = \`background: url('data:image/gif;base64,\${gifBase64}') center/cover no-repeat;\`;
    } else {
      console.log("GIF not found at " + gifPath);
    }
  } catch (e) {
    console.error("Failed to load GIF", e);
  }

  splash.loadURL`;

content = content.replace('splash.loadURL', bgLogic);
content = content.replace(oldHtml, newHtml);

fs.writeFileSync(file, content, 'utf8');
console.log("Patched GIF logic!");
