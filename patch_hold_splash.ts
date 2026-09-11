const fs = require('fs');
const file = 'packages/desktop/src/main/windows.ts';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(
  /setTimeout\(\(\) => \{\n      if \(!splash.isDestroyed\(\)\) \{\n        splash.destroy\(\);\n      \}\n      win.show\(\);\n    \}, 1500\); \/\/ 1.5s delay to show off the splash/,
  `// setTimeout(() => {
    //   if (!splash.isDestroyed()) {
    //     splash.destroy();
    //   }
    //   win.show();
    // }, 1500); // 1.5s delay to show off the splash
    
    // NOTE: Halted transition so you can edit the splash design!
    console.log("Startup paused on splash screen for design edits.");`
);

fs.writeFileSync(file, content, 'utf8');
console.log("Patched to hold splash!");
