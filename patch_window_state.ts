const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  'defaultWidth: 1456,\n    defaultHeight: 937,',
  'defaultWidth: 656,\n    defaultHeight: 341,'
);

content = content.replace(
  'width: 656,\n    height: 341,',
  'width: state.width || 656,\n    height: state.height || 341,'
);

fs.writeFileSync(file, content, 'utf8');
console.log("Patched state!");
