const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  'width: 390,\n    height: 844,',
  'width: 656,\n    height: 341,'
);

fs.writeFileSync(file, content, 'utf8');
console.log("Patched size!");
