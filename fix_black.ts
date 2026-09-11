const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

// 1. Add webSecurity: false to splash window
content = content.replace(
  'contextIsolation: true\n    }',
  'contextIsolation: true,\n      webSecurity: false\n    }'
);

// 2. Replace the bgCss logic to avoid massive base64
const oldBgLogicRegex = /let bgCss = "background: #222220;";\s+try \{[\s\S]*?\} catch \(e\) \{\s+console.error\("Failed to load GIF", e\);\s+\}/m;

const newBgLogic = `  let bgCss = "background: #222220;";
  try {
    const fs = require("node:fs");
    const gifPath = join(root, "../../resources/ascii-dither-export.gif");
    if (fs.existsSync(gifPath)) {
      const fileUrl = pathToFileURL(gifPath).toString();
      bgCss = \`background: url('\${fileUrl}') center/cover no-repeat;\`;
    } else {
      console.log("GIF not found at " + gifPath);
    }
  } catch (e) {
    console.error("Failed to load GIF", e);
  }`;

content = content.replace(oldBgLogicRegex, newBgLogic);

fs.writeFileSync(file, content, 'utf8');
console.log("Fixed black screen!");
