const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/artifacts',
  reporter: [['list'], ['html', {outputFolder:'test-results/html', open:'never'}]],
  use: {
    baseURL: 'http://127.0.0.1:18743',
    browserName: 'chromium',
    channel: 'chrome',
    viewport: {width:1440, height:900},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  webServer: {command:'node tests/server.cjs', url:'http://127.0.0.1:18743/editor/', reuseExistingServer:false}
});
