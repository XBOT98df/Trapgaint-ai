const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:3000');
  await page.waitForTimeout(2000);
  const display = await page.evaluate(() => {
    const el = document.querySelector('[data-component="sidebar-nav-desktop"]');
    if (!el) return 'not found';
    return {
      className: el.className,
      display: window.getComputedStyle(el).display,
      width: window.innerWidth
    };
  });
  console.log(display);
  await browser.close();
})();
