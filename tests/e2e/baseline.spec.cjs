const {test: base, expect} = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const test = base.extend({
  page: async ({page}, use, info) => {
    const errors = [];
    page.on('console', m=>{if(m.type()==='error'&&!m.location().url.endsWith('/favicon.ico')) errors.push('console: '+m.text()+' '+m.location().url);});
    page.on('pageerror', e=>errors.push('pageerror: '+e.message));
    page.on('requestfailed', r=>errors.push('requestfailed: '+r.url()+' '+r.failure()?.errorText));
    page.on('response', r=>{if(r.status()>=400&&!r.url().endsWith('/favicon.ico')) errors.push('HTTP '+r.status()+' '+r.url());});
    await use(page);
    await info.attach('browser-errors', {body:JSON.stringify(errors,null,2),contentType:'application/json'});
    expect(errors).toEqual([]);
  }
});
test('Editor loads demo and exposes project controls', async ({page}, info) => {
  await page.goto('/editor/');
  await expect(page.locator('#page-title')).toContainText('Архитектурный проект');
  await page.locator('[data-tab="project"]').click();
  await expect(page.locator('#project-title')).toHaveValue(/Архитектурный проект/);
  await page.screenshot({path:info.outputPath('editor-project.png')});
});
test('Viewer loads frames, opens card and showroom, navigates and shows map', async ({page}, info) => {
  await page.goto('/viewer/');
  await expect(page.locator('#overview-image')).toHaveJSProperty('complete',true);
  await expect(page.locator('#overview-image')).not.toHaveJSProperty('naturalWidth',0);
  const counter = page.locator('#frame-counter');
  const initial = await counter.textContent();
  await page.mouse.move(1100,650);
  await page.mouse.down();
  await page.mouse.move(850,650,{steps:10});
  await page.mouse.up();
  await expect(counter).not.toHaveText(initial);
  await page.locator('.object-hotspot').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#object-card')).toBeVisible();
  await page.locator('#open-showroom').click();
  await expect(page.locator('#showroom-view')).toBeVisible();
  await expect(page.locator('.scene-button')).toHaveCount(3);
  await page.locator('.scene-button').nth(1).click();
  await expect(page.locator('#showroom-scene-title')).toHaveText('Главный холл');
  await expect(page.locator('#map-panel')).toBeVisible();
  await page.locator('#map-toggle').click();
  await expect(page.locator('#map-panel')).toBeHidden();
  await page.locator('#map-toggle').click();
  await expect(page.locator('#map-panel')).toBeVisible();
  await expect(page.locator('.map-marker')).toHaveCount(3);
  await page.screenshot({path:info.outputPath('viewer-map.png')});
});
test('Editor autosave survives reload and opens matching Viewer', async ({page}, info) => {
  await page.goto('/editor/');
  await page.locator('[data-tab="project"]').click();
  const title = page.locator('#project-title');
  await expect(title).not.toHaveValue('');
  await title.fill('Проверка локального сохранения');
  await expect(page.locator('#save-status')).toContainText('Сохранено локально');
  await page.reload();
  await page.locator('[data-tab="project"]').click();
  await expect(title).toHaveValue('Проверка локального сохранения');
  await page.locator('#open-viewer-preview').click();
  await expect(page).toHaveURL(/viewer\/\?projectId=demo-tour/);
  await expect(page.locator('#project-title')).toHaveText('Проверка локального сохранения');
  await page.reload();
  await expect(page.locator('#project-title')).toHaveText('Проверка локального сохранения');
  await page.screenshot({path:info.outputPath('saved-viewer.png')});
});
test('JSON import and ZIP export round-trip', async ({page}, info) => {
  await page.goto('/editor/');
  await expect(page.locator('#page-title')).toContainText('Архитектурный проект');
  await page.locator('#import-file').setInputFiles(path.resolve('source__v0.8.1.22/work_08122/projects/demo-tour/project.json'));
  await expect(page.locator('#save-status')).toContainText('Сохранено локально');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.zip$/i);
  expect(await download.failure()).toBeNull();
  const zip = info.outputPath('demo-export.zip');
  await download.saveAs(zip);
  const {execFileSync} = require('node:child_process');
  const zipReport = execFileSync(process.execPath, ['tests/zip-check.cjs', zip], {encoding:'utf8'});
  const frameCounts = JSON.parse(zipReport.match(/Project overview frames: (.+)/)[1]);
  expect(frameCounts.length).toBeGreaterThan(0);
  expect(frameCounts.every(count=>count===24)).toBe(true);
  await page.locator('#import-file').setInputFiles(zip);
  await expect(page.locator('#save-status')).toContainText('Загружен файл: demo-export.zip', {timeout:30000});
  await page.locator('#open-viewer-preview').click();
  await expect(page).toHaveURL(/viewer\/\?projectId=demo-tour/);
  await expect(page.locator('#loading-state')).toBeHidden();
  await expect(page.locator('#error-state')).toBeHidden();
  await expect(page.locator('#project-title')).toContainText('Архитектурный проект');
});
test('Viewer adapts to a narrow viewport', async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/viewer/');
  await expect(page.locator('#overview-image')).not.toHaveJSProperty('naturalWidth',0);
  const dimensions = await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
  await page.locator('.object-hotspot').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#object-card')).toBeVisible();
  await page.screenshot({path:info.outputPath('mobile-card.png')});
});
test('Viewer reports an unknown local project', async ({page}) => {
  await page.goto('/viewer/?projectId=missing-baseline-project');
  await expect(page.locator('#error-state')).toBeVisible();
  await expect(page.locator('#error-state')).toContainText('не найдена');
});
test('Embed demo loads the standalone Viewer in an iframe', async ({page}, info) => {
  await page.goto('/embed-demo/');
  const viewer = page.frameLocator('iframe');
  await expect(viewer.locator('#project-title')).toContainText('Архитектурный проект');
  await expect(viewer.locator('#overview-image')).not.toHaveJSProperty('naturalWidth',0);
  await page.screenshot({path:info.outputPath('embed-demo.png')});
});
test('Website root opens the demo Viewer', async ({page}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/viewer\/\?project=\.\.\/projects\/demo-tour\/project\.json$/);
  await expect(page.locator('#project-title')).toContainText('Архитектурный проект');
});

