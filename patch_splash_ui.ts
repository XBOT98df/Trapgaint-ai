const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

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
            background: rgba(255, 255, 255, 0.85);
            border-radius: 12px;
            overflow: hidden;
            box-shadow: 0 4px 24px rgba(0,0,0,0.1);
          }
          .left {
            flex: 1.1;
            padding: 40px;
            display: flex;
            flex-direction: column;
            justify-content: flex-end;
            position: relative;
          }
          .right {
            flex: 0.9;
            background: url('https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&q=80') center/cover;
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
            gap: 12px;
            align-items: center;
            margin-bottom: 24px;
            -webkit-app-region: no-drag;
          }
          .btn-primary {
            background: #111;
            color: white;
            border: none;
            padding: 10px 20px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 14px;
            cursor: pointer;
          }
          .btn-secondary {
            background: white;
            color: #333;
            border: 1px solid #e0e0e0;
            padding: 10px 16px;
            border-radius: 8px;
            font-weight: 500;
            font-size: 14px;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .footer-text {
            font-size: 13px;
            color: #777;
            margin: 0;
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
          <div class="right"></div>
        </div>
      </body>
    </html>`;

// We need to replace the old HTML block. 
// It starts with `<html>` and ends with `</html>`.
const htmlStart = content.indexOf('    <html>');
const htmlEnd = content.indexOf('</html>') + 7;

if (htmlStart !== -1 && htmlEnd !== -1) {
  content = content.substring(0, htmlStart) + newHtml + content.substring(htmlEnd);
  fs.writeFileSync(file, content, 'utf8');
  console.log("Replaced HTML!");
} else {
  console.log("Could not find HTML block");
}
