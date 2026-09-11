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
            background: transparent;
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
            background: rgba(228, 223, 211, 0.95); /* #e4dfd3 beige with slight glass */
            border-top: 6px solid #d92a27; /* Red accent */
            color: #222220; /* Charcoal text */
          }
          .right {
            flex: 0.9;
            background: rgba(34, 34, 32, 0.95); /* #222220 charcoal with slight glass */
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
          }
          .right::before {
            content: "";
            position: absolute;
            top: 20px;
            right: 20px;
            width: 20px;
            height: 20px;
            background: #0055ff; /* Blue accent */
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
            background: #222220;
            color: #e4dfd3;
            border: none;
            padding: 10px 20px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 14px;
            cursor: pointer;
          }
          .btn-secondary {
            background: transparent;
            color: #222220;
            border: 1px solid #222220;
            padding: 10px 16px;
            border-radius: 8px;
            font-weight: 600;
            font-size: 14px;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .footer-text {
            font-size: 13px;
            color: #222220;
            opacity: 0.8;
            margin: 0;
            font-weight: 500;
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

content = content.replace(oldHtml, newHtml);
fs.writeFileSync(file, content, 'utf8');
console.log("Colors patched!");
