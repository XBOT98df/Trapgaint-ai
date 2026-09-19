const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  'width: state.width || 656,\n    height: state.height || 341,',
  'width: 656,\n    height: 341,'
);

content = content.replace(
  'const win = new BrowserWindow({\n    x: state.x,\n    y: state.y,\n    width: 656,\n    height: 341,',
  'const win = new BrowserWindow({\n    x: state.x,\n    y: state.y,\n    width: state.width || 656,\n    height: state.height || 341,'
);

fs.writeFileSync(file, content, 'utf8');
console.log("Fixed!");