test('Standalone package URL takes precedence over a stale local project', async ({page}) => {
  const siteBase = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:19413';
  const siteUrl = value => new URL(value, siteBase.replace(/\/$/,'')+'/').href;
  const packageProject = JSON.parse(fs.readFileSync(path.resolve('source__v0.8.1.22/work_08122/tours/demo-tour-publish/project.json'),'utf8'));
  const staleProject = JSON.parse(fs.readFileSync(path.resolve('source__v0.8.1.22/work_08122/projects/demo-tour/project.json'),'utf8'));
  staleProject.title = 'Устаревший проект из локального хранилища';
  const assetRequests = [];
  page.on('request', request=>{if(request.url().includes('/tours/demo-tour-publish/assets/')) assetRequests.push(request.url());});
  await page.goto(siteUrl('tours/'));
  await page.evaluate(async project=>{
    localStorage.setItem('360-tour-last-project-id',project.id);
    await new Promise((resolve,reject)=>{
      const request=indexedDB.open('360-tour-editor',3);
      request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('projects'))db.createObjectStore('projects');if(!db.objectStoreNames.contains('backups'))db.createObjectStore('backups');};
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const db=request.result,tx=db.transaction('projects','readwrite');tx.objectStore('projects').put({project,revision:1},`project:${project.id}`);tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);};
    });
  },staleProject);
  await page.goto(siteUrl('tours/demo-tour-publish/viewer/index.html?project=../project.json'));
  await expect(page.locator('#project-title')).toHaveText(packageProject.title);
  await expect(page.locator('#loading-state')).toBeHidden();
  await expect(page.locator('#error-state')).toBeHidden();
  await page.getByRole('button',{name:'Главное здание'}).click();
  await page.locator('#open-showroom').click();
  await expect(page.locator('#loading-state')).toBeHidden();
  await expect(page.locator('#error-state')).toBeHidden();
  expect(assetRequests.some(url=>url.includes('/assets/0002-entrance-jpg.jpg'))).toBe(true);
});


test('Editor layout stays readable on narrow screens with long descriptions', async ({page}, info) => {
  for (const viewport of [{width:390,height:844},{width:768,height:1024}]) {
    await page.setViewportSize(viewport);
    await page.goto('/editor/');
    await expect(page.locator('#overview-description')).toBeVisible();
    await page.locator('#overview-description').fill('Описание проекта. '.repeat(40));
    const layout = await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,field:document.querySelector('#overview-description').getBoundingClientRect().toJSON()}));
    expect(layout.scroll).toBeLessThanOrEqual(layout.width);
    expect(layout.field.left).toBeGreaterThanOrEqual(0);
    expect(layout.field.right).toBeLessThanOrEqual(layout.width+1);
    await page.screenshot({path:info.outputPath(`editor-${viewport.width}.png`),fullPage:true});
  }
});

test('Viewer keeps long guest content inside scrollable mobile cards', async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/viewer/');
  await page.locator('.object-hotspot').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#object-card')).toBeVisible();
  await page.locator('#object-card-title').evaluate(el=>{el.textContent='Архитектурный проект с длинным названием для проверки переноса строки';});
  await page.locator('#object-card-body').evaluate(el=>{el.textContent='Подробное описание объекта для проверки прокрутки карточки и отсутствия горизонтального переполнения. '.repeat(80);});
  const card = await page.locator('.object-card-content').evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,height:el.clientHeight,scrollHeight:el.scrollHeight,viewport:innerHeight}));
  expect(card.scrollWidth).toBeLessThanOrEqual(card.width+1);
  expect(card.height).toBeLessThanOrEqual(card.viewport);
  expect(card.scrollHeight).toBeGreaterThan(card.height);
  await page.screenshot({path:info.outputPath('viewer-long-mobile-card.png'),fullPage:true});
});

test('Viewer exposes and opens overview objects by touch', async ({browser}, info) => {
  const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const touchPage = await context.newPage();
  try {
    await touchPage.goto('/viewer/');
    const hotspot = touchPage.locator('.object-hotspot').first();
    await expect(hotspot).toBeVisible();
    const appearance = await hotspot.evaluate(el=>({border:getComputedStyle(el).borderTopWidth,label:getComputedStyle(el,'::after').content}));
    expect(appearance.label).not.toBe('none');
    expect(appearance.label).not.toBe('none');
    await touchPage.screenshot({path:info.outputPath('viewer-touch-overview.png')});
    const box = await hotspot.boundingBox();
    const x = Math.max(2,Math.min(388,box.x+box.width/2));
    const y = Math.max(2,Math.min(842,box.y+box.height/2));
    await touchPage.touchscreen.tap(x,y);
    await expect(touchPage.locator('#object-card')).toBeVisible();
    await expect(touchPage.locator('#object-card-title')).toContainText('Главное здание');
  } finally {
    await context.close();
  }
});
