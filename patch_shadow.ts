const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

// Add hasShadow: true to the splash window if not there
if (!content.includes('hasShadow: true')) {
  content = content.replace(
    'alwaysOnTop: true,',
    'alwaysOnTop: true,\n    hasShadow: true,'
  );
  fs.writeFileSync(file, content, 'utf8');
  console.log("Added hasShadow!");
}
