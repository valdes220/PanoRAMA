const { defineConfig } = require('@playwright/test');
const testPort = 19051;
module.exports = defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/artifacts',
  reporter: [['list'], ['html', {outputFolder:'test-results/html', open:'never'}]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${testPort}`,
    browserName: 'chromium',
    channel: 'chrome',
    launchOptions: process.env.PLAYWRIGHT_BASE_URL ? {} : {args:['--no-proxy-server']},
    viewport: {width:1440, height:900},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  ...(process.env.PLAYWRIGHT_EXTERNAL_SERVER === '1' ? {} : {
    webServer: {command:`node tests/server.cjs ${testPort}`, url:`http://127.0.0.1:${testPort}/editor/`, reuseExistingServer:false}
  })
});
