
(() => {
  const $ = (id) => document.getElementById(id);
  const clone = (value) => JSON.parse(JSON.stringify(value));

  const defaultProject = {
    schemaVersion: '1.0.0',
    id: 'new-tour',
    title: 'Новый 360°-тур',
    description: '',
    startSceneId: '',
    viewer: {
      showProjectTitle: true,
      showSceneList: true,
      showMap: true,
      showFullscreen: true,
      showHotspotLabels: true
    },
    maps: [],
    scenes: [],
    cards: [],
    overview: { title: "Осмотрите проект", description: "", frames: [] },
    objects: [],
    showrooms: []
  };

  let project = clone(defaultProject);
  let activeSceneId = null;
  let dirty = false;
  let editorViewer = null;
  let placingHotspot = false;

  const AUTOSAVE_KEY = '360-tour-editor-autosave-v2';
  let autosaveTimer = null;
  let saveQueue = Promise.resolve();
  let projectRevision = 0;
  let savedRevision = 0;
  let activeOverviewSceneId = null;
  let placingOverviewTransition = false;
  let placingOverviewMarker = false;
  let polygonPoints = [];
  let polygonClosed = false;
  let polygonEditFrame = null;
  let polygonEditObjectId = null;
  let polygonDrawingEnabled = false;
  let projectAssetBase = null;

  function openAutosaveDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('360-tour-editor', 3);
      req.onupgradeneeded = () => { const db=req.result; if(!db.objectStoreNames.contains('projects')) db.createObjectStore('projects'); if(!db.objectStoreNames.contains('backups')) db.createObjectStore('backups'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Хранилище занято другой вкладкой редактора'));
    });
  }
  function normalizeOverviewModel(input) {
    const pr=input;
    if(!Array.isArray(pr.overviewScenes) || !pr.overviewScenes.length){
      const legacy=pr.overview || {title:'Обзор проекта',description:'',frames:[]};
      pr.overviewScenes=[{id:'overview-main',name:legacy.title||'Обзор проекта',...clone(legacy),objects:clone(pr.objects||[]),transitions:[]}];
    }
    pr.overviewScenes.forEach((sc,i)=>{sc.id ||= `overview-${i+1}`;sc.name ||= sc.title||`Обзор ${i+1}`;sc.frames ||= [];if(!Array.isArray(sc.objects))sc.objects=(i===0&&!Object.prototype.hasOwnProperty.call(sc,'objects')?clone(pr.objects||[]):[]);if(!Array.isArray(sc.transitions))sc.transitions=(i===0&&!Object.prototype.hasOwnProperty.call(sc,'transitions')?clone(pr.overview?.transitions||[]):[]);if(!Array.isArray(sc.markers))sc.markers=(i===0&&!Object.prototype.hasOwnProperty.call(sc,'markers')?clone(pr.overview?.markers||[]):[]);});
    activeOverviewSceneId ||= pr.activeOverviewSceneId || pr.overviewScenes[0].id;
    let active=pr.overviewScenes.find(x=>x.id===activeOverviewSceneId) || pr.overviewScenes[0];
    activeOverviewSceneId=active.id; pr.activeOverviewSceneId=active.id;
    pr.overview=clone(active); pr.objects=pr.overview.objects;
    pr.showrooms ||= []; pr.scenes ||= [];
    pr.showrooms.forEach((sh,i)=>{sh.id ||= `showroom-${i+1}`;sh.title ||= `Шоурум ${i+1}`;sh.sceneIds ||= [];});
    pr.scenes.forEach(sc=>{const fromScene=Array.isArray(sc.showroomIds)?sc.showroomIds:[];const fromShowrooms=pr.showrooms.filter(sh=>(sh.sceneIds||[]).includes(sc.id)).map(sh=>sh.id);sc.showroomIds=[...new Set([...fromScene,...fromShowrooms])];});
    pr.showrooms.forEach(sh=>{if(!sh.startSceneId&&pr.startSceneId&&(sh.sceneIds||[]).includes(pr.startSceneId))sh.startSceneId=pr.startSceneId;sh.sceneIds=[...new Set([...(sh.sceneIds||[]),...pr.scenes.filter(sc=>(sc.showroomIds||[]).includes(sh.id)).map(sc=>sc.id)])];if(!sh.startSceneId||!sh.sceneIds.includes(sh.startSceneId))sh.startSceneId=sh.sceneIds[0]||'';});
    pr.overviewScenes.forEach(sc=>{if(!Array.isArray(sc.markers))sc.markers=[];});
    pr.schemaVersion='2.1.0';
    return pr;
  }
  function syncActiveOverview(){ if(!project.overviewScenes?.length)return; const active=project.overviewScenes.find(x=>x.id===activeOverviewSceneId); if(!active)return; const markers=clone(active.markers||[]), transitions=clone(active.transitions||[]); Object.assign(active,clone(project.overview)); active.id=activeOverviewSceneId; active.name=active.name||active.title||'Обзор'; active.objects=clone(project.objects||[]); active.markers=markers; active.transitions=transitions; project.activeOverviewSceneId=activeOverviewSceneId; project.overview=clone(active); }
  function validateProjectReferences(pr) {
    const errors = [];
    const uniqueIds = (items, label) => {
      const seen = new Set();
      (items || []).forEach((item, index) => {
        if (!item?.id) errors.push(`${label}[${index}]: отсутствует ID`);
        else if (seen.has(item.id)) errors.push(`${label}: повторяется ID «${item.id}»`);
        else seen.add(item.id);
      });
      return seen;
    };
    if (!Array.isArray(pr.scenes) || !pr.scenes.length) errors.push('В проекте должна быть хотя бы одна панорама');
    const sceneIds = uniqueIds(pr.scenes, 'Панорамы');
    const mapIds = uniqueIds(pr.maps, 'Карты');
    const cardIds = uniqueIds(pr.cards, 'Карточки');
    const showroomIds = uniqueIds(pr.showrooms, 'Шоурумы');
    const overviewIds = uniqueIds(pr.overviewScenes, 'Обзорные сцены');
    const objectIds = new Set(); (pr.overviewScenes||[]).forEach(o=> (o.objects||[]).forEach(x=>{if(objectIds.has(x.id))errors.push(`Объект обзора: повторяется ID «${x.id}»`);objectIds.add(x.id);}));
    if (pr.startSceneId && !sceneIds.has(pr.startSceneId)) errors.push(`Стартовая панорама «${pr.startSceneId}» не существует`);
    if (pr.activeOverviewSceneId && !overviewIds.has(pr.activeOverviewSceneId)) errors.push(`Активная обзорная сцена «${pr.activeOverviewSceneId}» не существует`);
    (pr.scenes || []).forEach(scene => {
      if(!scene.panorama && !scene.multires) errors.push(`Панорама «${scene.id}»: не выбрано изображение или multires-источник`);
      if(scene.multires && (!scene.multires.basePath || !scene.multires.path)) errors.push(`Панорама «${scene.id}»: для multires укажите путь к папке и шаблон тайлов`);
      if (scene.mapPosition?.mapId && !mapIds.has(scene.mapPosition.mapId)) errors.push(`Панорама «${scene.id}»: карта «${scene.mapPosition.mapId}» не существует`);
      (scene.hotspots || []).forEach(h => {
        if (!['scene', 'info'].includes(h.type)) errors.push(`Маркер «${h.id}»: неизвестный тип «${h.type}»`);
        if (h.type === 'scene' && !h.targetSceneId) errors.push(`Маркер «${h.id}»: не выбрана целевая панорама`);
        if (h.type === 'scene' && h.targetSceneId && !sceneIds.has(h.targetSceneId)) errors.push(`Маркер «${h.id}»: целевая панорама «${h.targetSceneId}» не существует`);
        if (h.type === 'info' && !h.cardId) errors.push(`Маркер «${h.id}»: не выбрана информационная карточка`);
        if (h.type === 'info' && h.cardId && !cardIds.has(h.cardId)) errors.push(`Маркер «${h.id}»: карточка «${h.cardId}» не существует`);
      });
    });
    (pr.showrooms || []).forEach(sh => {
      (sh.sceneIds || []).forEach(id => { if (!sceneIds.has(id)) errors.push(`Шоурум «${sh.id}»: панорама «${id}» не существует`); });
      if (sh.startSceneId && !(sh.sceneIds || []).includes(sh.startSceneId)) errors.push(`Шоурум «${sh.id}»: стартовая панорама не входит в его список сцен`);
    });
    (pr.overviewScenes || []).forEach(overview => {
      if (overview.startFrame != null && overview.frames?.length && overview.startFrame >= overview.frames.length) errors.push(`Обзор «${overview.name || overview.id}»: стартовый кадр выходит за пределы последовательности`);
      (overview.transitions || []).forEach(tr => { if (!overviewIds.has(tr.targetSceneId)) errors.push(`Переход «${tr.id}»: обзорная сцена «${tr.targetSceneId}» не существует`); });
      uniqueIds(overview.markers, `Маркеры обзора «${overview.name || overview.id}»`);
      (overview.markers || []).forEach(m=>{
        if(m.disabled)return;
        if(!['showroom','overview','panorama','object','card'].includes(m.targetType))errors.push(`Маркер «${m.id}»: неизвестный тип назначения`);
        const set=m.targetType==='showroom'?showroomIds:m.targetType==='overview'?overviewIds:m.targetType==='panorama'?sceneIds:m.targetType==='card'?cardIds:new Set((overview.objects||[]).map(o=>o.id));
        if(!m.targetId)errors.push(`Маркер «${m.id}»: не выбрана цель перехода`);
        else if(!set.has(m.targetId))errors.push(`Маркер «${m.id}»: цель «${m.targetId}» не найдена`);
        if(!Number.isFinite(m.x)||!Number.isFinite(m.y)||m.x<0||m.x>1||m.y<0||m.y>1)errors.push(`Маркер «${m.id}»: координаты должны быть в диапазоне 0–1`);
        if(m.targetType==='panorama'&&m.targetShowroomId){const room=(pr.showrooms||[]).find(sh=>sh.id===m.targetShowroomId);if(!room||!(room.sceneIds||[]).includes(m.targetId))errors.push(`Маркер «${m.id}»: выбранный шоурум не содержит эту панораму`);}
      });
      uniqueIds(overview.objects, `Объекты обзора «${overview.name || overview.id}»`);
      (overview.objects || []).forEach(obj => {
        if (obj.showroomId && !showroomIds.has(obj.showroomId)) errors.push(`Объект «${obj.id}»: шоурум «${obj.showroomId}» не существует`);
        if (obj.polygon?.closed && (obj.polygon.points || []).length < 3) errors.push(`Объект «${obj.id}»: замкнутый контур должен содержать минимум 3 точки`);
        (obj.polygon?.points || []).forEach((point, index) => {
          if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) errors.push(`Объект «${obj.id}»: координаты точки ${index + 1} должны быть в диапазоне 0–1`);
        });
      });
    });
    return errors;
  }
  async function saveAutosave() {
    syncActiveOverview();
    try{const rough=JSON.stringify(project).length;const mb=rough/1024/1024;if(mb>80)console.warn(`Проект содержит около ${mb.toFixed(1)} МБ JSON-данных; IndexedDB может отказать в сохранении.`);}catch{}
    const revision = projectRevision;
    const snapshot = clone(project);
    const referenceIssues = validateProjectReferences(snapshot);
    if(referenceIssues.length) console.warn('Project reference diagnostics on save:', referenceIssues);
    const approximateMB=JSON.stringify(snapshot).length/1024/1024;
    const key = `project:${snapshot.id || 'untitled'}`;
    saveQueue = saveQueue.catch(() => {}).then(async () => {
      const db = await openAutosaveDB();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('projects', 'readwrite');
          tx.objectStore('projects').put({ savedAt: new Date().toISOString(), revision, project: snapshot }, key);
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error || new Error('Ошибка записи IndexedDB'));
          tx.onabort = () => reject(tx.error || new Error('Транзакция сохранения отменена'));
        });
        const backupKeys=await new Promise((resolve,reject)=>{const tx=db.transaction('backups','readonly'),req=tx.objectStore('backups').getAllKeys();req.onsuccess=()=>resolve(req.result.filter(k=>String(k).startsWith(`backup:${snapshot.id}:`)));req.onerror=()=>reject(req.error);});
        const newest=backupKeys.reduce((m,k)=>Math.max(m,Number(String(k).split(':').at(-1))||0),0);
        if(!newest||Date.now()-newest>5*60*1000){await new Promise((resolve,reject)=>{const tx=db.transaction('backups','readwrite'),store=tx.objectStore('backups');store.put({savedAt:new Date().toISOString(),project:snapshot},`backup:${snapshot.id}:${Date.now()}`);backupKeys.sort((a,b)=>(Number(String(b).split(':').at(-1))||0)-(Number(String(a).split(':').at(-1))||0)).slice(4).forEach(k=>store.delete(k));tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
      } finally { db.close(); }
      if (project.id === snapshot.id) {
        savedRevision = Math.max(savedRevision, revision);
        try { localStorage.setItem('360-tour-last-project-id', String(snapshot.id || 'untitled')); } catch {}
      }
      if (project.id === snapshot.id && savedRevision >= projectRevision) {
        dirty = false;
        $('save-status').textContent = (approximateMB>80 ? `✓ Сохранено · проект ~${approximateMB.toFixed(1)} МБ; рекомендуется вынести тяжёлые медиа в отдельные файлы` : `✓ Сохранено локально · ~${approximateMB.toFixed(1)} МБ`) + (referenceIssues.length ? ` · ⚠ ${referenceIssues.length} проблем связей — откройте диагностику` : '');
        if(navigator.storage?.estimate){navigator.storage.estimate().then(q=>{const free=(q.quota||0)-(q.usage||0);if(free<approximateMB*1024*1024*1.5)$('save-status').textContent+=' · мало свободной квоты хранилища';}).catch(()=>{});}
      } else if (project.id === snapshot.id) {
        $('save-status').textContent = 'Изменения обновились — сохраняю…';
      }
    });
    return saveQueue;
  }
  function setDirty() {
    dirty = true;
    projectRevision++;
    $('save-status').textContent = 'Изменения ожидают сохранения…';
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => saveAutosave().catch(error => {
      $('save-status').textContent = 'Ошибка автосохранения: ' + error.message + ' · скачайте JSON';
      console.error('Autosave failed', error);
    }), 500);
  }
  async function restoreAutosave() {
    try {
      const db = await openAutosaveDB();
      let saved;
      try {
        let preferredId = project.id;
        try { preferredId = localStorage.getItem('360-tour-last-project-id') || preferredId; } catch {}
        const read = key => new Promise((resolve, reject) => {
          const tx = db.transaction('projects', 'readonly');
          const req = tx.objectStore('projects').get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        saved = await read(`project:${preferredId}`);
        if (!saved && preferredId !== project.id) saved = await read(`project:${project.id || 'untitled'}`);
        if (!saved) saved = await read('360-tour-editor-autosave-v1');
      } finally { db.close(); }
      if (!saved) {
        try {
          const legacy = localStorage.getItem('360-tour-editor-autosave-v1');
          if (legacy) saved = JSON.parse(legacy);
        } catch {}
      }
      if (!saved?.project || !Array.isArray(saved.project.scenes)) return false;
      // Never restore a legacy global record over a different named project.
      let rememberedId = project.id;
      try { rememberedId = localStorage.getItem('360-tour-last-project-id') || rememberedId; } catch {}
      if (saved.project.id !== project.id && saved.project.id !== rememberedId) return false;
      project = saved.project;
      project.maps ||= []; project.cards ||= []; project.viewer ||= {}; project.objects ||= []; project.showrooms ||= [];
      activeOverviewSceneId = project.activeOverviewSceneId || null;
      normalizeOverviewModel(project);
      activeSceneId = project.startSceneId || project.scenes[0]?.id || null;
      projectAssetBase = project.id === 'demo-tour' ? demoProjectUrl : new URL(`../projects/${safeId(project.id)}/project.json`, location.href);
      dirty = false;
      projectRevision = saved.revision || 0;
      savedRevision = projectRevision;
      $('save-status').textContent = '✓ Восстановлена локальная версия проекта';
      return true;
    } catch (error) {
      console.warn('Autosave restore failed', error);
      $('save-status').textContent = 'Не удалось восстановить автосохранение: ' + error.message;
      return false;
    }
  }

  const demoProjectUrl = new URL(
    '../projects/demo-tour/project.json',
    location.href
  );

  function resolveProjectAsset(path) {
    if (!path) return '';
    const value = String(path).trim();
    if (/^(data:|blob:|https?:|file:)/i.test(value)) return value;
    const base = projectAssetBase || new URL('../', location.href);
    try { return new URL(value, base).href; }
    catch { return value; }
  }

  function updateViewerPreviewLink() {
    const link = $('open-viewer-preview');
    if (!link) return;
    const url = new URL('../viewer/', location.href);
    url.searchParams.set('projectId', String(project.id || 'untitled'));
    link.href = url.href;
  }

  async function openViewerPreview(event) {
    event?.preventDefault();
    try {
      clearTimeout(autosaveTimer);
      await saveAutosave();
      updateViewerPreviewLink();
      location.href = $('open-viewer-preview')?.href || '../viewer/';
    } catch (error) {
      $('save-status').textContent = 'Не удалось подготовить просмотр: ' + error.message;
      alert('Не удалось сохранить проект перед открытием Viewer. ' + error.message);
    }
  }


  const scene = () =>
    project.scenes.find(
      (item) => item.id === activeSceneId
    ) || null;

  const safeId = (value) =>
    String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') ||
    `item-${Date.now()}`;

  // Keep uploaded image bytes intact. Re-encoding through canvas caused visible
  // JPEG artifacts and could downscale high-resolution source frames.
  const readImage = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
  const readVideoFile = async (file) => {
    const data = await readImage(file);
    const ext = String(file.name||'').split('.').pop().toLowerCase();
    const fallback = ({mp4:'video/mp4',webm:'video/webm',ogg:'video/ogg'})[ext] || 'video/mp4';
    const mime = /^video\/(mp4|webm|ogg)$/i.test(file.type||'') ? file.type : fallback;
    return data.replace(/^data:[^;]+;base64,/i, `data:${mime};base64,`);
  };

  function renderImagePreview(host, src, alt = 'Предпросмотр изображения') {
    if (!host) return;
    host.replaceChildren();
    if (!src) return;
    const img = document.createElement('img');
    img.src = resolveProjectAsset(src);
    img.alt = alt;
    img.loading = 'lazy';
    img.onerror = () => {
      img.remove();
      const note = document.createElement('small');
      note.className = 'preview-error';
      note.textContent = `Не удалось загрузить изображение: ${String(src).slice(0, 100)}`;
      host.append(note);
    };
    host.append(img);
  }

  function assetLabel(src) {
    if (!src) return 'Файл не выбран';
    if (src.startsWith('data:')) return 'Изображение встроено в проект';
    return src.split('/').pop();
  }

  function switchTab(name) {
    document.querySelectorAll('.main-nav .tab').forEach(tab=>tab.classList.toggle('active',tab.dataset.tab===name));
    ['project','overview','scene'].forEach(tab=>{ $(`tab-${tab}`).hidden=tab!==name; });
    $('tab-hotspots').hidden=name!=='scene';
    const panel=$(`tab-${name}`);if(panel)panel.scrollIntoView({behavior:'smooth',block:'start'});
    if(name==='scene')requestAnimationFrame(()=>{try{editorViewer?.resize?.();}catch{}});
  }
  function renderProjectTree(){
    const host=$('project-tree');if(!host)return;host.replaceChildren();
    const group=(label,items,kind)=>{const section=document.createElement('section');section.className='project-tree-group';const h=document.createElement('strong');h.textContent=`${label} (${items.length})`;section.append(h);items.forEach((item,i)=>{const b=document.createElement('button');b.type='button';b.className='project-tree-item';b.textContent=item.title||item.name||item.id||`${label} ${i+1}`;b.addEventListener('click',()=>{if(kind==='scene'){activeSceneId=item.id;switchTab('scene');renderSceneList();renderScene();renderHotspots();}else if(kind==='overview'){syncActiveOverview();activeOverviewSceneId=item.id;project.overview=clone(item);project.objects=clone(item.objects||[]);switchTab('overview');renderOverviewEditor();renderOverviewSceneManager();}else if(kind==='object'){const os=$('polygon-object-select');switchTab('overview');renderOverviewEditor();renderOverviewSceneManager();if(os){os.value=item.id;drawPolygonEditor();}}else if(kind==='card'){switchTab('scene');renderCards();$('cards-list')?.scrollIntoView({behavior:'smooth',block:'center'});}else if(kind==='showroom'){switchTab('scene');$('showrooms-list')?.scrollIntoView({behavior:'smooth',block:'center'});}else if(kind==='map'){switchTab('project');document.querySelector(`[data-map-id="${item.id}"]`)?.scrollIntoView({behavior:'smooth',block:'center'});}});section.append(b);});host.append(section);};
    group('Обзорные сцены',project.overviewScenes||[],'overview');group('Объекты',(project.overviewScenes||[]).flatMap(x=>x.objects||[]),'object');group('Шоурумы',project.showrooms||[],'showroom');group('Панорамы',project.scenes||[],'scene');group('Карточки',project.cards||[],'card');group('Планы',project.maps||[],'map');
  }
  function scanMedia(){const found=[];const keys=new Set(['panorama','image','video']);function walk(o,path='project'){if(Array.isArray(o)){o.forEach((v,i)=>{if(typeof v==='string'&&['frames','gallery'].includes(path.split('.').at(-1)))found.push({path:`${path}[${i}]`,value:v});else walk(v,`${path}[${i}]`);});return;}if(!o||typeof o!=='object')return;for(const [k,v] of Object.entries(o)){if((keys.has(k)||k==='frames'||k==='gallery')&&typeof v==='string'&&v)found.push({path:`${path}.${k}`,value:v});else walk(v,`${path}.${k}`);}}walk(project);return found;}
  function runProjectAudit(){syncActiveOverview();const errors=validateProjectReferences(project),media=scanMedia(),data=media.filter(x=>x.value.startsWith('data:')).length,external=media.filter(x=>/^https?:/.test(x.value)).length,relative=media.length-data-external;const unused=[];(project.scenes||[]).forEach(s=>{if(!(project.showrooms||[]).some(sh=>(sh.sceneIds||[]).includes(s.id)))unused.push(`Панорама «${s.title||s.id}» не назначена ни одному шоуруму`);});(project.maps||[]).forEach(m=>{if(!(project.scenes||[]).some(s=>s.mapPosition?.mapId===m.id))unused.push(`Карта «${m.title||m.id}» нигде не используется`);});const host=$('project-audit-results');host.replaceChildren();const summary=document.createElement('p');summary.textContent=`Ошибок связей: ${errors.length} · Медиа: ${media.length} (встроено: ${data}, URL: ${external}, относительных: ${relative}) · Неиспользуемых сущностей: ${unused.length} · JSON: ${(JSON.stringify(project).length/1024/1024).toFixed(2)} МБ`;host.append(summary);[...errors.map(x=>'ОШИБКА: '+x),...unused.map(x=>'ПРЕДУПРЕЖДЕНИЕ: '+x)].forEach(x=>{const row=document.createElement('div');row.className='audit-line';row.textContent=x;host.append(row);});if(!errors.length&&!unused.length){const ok=document.createElement('p');ok.textContent='Критичных проблем и неиспользуемых сущностей не обнаружено.';host.append(ok);}return errors;}
  function renderMediaLibrary(){const host=$('media-library-list');if(!host)return;host.replaceChildren();const media=scanMedia();if(!media.length){host.textContent='Медиафайлы не найдены.';return;}const groups=new Map();media.forEach(x=>groups.set(x.value,(groups.get(x.value)||0)+1));[...groups.entries()].forEach(([value,count])=>{const row=document.createElement('div');row.className='media-library-row';const label=document.createElement('span');const size=value.startsWith('data:')?Math.max(0,Math.round((value.length-30)*0.75/1024)):null;label.textContent=`${value.startsWith('data:')?'Встроенный файл':value} · использований: ${count}${size!==null?` · ~${size} КБ`:''}`;const copy=document.createElement('button');copy.type='button';copy.className='button secondary';copy.textContent='Копировать путь';copy.onclick=()=>navigator.clipboard?.writeText(value);row.append(label,copy);host.append(row);});}
  $('refresh-project-tree')?.addEventListener('click',renderProjectTree);
  $('run-project-audit')?.addEventListener('click',runProjectAudit);
  $('refresh-media-library')?.addEventListener('click',renderMediaLibrary);
  $('restore-last-backup')?.addEventListener('click',async()=>{if(!confirm('Восстановить последнюю резервную копию? Текущие несохранённые изменения будут заменены.'))return;try{const db=await openAutosaveDB();let saved;try{saved=await new Promise((resolve,reject)=>{const tx=db.transaction('backups','readonly'),req=tx.objectStore('backups').getAll();req.onsuccess=()=>resolve(req.result.filter(x=>x.project?.id===project.id).sort((a,b)=>String(b.savedAt).localeCompare(String(a.savedAt)))[0]||null);req.onerror=()=>reject(req.error);});}finally{db.close();}if(!saved)throw new Error('Резервная копия для этого проекта не найдена.');project=saved.project;activeOverviewSceneId=project.activeOverviewSceneId||project.overviewScenes?.[0]?.id||null;normalizeOverviewModel(project);activeSceneId=project.startSceneId||project.scenes[0]?.id||null;setDirty();renderAll();alert(`Восстановлена копия от ${new Date(saved.savedAt).toLocaleString()}.`);}catch(e){alert('Не удалось восстановить резервную копию: '+e.message);}});

  function renderAll() {
    renderProject();
    renderOverviewEditor();
    renderSceneList();
    renderShowrooms();
    renderScene();
    renderMaps();
    renderHotspots();
    renderCards();
    renderProjectTree();
    renderMediaLibrary();
  }

  function renderProject() {
    $('page-title').textContent =
      project.title || 'Без названия';

    $('project-title').value = project.title || '';
    $('project-description').value =
      project.description || '';
    $('project-id').value = project.id || '';

    $('start-scene').replaceChildren();

    project.scenes.forEach((item) => {
      const option = new Option(
        item.title || item.id,
        item.id
      );
      $('start-scene').add(option);
    });

    $('start-scene').value =
      project.startSceneId ||
      project.scenes[0]?.id ||
      '';

    const v = project.viewer || {};

    $('show-title').checked =
      v.showProjectTitle !== false;
    $('show-scenes').checked =
      v.showSceneList !== false;
    $('show-map').checked =
      v.showMap !== false;
    $('show-fullscreen').checked =
      v.showFullscreen !== false;
    $('show-labels').checked =
      v.showHotspotLabels !== false;
  }

  function renderOverviewEditor() {
    project.overview ||= { title: 'Осмотрите проект', description: '', frames: [], startFrame: 0 };
    project.objects ||= [];
    project.showrooms ||= [];
    $('overview-title').value = project.overview.title || '';
    $('overview-description').value = project.overview.description || '';
    $('overview-interval').value = project.overview.dragSensitivityPx || 80;
    $('overview-frames').value = (project.overview.frames || []).join('\n');
    const framePreviewHost = $('overview-frame-previews');
    framePreviewHost.replaceChildren();
    (project.overview.frames || []).forEach((src, i) => { const tile=document.createElement('div');tile.className='media-preview-tile';const img=document.createElement('img');img.src=resolveProjectAsset(src);img.alt=`Кадр ${i+1}`;img.onerror=()=>{img.alt='Кадр не найден';img.classList.add('image-load-error')};const caption=document.createElement('small');caption.textContent=`Кадр ${String(i+1).padStart(2,'0')}`;tile.append(img,caption);framePreviewHost.append(tile); });
    $('overview-frame-count').textContent = project.overview.frames?.length ? `Кадров в проекте: ${project.overview.frames.length}` : 'Файлы не выбраны';
    const list = $('overview-objects');
    list.replaceChildren();
    const emptyObjects = document.querySelector('.empty-hint');
    if (emptyObjects) emptyObjects.hidden = project.objects.length > 0;
    project.objects.forEach((obj, index) => {
      const card = document.createElement('div');
      card.className = 'card-editor';
      const title = document.createElement('input'); title.value = obj.title || ''; title.placeholder = 'Название объекта';
      const label = document.createElement('input'); label.value = obj.label || ''; label.placeholder = 'Подпись на сцене';
      const body = document.createElement('textarea'); body.value = obj.body || ''; body.rows = 3; body.placeholder = 'Описание объекта';
      const image = document.createElement('input'); image.value = obj.image || ''; image.placeholder = 'Путь к изображению карточки';
      const imagePicker = document.createElement('input'); imagePicker.type = 'file'; imagePicker.accept = 'image/*'; imagePicker.hidden = true;
      const imageButton = document.createElement('button'); imageButton.type='button'; imageButton.className='button secondary'; imageButton.textContent='Выбрать изображение'; imageButton.addEventListener('click',()=>imagePicker.click());
      const imagePreview = document.createElement('div'); imagePreview.className='single-preview'; renderImagePreview(imagePreview,obj.image,'Изображение карточки');
      imagePicker.addEventListener('change',async()=>{const file=imagePicker.files?.[0];if(!file)return;obj.image=await readImage(file);image.value='Изображение выбрано';renderImagePreview(imagePreview,obj.image);setDirty();});
      const showroom = document.createElement('select');
      showroom.add(new Option('Без шоурума', ''));
      project.showrooms.forEach(sh => showroom.add(new Option(sh.title || sh.id, sh.id)));
      showroom.value = obj.showroomId || '';
      const area = document.createElement('div'); area.className = 'form-grid';
      const fields = [['X', 'x'], ['Y', 'y'], ['Ширина', 'w'], ['Высота', 'h']];
      const inputs = {};
      fields.forEach(([caption,key]) => { const wrap=document.createElement('label'); wrap.className='field'; wrap.textContent=caption; const inp=document.createElement('input'); inp.type='number'; inp.min='0'; inp.max='1'; inp.step='0.01'; inp.value=obj.hitArea?.[key] ?? ({x:.35,y:.3,w:.3,h:.4}[key]); wrap.append(inp); area.append(wrap); inputs[key]=inp; });
      const head = document.createElement('div'); head.className='card-heading'; const h=document.createElement('strong'); h.textContent=`Объект ${index+1}`; const del=document.createElement('button'); del.className='button danger'; del.textContent='Удалить'; del.addEventListener('click',()=>{project.objects.splice(index,1);setDirty();renderOverviewEditor();}); head.append(h,del);
      const grid=document.createElement('div'); grid.className='form-grid';
      const addField=(caption,el)=>{const w=document.createElement('label');w.className='field full';w.textContent=caption;w.append(el);grid.append(w);};
      addField('Название',title); addField('Подпись на обзорной сцене',label); addField('Карточка / описание',body); addField('Изображение карточки',image); const imageTools=document.createElement('div'); imageTools.className='file-picker-row'; imageTools.append(imageButton,imagePicker); addField('Файл изображения',imageTools); card.append(imagePreview);
      obj.gallery ||= []; const galleryPicker=document.createElement('input');galleryPicker.type='file';galleryPicker.accept='image/*';galleryPicker.multiple=true;galleryPicker.hidden=true;const galleryButton=document.createElement('button');galleryButton.type='button';galleryButton.className='button secondary';galleryButton.textContent='＋ Добавить изображения в карусель';galleryButton.onclick=()=>galleryPicker.click();const galleryPreview=document.createElement('div');galleryPreview.className='media-preview-grid';const renderGallery=()=>{galleryPreview.replaceChildren();obj.gallery.forEach((src,gi)=>{const tile=document.createElement('div');tile.className='media-preview-tile';const im=document.createElement('img');im.src=resolveProjectAsset(src);im.onerror=()=>{im.alt='Изображение недоступно';im.classList.add('image-load-error');};const rm=document.createElement('button');rm.type='button';rm.className='button danger';rm.textContent='Удалить';rm.onclick=()=>{obj.gallery.splice(gi,1);renderGallery();setDirty()};tile.append(im,rm);galleryPreview.append(tile)});};galleryPicker.onchange=async()=>{for(const f of [...(galleryPicker.files||[])]){try{obj.gallery.push(await readImage(f))}catch(err){console.error(err)}}renderGallery();setDirty();};addField('Галерея карточки',galleryButton);card.append(galleryPicker,galleryPreview);renderGallery();addField('Связанный шоурум',showroom);
      const video=document.createElement('input');video.type='url';video.placeholder='YouTube, Vimeo или прямая ссылка MP4/WebM';video.value=obj.video&&!obj.video.startsWith('data:')?obj.video:'';video.addEventListener('change',()=>{obj.video=video.value.trim();setDirty();});const videoFile=document.createElement('input');videoFile.type='file';videoFile.accept='video/mp4,video/webm,video/ogg';videoFile.addEventListener('change',async()=>{const f=videoFile.files?.[0];if(!f)return;if(f.size>80*1024*1024){alert('Файл больше 80 МБ. Для больших видео используйте внешнюю ссылку на MP4/WebM или видеохостинг.');return;}try{obj.video=await readVideoFile(f);video.value='';setDirty();alert('Видео добавлено в проект. Учтите, что оно увеличивает размер JSON и локального хранилища.');}catch(e){alert('Не удалось прочитать видео: '+e.message);}});addField('Видео карточки — URL или файл до 80 МБ',video);addField('Загрузить видеофайл',videoFile);
      const link=document.createElement('input');link.type='url';link.placeholder='https://example.com';link.value=obj.link||'';link.addEventListener('change',()=>{obj.link=link.value.trim();setDirty();});addField('Внешняя ссылка (необязательно)',link);
      const linkLabel=document.createElement('input');linkLabel.placeholder='Подробнее';linkLabel.value=obj.linkLabel||'Подробнее';linkLabel.addEventListener('input',()=>{obj.linkLabel=linkLabel.value;setDirty();});addField('Подпись ссылки',linkLabel);
      const modulesHost=document.createElement('div'); modulesHost.className='object-modules-editor';
      const modulesTitle=document.createElement('strong'); modulesTitle.textContent='Информационные блоки карточки'; modulesHost.append(modulesTitle);
      obj.modules ||= [];
      const renderModules=()=>{modulesHost.querySelectorAll('.module-row').forEach(n=>n.remove());obj.modules.forEach((m,mi)=>{const row=document.createElement('div');row.className='module-row';const type=document.createElement('select');[['text','Текст'],['area','Площадь'],['infrastructure','Инфраструктура'],['facts','Характеристики']].forEach(([v,t])=>type.add(new Option(t,v)));type.value=m.type||'text';const heading=document.createElement('input');heading.placeholder='Заголовок блока';heading.value=m.title||'';const value=document.createElement('textarea');value.placeholder='Содержание';value.value=m.value||'';const del=document.createElement('button');del.type='button';del.className='button danger';del.textContent='Удалить';type.onchange=()=>{m.type=type.value;setDirty()};heading.oninput=()=>{m.title=heading.value;setDirty()};value.oninput=()=>{m.value=value.value;setDirty()};del.onclick=()=>{obj.modules.splice(mi,1);renderModules();setDirty()};row.append(type,heading,value,del);modulesHost.append(row);});};
      const addModule=document.createElement('button');addModule.type='button';addModule.className='button secondary';addModule.textContent='＋ Добавить блок';addModule.onclick=()=>{obj.modules.push({id:`module-${Date.now()}`,type:'text',title:'Новый блок',value:''});renderModules();setDirty()};modulesHost.append(addModule);renderModules();
      card.append(head,grid,area,modulesHost); list.append(card);
      const update=()=>{obj.title=title.value;obj.label=label.value;obj.body=body.value;if(image.value !== 'Изображение выбрано') obj.image=image.value;obj.showroomId=showroom.value;obj.hitArea={};fields.forEach(([,key])=>obj.hitArea[key]=Math.max(0,Math.min(1,Number(inputs[key].value)||0)));setDirty();};
      [title,label,body,image,showroom,...Object.values(inputs)].forEach(el=>el.addEventListener('change',update));
    });
    renderOverviewSceneManager();
  }

  function markerPositionAtFrame(marker,frameIndex){const keys=[...(marker?.keyframes||[])].filter(k=>Number.isFinite(k.frameIndex)&&Number.isFinite(k.x)&&Number.isFinite(k.y)).sort((a,b)=>a.frameIndex-b.frameIndex);if(!keys.length)return{x:Number(marker?.x)||0,y:Number(marker?.y)||0};const exact=keys.find(k=>k.frameIndex===frameIndex);if(exact)return{x:exact.x,y:exact.y};const before=[...keys].reverse().find(k=>k.frameIndex<frameIndex),after=keys.find(k=>k.frameIndex>frameIndex);if(!before)return{x:keys[0].x,y:keys[0].y};if(!after)return{x:keys[keys.length-1].x,y:keys[keys.length-1].y};const t=(frameIndex-before.frameIndex)/(after.frameIndex-before.frameIndex);return{x:before.x+(after.x-before.x)*t,y:before.y+(after.y-before.y)*t};}
  function saveMarkerKeyframe(marker,frameIndex){const pos=markerPositionAtFrame(marker,frameIndex);marker.keyframes ||= [];const key={frameIndex,x:pos.x,y:pos.y};const i=marker.keyframes.findIndex(k=>k.frameIndex===frameIndex);if(i>=0)marker.keyframes[i]=key;else marker.keyframes.push(key);marker.keyframes.sort((a,b)=>a.frameIndex-b.frameIndex);marker.x=pos.x;marker.y=pos.y;}
  function renderOverviewSceneManager(){
    const select=$('overview-scene-select'); if(!select)return; select.replaceChildren();
    project.overviewScenes ||= []; project.overviewScenes.forEach(sc=>select.add(new Option(sc.name||sc.title||sc.id,sc.id)));
    select.value=activeOverviewSceneId;
    const target=$('overview-target-scene');target.replaceChildren();project.overviewScenes.filter(x=>x.id!==activeOverviewSceneId).forEach(sc=>target.add(new Option(sc.name||sc.title,sc.id)));
    const list=$('overview-transition-list');list.replaceChildren();const active=project.overviewScenes.find(x=>x.id===activeOverviewSceneId);
    (active?.transitions||[]).forEach((tr,i)=>{const row=document.createElement('div');row.className='card-editor';const text=document.createElement('span');text.textContent=`Маркер ${i+1}: ${tr.label||'Перейти'} → ${project.overviewScenes.find(x=>x.id===tr.targetSceneId)?.name||'неизвестная сцена'} (${Math.round(tr.x*100)}%, ${Math.round(tr.y*100)}%)`;const del=document.createElement('button');del.className='button danger';del.textContent='Удалить';del.onclick=()=>{active.transitions.splice(i,1);setDirty();renderOverviewSceneManager();};row.append(text,del);list.append(row);});
    const markerHost=$('overview-marker-list');markerHost.replaceChildren();(active?.markers||[]).forEach((m,i)=>{
      const row=document.createElement('div');row.className='card-editor';
      const label=document.createElement('input');label.value=m.label||'';label.placeholder='Название маркера';label.oninput=()=>{m.label=label.value;setDirty();};
      const type=document.createElement('select');[['showroom','Шоурум'],['overview','Обзорная сцена'],['panorama','Отдельная панорама'],['object','Объект / карточка объекта'],['card','Информационная карточка']].forEach(([v,t])=>type.add(new Option(t,v)));type.value=m.targetType||'showroom';
      const target=document.createElement('select');const showroomTarget=document.createElement('select');showroomTarget.title='В каком шоуруме открыть панораму';
      const fill=()=>{target.replaceChildren();const arr=type.value==='showroom'?project.showrooms:type.value==='overview'?project.overviewScenes:type.value==='panorama'?project.scenes:type.value==='card'?project.cards:(active?.objects||[]);arr.forEach(x=>target.add(new Option(x.title||x.name||x.id,x.id)));target.value=m.targetId||arr[0]?.id||'';showroomTarget.replaceChildren();if(type.value==='panorama'){const rooms=project.showrooms.filter(sh=>(sh.sceneIds||[]).includes(target.value));rooms.forEach(sh=>showroomTarget.add(new Option(sh.title||sh.id,sh.id)));showroomTarget.value=m.targetShowroomId||rooms[0]?.id||'';showroomTarget.hidden=rooms.length<2; m.targetShowroomId=showroomTarget.value;}else showroomTarget.hidden=true;};
      type.onchange=()=>{m.targetType=type.value;delete m.targetShowroomId;fill();m.targetId=target.value;setDirty();};fill();target.onchange=()=>{m.targetId=target.value;fill();setDirty();};showroomTarget.onchange=()=>{m.targetShowroomId=showroomTarget.value;setDirty();};
      const capture=document.createElement('button');capture.className='button secondary';capture.type='button';capture.textContent='Зафиксировать на текущем кадре';capture.title='Сохранить положение маркера для выбранного кадра; между ключевыми кадрами положение будет плавно интерполироваться';capture.onclick=()=>{const fi=Math.max(0,(Number($('polygon-frame-index')?.value)||1)-1);saveMarkerKeyframe(m,fi);setDirty();drawPolygonEditor();renderOverviewSceneManager();};
      const del=document.createElement('button');del.className='button danger';del.textContent='Удалить';del.onclick=()=>{active.markers.splice(i,1);setDirty();renderOverviewSceneManager();};row.append(label,type,target,showroomTarget,capture,del);markerHost.append(row);
    });
    const os=$('polygon-object-select');const previousObjectId=os.value;os.replaceChildren();project.objects.forEach(o=>os.add(new Option(o.title||o.id,o.id)));if(project.objects.some(o=>o.id===previousObjectId))os.value=previousObjectId;drawPolygonEditor();
  }
  function polygonAtFrame(obj, frameIndex) {
    const base = obj?.polygon || {points:[],closed:false};
    const keys = [...(base.keyframes || [])].sort((a,b)=>a.frameIndex-b.frameIndex);
    if (!keys.length) return {points:clone(base.points||[]),closed:!!base.closed};
    const exact = keys.find(k=>k.frameIndex===frameIndex);
    if (exact) return {points:clone(exact.points||[]),closed:!!exact.closed};
    const before=[...keys].reverse().find(k=>k.frameIndex<frameIndex), after=keys.find(k=>k.frameIndex>frameIndex);
    if(!before) return {points:clone(keys[0].points||[]),closed:!!keys[0].closed};
    if(!after) return {points:clone(keys[keys.length-1].points||[]),closed:!!keys[keys.length-1].closed};
    const a=before.points||[], b=after.points||[];
    if(a.length!==b.length) return {points:clone((frameIndex-before.frameIndex)<= (after.frameIndex-frameIndex)?a:b),closed:!!before.closed};
    const t=(frameIndex-before.frameIndex)/(after.frameIndex-before.frameIndex);
    return {points:a.map((pt,i)=>({x:pt.x+(b[i].x-pt.x)*t,y:pt.y+(b[i].y-pt.y)*t})),closed:!!before.closed};
  }
  function savePolygonKeyframe(obj, frameIndex) {
    obj.polygon ||= {points:[],closed:false,keyframes:[]}; obj.polygon.keyframes ||= [];
    const key={frameIndex,points:clone(obj.polygon.points||[]),closed:!!obj.polygon.closed};
    const i=obj.polygon.keyframes.findIndex(k=>k.frameIndex===frameIndex);
    if(i>=0)obj.polygon.keyframes[i]=key;else obj.polygon.keyframes.push(key);
    obj.polygon.keyframes.sort((a,b)=>a.frameIndex-b.frameIndex);
  }
  function drawPolygonEditor() {
    const obj = project.objects.find(o => o.id === $('polygon-object-select')?.value);
    const img = $('overview-contour-image');
    const svg = $('overview-contour-svg');
    const stage = $('overview-contour-stage');
    if (!img || !svg || !stage) return;
    const activeOverview=project.overviewScenes?.find(sc=>sc.id===activeOverviewSceneId)||project.overview; const overviewFrames=activeOverview?.frames||project.overview.frames||[]; const frameCount=overviewFrames.length; const frameInput=$('polygon-frame-index'); if(frameInput){frameInput.max=Math.max(1,frameCount);if(!frameInput.value)frameInput.value='1';}
    const frameIndex=Math.max(0,Math.min(Math.max(0,frameCount-1),(Number(frameInput?.value)||1)-1)); if(frameInput)frameInput.value=String(frameIndex+1);
    const source = overviewFrames[frameIndex] || overviewFrames[0] || '';
    const resolved = source ? resolveProjectAsset(source) : '';
    if (source && img.getAttribute('src') !== resolved) img.src = resolved;
    if (!source) img.removeAttribute('src');
    svg.replaceChildren();
    const markerOverlay=$('overview-marker-overlay');
    if(markerOverlay){
      markerOverlay.replaceChildren();
      const active=project.overviewScenes?.find(sc=>sc.id===activeOverviewSceneId);
      [...(active?.transitions||[]).map(m=>({...m,_kind:'transition'})),...(active?.markers||[]).map(m=>({...m,_kind:'marker'}))].forEach(m=>{
        const pos=m._kind==='marker'?markerPositionAtFrame(m,frameIndex):m;
        const b=document.createElement('button');b.type='button';b.className='overview-editor-marker';b.textContent=m._kind==='transition'?'↗':'●';b.title=m.label||(m._kind==='transition'?'Переход':'Перетащите маркер, чтобы закрепить его на этом кадре');b.style.left=`${pos.x*100}%`;b.style.top=`${pos.y*100}%`;
        b.addEventListener('click',e=>e.stopPropagation());
        if(m._kind==='marker'){
          let moved=false;
          b.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();moved=false;b.setPointerCapture?.(e.pointerId);});
          b.addEventListener('pointermove',e=>{if(!b.hasPointerCapture?.(e.pointerId))return;const r=stage.getBoundingClientRect();const x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));if(Math.abs(x-pos.x)+Math.abs(y-pos.y)>.002)moved=true;b.style.left=`${x*100}%`;b.style.top=`${y*100}%`;b.dataset.x=String(x);b.dataset.y=String(y);});
          const finish=e=>{if(!b.hasPointerCapture?.(e.pointerId))return;b.releasePointerCapture?.(e.pointerId);if(!moved)return;const x=Number(b.dataset.x),y=Number(b.dataset.y);m.keyframes ||= [];const key={frameIndex,x,y};const ki=m.keyframes.findIndex(k=>k.frameIndex===frameIndex);if(ki>=0)m.keyframes[ki]=key;else m.keyframes.push(key);m.keyframes.sort((a,b)=>a.frameIndex-b.frameIndex);m.x=x;m.y=y;setDirty();};
          b.addEventListener('pointerup',finish);b.addEventListener('pointercancel',finish);
        }
        markerOverlay.append(b);
      });
    }
    if (!obj) return;
    obj.polygon ||= {points:[],closed:false}; if(polygonEditFrame!==frameIndex||polygonEditObjectId!==obj.id){const activePoly=polygonAtFrame(obj,frameIndex);obj.polygon.points=clone(activePoly.points);obj.polygon.closed=activePoly.closed;polygonEditFrame=frameIndex;polygonEditObjectId=obj.id;} const pts = obj.polygon.points || [];
    $('polygon-color').value = obj.outlineColor || '#b9e2d0';
    $('polygon-fill-color').value = obj.fillColor || obj.outlineColor || '#b9e2d0';
    $('polygon-opacity').value = obj.fillOpacity ?? 18;
    const keys=obj.polygon.keyframes||[]; const status=$('polygon-keyframe-status'); if(status)status.textContent=keys.length?`Ключевых контуров: ${keys.length}. Текущий кадр ${frameIndex+1}: контур рассчитывается автоматически между соседними ключами.`:'Ключевых контуров пока нет. Сохраните контур на первом кадре как первый ключевой кадр.';
    const updateShape = () => {
      const shape = svg.querySelector('polygon,polyline');
      if (shape) shape.setAttribute('points', pts.map(p => `${p.x*1000},${p.y*1000}`).join(' '));
      svg.querySelectorAll('circle').forEach((node, i) => {
        node.setAttribute('cx', pts[i].x * 1000);
        node.setAttribute('cy', pts[i].y * 1000);
      });
    };
    const addVertex = (pt, index) => {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', pt.x * 1000); c.setAttribute('cy', pt.y * 1000);
      c.setAttribute('r', '8'); c.setAttribute('fill', '#fff');
      c.setAttribute('stroke', '#174b37'); c.setAttribute('stroke-width', '3');
      c.style.pointerEvents = 'all'; c.style.cursor = 'move';
      c.addEventListener('pointerdown', e => {
        e.stopPropagation(); e.preventDefault();
        c.setPointerCapture?.(e.pointerId);
        const move = ev => {
          const r = img.getBoundingClientRect();
          pts[index] = { x: Math.max(0, Math.min(1, (ev.clientX-r.left)/r.width)), y: Math.max(0, Math.min(1, (ev.clientY-r.top)/r.height)) };
          updateShape();
        };
        let finished = false;
        const up = () => { if (finished) return; finished = true; c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('lostpointercapture', up); setDirty(); drawPolygonEditor(); };
        c.addEventListener('pointermove', move); c.addEventListener('pointerup', up, {once:true});
        c.addEventListener('lostpointercapture', up, {once:true});
      });
      c.addEventListener('dblclick', e => { e.stopPropagation(); pts.splice(index,1); if (pts.length < 3) obj.polygon.closed = false; setDirty(); drawPolygonEditor(); });
      svg.append(c);
    };
    if (pts.length) {
      const shape = document.createElementNS('http://www.w3.org/2000/svg', obj.polygon.closed ? 'polygon' : 'polyline');
      shape.setAttribute('points', pts.map(p => `${p.x*1000},${p.y*1000}`).join(' '));
      const color=obj.outlineColor||'#b9e2d0';
      const opacity=(Number(obj.fillOpacity??14)/100).toFixed(2);
      shape.setAttribute('fill', obj.polygon.closed ? (obj.fillColor||color) : 'none'); shape.setAttribute('fill-opacity', opacity);
      shape.setAttribute('stroke', color); shape.setAttribute('stroke-width', '4');
      shape.setAttribute('vector-effect', 'non-scaling-stroke'); shape.style.pointerEvents = 'none';
      svg.append(shape); pts.forEach(addVertex);
    }
    const fitStage = () => {
      if (img.naturalWidth && img.naturalHeight) stage.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
    };
    if (img.complete && img.naturalWidth) fitStage(); else img.onload = fitStage;
    img.onerror = () => { stage.style.aspectRatio = '16 / 9'; svg.replaceChildren(); };
  }

  $('add-overview-scene')?.addEventListener('click',()=>{syncActiveOverview();const id=`overview-${Date.now()}`;const sc={id,name:`Обзор ${project.overviewScenes.length+1}`,title:`Обзор ${project.overviewScenes.length+1}`,description:'',frames:[],dragSensitivityPx:80,startFrame:0,objects:[],transitions:[]};project.overviewScenes.push(sc);activeOverviewSceneId=id;project.overview=clone(sc);project.objects=[];setDirty();renderOverviewEditor();renderOverviewSceneManager();});
  $('overview-scene-select')?.addEventListener('change',()=>{syncActiveOverview();const sc=project.overviewScenes.find(x=>x.id===$('overview-scene-select').value);if(!sc)return;activeOverviewSceneId=sc.id;project.overview=clone(sc);project.objects=clone(sc.objects||[]);setDirty();renderOverviewEditor();renderOverviewSceneManager();});
  $('overview-up')?.addEventListener('click',()=>reorderOverview(-1));$('overview-down')?.addEventListener('click',()=>reorderOverview(1));
  function reorderOverview(delta){syncActiveOverview();const i=project.overviewScenes.findIndex(x=>x.id===activeOverviewSceneId),j=i+delta;if(i<0||j<0||j>=project.overviewScenes.length)return;[project.overviewScenes[i],project.overviewScenes[j]]=[project.overviewScenes[j],project.overviewScenes[i]];setDirty();renderOverviewSceneManager();}
  $('duplicate-overview-scene')?.addEventListener('click',()=>{syncActiveOverview();const src=project.overviewScenes.find(x=>x.id===activeOverviewSceneId);if(!src)return;const cp=clone(src);cp.id=`overview-${Date.now()}`;cp.name=`${src.name||'Обзор'} — копия`;cp.title=cp.name;cp.objects=(cp.objects||[]).map(o=>({...o,id:`object-${Date.now()}-${Math.random().toString(36).slice(2,6)}`}));cp.markers=(cp.markers||[]).map(m=>({...m,id:`marker-${Date.now()}-${Math.random().toString(36).slice(2,6)}`}));project.overviewScenes.splice(project.overviewScenes.indexOf(src)+1,0,cp);activeOverviewSceneId=cp.id;project.overview=clone(cp);project.objects=clone(cp.objects);setDirty();renderOverviewEditor();renderOverviewSceneManager();});
  $('delete-overview-scene')?.addEventListener('click',()=>{if(project.overviewScenes.length<=1){alert('Нельзя удалить последнюю обзорную сцену.');return;}const sc=project.overviewScenes.find(x=>x.id===activeOverviewSceneId);if(!sc||!confirm(`Удалить обзор «${sc.name||sc.id}»? Маркеры переходов на него будут отключены.`))return;project.overviewScenes=project.overviewScenes.filter(x=>x.id!==sc.id);project.overviewScenes.forEach(x=>{x.transitions=(x.transitions||[]).filter(t=>t.targetSceneId!==sc.id);});project.overviewScenes.forEach(x=>(x.markers||[]).forEach(m=>{if(m.targetType==='overview'&&m.targetId===sc.id){m.targetId='';m.disabled=true;}}));activeOverviewSceneId=project.overviewScenes[0].id;project.overview=clone(project.overviewScenes[0]);project.objects=clone(project.overview.objects||[]);setDirty();renderOverviewEditor();renderOverviewSceneManager();});
  $('add-overview-transition')?.addEventListener('click',()=>{placingOverviewTransition=true;$('save-status').textContent='Кликните по изображению обзорной сцены, чтобы поставить маркер перехода.';});
  $('add-overview-marker')?.addEventListener('click',()=>{placingOverviewMarker=true;placingOverviewTransition=false;$('save-status').textContent='Кликните по изображению, чтобы поставить навигационный маркер.';});
  $('overview-contour-stage')?.addEventListener('click',e=>{if(e.target.closest('.overview-editor-marker')||e.target.closest('#overview-contour-svg'))return;const stage=$('overview-contour-stage'),r=stage.getBoundingClientRect();const x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));const active=project.overviewScenes.find(sc=>sc.id===activeOverviewSceneId);if(!active)return;if(placingOverviewMarker){active.markers ||= [];const frameIndex=Math.max(0,(Number($('polygon-frame-index')?.value)||1)-1);active.markers.push({id:`nav-${Date.now()}`,label:'Новый маркер',x,y,keyframes:[{frameIndex,x,y}],targetType:'showroom',targetId:project.showrooms[0]?.id||''});placingOverviewMarker=false;setDirty();renderOverviewSceneManager();return;}if(placingOverviewTransition){active.transitions ||= [];active.transitions.push({id:`transition-${Date.now()}`,targetSceneId:$('overview-target-scene').value,x,y,label:'Перейти'});placingOverviewTransition=false;setDirty();renderOverviewSceneManager();return;}if(!polygonDrawingEnabled)return;const obj=project.objects.find(o=>o.id===$('polygon-object-select').value);if(!obj)return;obj.polygon ||= {points:[],closed:false};if(obj.polygon.closed)return;obj.polygon.points.push({x,y});setDirty();drawPolygonEditor();});
  $('polygon-draw-toggle')?.addEventListener('click',()=>{polygonDrawingEnabled=!polygonDrawingEnabled;const b=$('polygon-draw-toggle');b.setAttribute('aria-pressed',String(polygonDrawingEnabled));b.textContent=polygonDrawingEnabled?'✓ Рисование включено':'＋ Рисовать контур';$('overview-contour-stage')?.classList.toggle('drawing-contour',polygonDrawingEnabled);});
  $('polygon-undo')?.addEventListener('click',()=>{const obj=project.objects.find(o=>o.id===$('polygon-object-select').value);if(!obj?.polygon?.points?.length)return;obj.polygon.points.pop();obj.polygon.closed=false;setDirty();drawPolygonEditor();});
  $('polygon-object-select')?.addEventListener('change',drawPolygonEditor);
  $('polygon-frame-index')?.addEventListener('change',drawPolygonEditor);
  $('polygon-save-keyframe')?.addEventListener('click',()=>{const obj=project.objects.find(o=>o.id===$('polygon-object-select').value);if(!obj)return;const frame=Math.max(0,Math.min(((project.overviewScenes?.find(sc=>sc.id===activeOverviewSceneId)?.frames||project.overview.frames||[]).length||1)-1,(Number($('polygon-frame-index').value)||1)-1));savePolygonKeyframe(obj,frame);setDirty();drawPolygonEditor();});
  $('polygon-color')?.addEventListener('input',e=>{const o=project.objects.find(x=>x.id===$('polygon-object-select').value);if(o){o.outlineColor=e.target.value;setDirty();drawPolygonEditor();}});
  $('polygon-fill-color')?.addEventListener('input',e=>{const o=project.objects.find(x=>x.id===$('polygon-object-select').value);if(o){o.fillColor=e.target.value;setDirty();drawPolygonEditor();}});
  $('polygon-opacity')?.addEventListener('input',e=>{const o=project.objects.find(x=>x.id===$('polygon-object-select').value);if(o){o.fillOpacity=Number(e.target.value);setDirty();drawPolygonEditor();}});
  $('polygon-close')?.addEventListener('click',()=>{const obj=project.objects.find(o=>o.id===$('polygon-object-select').value);if(obj?.polygon?.points?.length>=3){obj.polygon.closed=true;polygonDrawingEnabled=false;$('polygon-draw-toggle')?.setAttribute('aria-pressed','false');if($('polygon-draw-toggle'))$('polygon-draw-toggle').textContent='＋ Рисовать контур';$('overview-contour-stage')?.classList.remove('drawing-contour');setDirty();drawPolygonEditor();}});
  $('polygon-clear')?.addEventListener('click',()=>{const obj=project.objects.find(o=>o.id===$('polygon-object-select').value);if(obj){obj.polygon={points:[],closed:false,keyframes:[]};polygonEditFrame=null;setDirty();drawPolygonEditor();}});
  $('overview-title').addEventListener('input', e => { project.overview ||= {}; project.overview.title=e.target.value; const sc=project.overviewScenes?.find(x=>x.id===activeOverviewSceneId); if(sc)sc.name=e.target.value; setDirty(); });
  $('overview-description').addEventListener('input', e => { project.overview ||= {}; project.overview.description=e.target.value; setDirty(); });
  $('overview-interval').addEventListener('change', e => { project.overview.dragSensitivityPx=Math.max(8,Math.min(600,Number(e.target.value)||80)); setDirty(); });
  $('overview-frames').addEventListener('change', e => { project.overview ||= {}; project.overview.frames=e.target.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean); setDirty(); });

  $('overview-frame-files').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])].sort((a,b) => a.name.localeCompare(b.name, undefined, {numeric:true, sensitivity:'base'}));
    if (!files.length) return;
    $('overview-frame-count').textContent = `Загружено кадров: ${files.length}`;
    const previews = $('overview-frame-previews');
    previews.replaceChildren();
    project.overview ||= {};
    project.overview.frames = [];
    for (const file of files) {
      try {
        const src = await readImage(file);
        project.overview.frames.push(src);
        const tile = document.createElement('div'); tile.className = 'media-preview-tile';
        const img = document.createElement('img'); img.src = resolveProjectAsset(src); img.alt = file.name;
        const caption = document.createElement('small'); caption.textContent = file.name;
        tile.append(img, caption); previews.append(tile);
      } catch (err) { console.error(err); }
    }
    $('overview-frames').value = project.overview.frames.join('\n');
    setDirty();
  });
  $('add-overview-object').addEventListener('click', () => { project.objects ||= []; const id=`object-${Date.now()}`; project.objects.push({id,title:'Новый объект',label:'Новый объект',body:'',image:'',showroomId:project.showrooms?.[0]?.id||'',hitArea:{x:.35,y:.3,w:.3,h:.4},outlineColor:'#b9e2d0'}); setDirty(); renderOverviewEditor(); renderOverviewSceneManager(); });

  function renderShowrooms(){
    const host=$('showrooms-list'); if(!host)return; host.replaceChildren(); project.showrooms ||= [];
    project.showrooms.forEach((sh,index)=>{
      const row=document.createElement('div');row.className='card-editor showroom-editor-row';
      const title=document.createElement('input');title.value=sh.title||'';title.placeholder='Название шоурума';title.addEventListener('input',()=>{sh.title=title.value;setDirty();});
      const start=document.createElement('select');start.add(new Option('Стартовая панорама не выбрана',''));
      const assigned=project.scenes.filter(sc=>(sh.sceneIds||[]).includes(sc.id));assigned.forEach(sc=>start.add(new Option(sc.title||sc.id,sc.id)));start.value=sh.startSceneId||'';start.addEventListener('change',()=>{sh.startSceneId=start.value;setDirty();});
      const count=document.createElement('small');count.textContent=`Панорам: ${assigned.length}`;const up=document.createElement('button');up.type='button';up.className='button secondary';up.textContent='↑';up.disabled=index===0;up.onclick=()=>{[project.showrooms[index-1],project.showrooms[index]]=[project.showrooms[index],project.showrooms[index-1]];setDirty();renderShowrooms();};const down=document.createElement('button');down.type='button';down.className='button secondary';down.textContent='↓';down.disabled=index===project.showrooms.length-1;down.onclick=()=>{[project.showrooms[index+1],project.showrooms[index]]=[project.showrooms[index],project.showrooms[index+1]];setDirty();renderShowrooms();};
      const del=document.createElement('button');del.type='button';del.className='button danger';del.textContent='Удалить шоурум';del.addEventListener('click',()=>{if(!confirm(`Удалить шоурум «${sh.title}»? Панорамы останутся в проекте.`))return;project.showrooms.splice(index,1);project.scenes.forEach(sc=>{sc.showroomIds=(sc.showroomIds||[]).filter(id=>id!==sh.id)});(project.overviewScenes||[]).forEach(os=>{(os.objects||[]).forEach(o=>{if(o.showroomId===sh.id)o.showroomId='';});(os.markers||[]).forEach(m=>{if(m.targetType==='showroom'&&m.targetId===sh.id){m.targetId='';m.disabled=true;}if(m.targetType==='panorama'&&m.targetShowroomId===sh.id){delete m.targetShowroomId;const other=project.showrooms.find(r=>(r.sceneIds||[]).includes(m.targetId));if(other)m.targetShowroomId=other.id;else{m.targetId='';m.disabled=true;}}});});if(project.startSceneId&&!project.scenes.some(x=>x.id===project.startSceneId))project.startSceneId='';setDirty();renderAll();});
      row.append(title,start,count,up,down,del);host.append(row);
    });
    if(!project.showrooms.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='Шоурумов пока нет. Создайте первый, затем назначьте ему панорамы.';host.append(empty);}
  }

  function renderSceneList() {
    const list = $('scene-list');
    list.replaceChildren();

    project.scenes.forEach((item, index) => {
      const button = document.createElement('button');

      button.className =
        'scene-item' +
        (item.id === activeSceneId ? ' active' : '');

      const num = document.createElement('span');
      num.className = 'scene-index';
      num.textContent = String(index + 1);

      const title = document.createElement('span');
      title.textContent = item.title || item.id;

      button.append(num, title);

      button.addEventListener('click', () => {
        activeSceneId = item.id;
        renderSceneList();
        renderScene();
        renderHotspots();
        switchTab('scene');
      });

      list.append(button);
    });
  }

  function renderScene() {
    const item = scene();

    $('empty-scene').hidden = !!item;
    $('scene-fields').hidden = !item;
    $('delete-scene').disabled = !item || project.scenes.length <= 1;

    if (!item) {
      $('scene-id-label').textContent =
        'Выберите сцену слева';
      renderPanoramaEditor();
      return;
    }

    $('scene-id-label').textContent = `ID: ${item.id}`;

    $('scene-title').value = item.title || '';
    const shSelect=$('scene-showrooms');shSelect.replaceChildren();const memberships=item.showroomIds||[];project.showrooms.forEach(sh=>{const label=document.createElement('label');const cb=document.createElement('input');cb.type='checkbox';cb.value=sh.id;cb.checked=memberships.includes(sh.id);cb.addEventListener('change',()=>{item.showroomIds=[...shSelect.querySelectorAll('input:checked')].map(x=>x.value);project.showrooms.forEach(room=>{room.sceneIds||=[];room.sceneIds=room.sceneIds.filter(id=>id!==item.id);if(item.showroomIds.includes(room.id)){room.sceneIds.push(item.id);if(!room.startSceneId)room.startSceneId=item.id;}else if(room.startSceneId===item.id)room.startSceneId=room.sceneIds[0]||'';});setDirty();renderShowrooms();});label.append(cb,document.createTextNode(sh.title||sh.id));shSelect.append(label);});if(!project.showrooms.length){const empty=document.createElement('small');empty.textContent='Сначала создайте шоурум выше.';shSelect.append(empty);}
    $('scene-panorama').value = item.panorama?.startsWith('data:') ? 'Изображение выбрано' : (item.panorama || '');
    const panoramaFileNote=$('scene-panorama-file')?.parentElement?.querySelector('.file-note');
    if(panoramaFileNote)panoramaFileNote.textContent=item.panorama?`Выбрано: ${assetLabel(item.panorama)}`:'Файл не выбран';
    renderImagePreview($('scene-panorama-preview'), item.panorama, 'Панорама шоурума');

    $('scene-yaw').value =
      item.initialView?.yaw ?? 0;
    $('scene-pitch').value =
      item.initialView?.pitch ?? 0;
    $('scene-hfov').value =
      item.initialView?.hfov ?? 100;
    $('scene-multires-enabled').checked=!!item.multires; $('scene-multires-base').value=item.multires?.basePath||''; $('scene-multires-path').value=item.multires?.path||'%l/%s%y_%x'; $('scene-multires-extension').value=item.multires?.extension||'jpg'; $('scene-multires-tile').value=item.multires?.tileResolution||512; $('scene-multires-level').value=item.multires?.maxLevel||5;

    $('scene-map').replaceChildren(
      new Option('Не назначена', '')
    );

    project.maps.forEach((map) => {
      $('scene-map').add(
        new Option(map.title || map.id, map.id)
      );
    });

    $('scene-map').value =
      item.mapPosition?.mapId || '';

    $('scene-x').value =
      item.mapPosition?.x ?? 0.5;
    $('scene-y').value =
      item.mapPosition?.y ?? 0.5;

    renderPanoramaEditor();
  }


  ['scene-multires-enabled','scene-multires-base','scene-multires-path','scene-multires-extension','scene-multires-tile','scene-multires-level'].forEach(id=>$(id)?.addEventListener('change',()=>{const s=scene();if(!s)return;if(!$('scene-multires-enabled').checked){delete s.multires;}else{s.multires={basePath:$('scene-multires-base').value.trim(),path:$('scene-multires-path').value.trim()||'%l/%s%y_%x',extension:$('scene-multires-extension').value.trim()||'jpg',tileResolution:Number($('scene-multires-tile').value)||512,maxLevel:Number($('scene-multires-level').value)||5};}setDirty();renderPanoramaEditor();}));
  function panoramaUrl(path) {
    return resolveProjectAsset(path);
  }

  function renderPanoramaEditor() {
    const item = scene();
    const host = $('editor-panorama');
    const status = $('editor-preview-status');
    const placeButton = $('place-hotspot');

    const previousView = editorViewer ? {yaw:editorViewer.getYaw(),pitch:editorViewer.getPitch(),hfov:editorViewer.getHfov()} : null;
    if (previousView && item) item.initialView = previousView;
    placingHotspot = false;
    host.classList.remove('placing');

    placeButton.disabled = !item;
    placeButton.textContent = '＋ Поставить маркер';

    if (editorViewer) {
      try {
        editorViewer.destroy();
      } catch {}
      editorViewer = null;
    }

    host.replaceChildren();

    if (!item) {
      host.innerHTML =
        '<div class="empty-state">Выберите сцену слева.</div>';
      status.textContent =
        'Для редактирования выберите сцену.';
      return;
    }

    if (!item.panorama) {
      host.innerHTML =
        '<div class="empty-state">У этой сцены не указан путь к панораме.</div>';
      status.textContent =
        'Укажите путь к JPG-панораме в параметрах сцены.';
      return;
    }

    const panorama = panoramaUrl(item.panorama);
    const mount = document.createElement('div');

    mount.style.width = '100%';
    mount.style.height = '100%';

    host.append(mount);

    try {
      editorViewer = pannellum.viewer(mount, {
        type: item.multires ? 'multires' : 'equirectangular',
        panorama,
        ...(item.multires ? { multiRes: { basePath: resolveProjectAsset(item.multires.basePath), path: item.multires.path || '%l/%s%y_%x', extension: item.multires.extension || 'jpg', tileResolution: Number(item.multires.tileResolution)||512, maxLevel: Number(item.multires.maxLevel)||5 } } : {}),
        autoLoad: true,
        showControls: true,
        compass: false,

        yaw: item.initialView?.yaw ?? 0,
        pitch: item.initialView?.pitch ?? 0,
        hfov: item.initialView?.hfov ?? 100,

        hotSpots: (item.hotspots || []).map((h) => ({
          id: h.id,

          // Pannellum использует собственный тип hotspot.
          type: 'info',

          pitch: Number(h.pitch) || 0,
          yaw: Number(h.yaw) || 0,

          text: h.title ||
            (h.type === 'scene'
              ? 'Переход'
              : 'Информация'),

          clickHandlerFunc: () => {
            const row = [
              ...document.querySelectorAll('.hotspot-row')
            ].find(
              (r) => r.dataset.hotspotId === h.id
            );

            if (row) {
              row.scrollIntoView({
                behavior: 'smooth',
                block: 'center'
              });
            }

            switchTab('scene');
          }
        }))
      });

      editorViewer.on('load', () => {
        const nodes=[...host.querySelectorAll('.pnlm-hotspot-base')]; (item.hotspots||[]).forEach(h=>{const node=nodes.find(n=>!n.dataset.hotspotId && (n.textContent||'').trim()===(h.title||'')) || nodes.find(n=>!n.dataset.hotspotId); if(node)node.dataset.hotspotId=h.id;});
        status.textContent =
          'Панорама загружена. Нажмите «Поставить маркер», затем кликните по нужному месту.';
      });

      editorViewer.on('error', (err) => {
        status.textContent =
          `Не удалось загрузить панораму: ${
            err || 'проверьте путь к файлу'
          }`;
      });
    } catch (error) {
      host.innerHTML =
        '<div class="empty-state">Не удалось запустить просмотрщик панорамы. Проверьте файл и консоль браузера.</div>';

      status.textContent = error.message;
    }
  }

  function beginHotspotPlacement() {
    if (!scene() || !editorViewer) return;
    if(!placingHotspot && $('hotspot-new-type').value==='info' && !project.cards.length){project.cards.push({id:`card-${Date.now()}`,title:'Новая информация',body:'Добавьте описание этой точки.'});renderCards();refreshNewHotspotTarget();}
    if(!placingHotspot && !$('hotspot-new-target').value){$('editor-preview-status').textContent='Для перехода добавьте ещё одну панораму.';return;}
    placingHotspot = !placingHotspot;

    $('editor-panorama').classList.toggle(
      'placing',
      placingHotspot
    );

    $('place-hotspot').textContent =
      placingHotspot
        ? 'Отменить размещение'
        : '＋ Поставить маркер';

    $('editor-preview-status').textContent =
      placingHotspot
        ? 'Режим размещения включён: кликните по панораме.'
        : 'Размещение маркера отменено.';
  }

  function handlePanoramaClick(event) {
    if (!placingHotspot || !editorViewer) return;

    if (event.target.closest('.pnlm-hotspot')) {
      return;
    }

    const coords =
      editorViewer.mouseEventToCoords(event);

    if (!coords || coords.length < 2) return;

    const item = scene();
    if (!item) return;

    item.hotspots ||= [];

    const markerType=$('hotspot-new-type').value; const targetId=$('hotspot-new-target').value;
    if(!targetId){$('editor-preview-status').textContent='Сначала выберите назначение маркера.';return;}
    const id = `hotspot-${Date.now()}`;
    const marker={id,type:markerType,title:markerType==='scene'?'Переход':'Информация',pitch:Number(coords[0].toFixed(2)),yaw:Number(coords[1].toFixed(2))};
    if(markerType==='scene')marker.targetSceneId=targetId;else marker.cardId=targetId;
    item.hotspots.push(marker);
    setDirty();

    placingHotspot = false;

    $('editor-panorama').classList.remove('placing');
    $('place-hotspot').textContent =
      '＋ Поставить маркер';

    renderHotspots();
    syncEditorHotspots();

    $('editor-preview-status').textContent =
      `Маркер добавлен: yaw ${coords[1].toFixed(1)}°, pitch ${coords[0].toFixed(1)}°.`;
  }

  function renderMaps() {
    const list = $('maps-list');
    list.replaceChildren();

    project.maps.forEach((map) => {
      const row = document.createElement('div');
      row.className = 'map-row';
      row.dataset.mapId = map.id;

      const title = document.createElement('input');
      title.value = map.title || '';
      title.placeholder = 'Название карты';
      title.setAttribute('aria-label', 'Название карты');

      const building=document.createElement('input');building.placeholder='Здание / корпус';building.value=map.building||'';building.addEventListener('change',()=>{map.building=building.value;setDirty();});
      const level=document.createElement('input');level.placeholder='Этаж / уровень (например, 2 этаж)';level.value=map.level||'';level.addEventListener('change',()=>{map.level=level.value;setDirty();});
      const zone=document.createElement('input');zone.placeholder='Зона / секция';zone.value=map.zone||'';zone.addEventListener('change',()=>{map.zone=zone.value;setDirty();});
      const path = document.createElement('input');
      path.value = map.image || '';
      path.placeholder = 'maps/plan.jpg';
      const picker = document.createElement('input'); picker.type='file'; picker.accept='image/*'; picker.hidden=true;
      const choose = document.createElement('button'); choose.type='button'; choose.className='button secondary'; choose.textContent='Выбрать'; choose.addEventListener('click',()=>picker.click());
      picker.addEventListener('change',async()=>{const f=picker.files?.[0];if(!f)return;map.image=await readImage(f);path.value=assetLabel(map.image);setDirty();renderMaps();});
      path.setAttribute(
        'aria-label',
        'Путь к изображению карты'
      );

      title.addEventListener('input', () => {
        map.title = title.value;
        setDirty();
      });

      path.addEventListener('input', () => {
        map.image = path.value;
        setDirty();
      });

      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = 'Удалить карту';

      remove.addEventListener('click', () => {
        project.maps = project.maps.filter(
          (m) => m.id !== map.id
        );

        project.scenes.forEach((s) => {
          if (s.mapPosition?.mapId === map.id) {
            delete s.mapPosition;
          }
        });

        setDirty();
        renderAll();
      });

      const fileCell=document.createElement('div');fileCell.className='map-file-cell';fileCell.append(path,choose,picker);
      const plan=document.createElement('div');plan.className='map-editor-preview';plan.title='Нажмите на план, чтобы поставить выбранную панораму';
      if(map.image){const im=document.createElement('img');im.src=resolveProjectAsset(map.image);im.alt=map.title||'План территории';im.onload=()=>{if(im.naturalWidth&&im.naturalHeight)plan.style.aspectRatio=`${im.naturalWidth}/${im.naturalHeight}`;};plan.append(im);}
      plan.addEventListener('click',e=>{if(e.target.closest('.map-editor-dot'))return;const selected=scene();if(!selected){alert('Сначала выберите панораму в списке выше.');return;}const r=plan.getBoundingClientRect();const x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));const y=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));selected.mapPosition={mapId:map.id,x,y};$('scene-map').value=map.id;$('scene-x').value=x.toFixed(2);$('scene-y').value=y.toFixed(2);setDirty();renderMaps();});
      project.scenes.forEach((sc,si)=>{if(sc.mapPosition?.mapId!==map.id)return;const dot=document.createElement('button');dot.type='button';dot.className='map-editor-dot';dot.textContent=String(si+1);dot.title=sc.title||sc.id;dot.style.left=`${(sc.mapPosition.x??.5)*100}%`;dot.style.top=`${(sc.mapPosition.y??.5)*100}%`;let drag=false;dot.addEventListener('pointerdown',e=>{drag=true;e.preventDefault();e.stopPropagation();dot.setPointerCapture?.(e.pointerId);});dot.addEventListener('pointermove',e=>{if(!drag)return;const r=plan.getBoundingClientRect();const x=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));const y=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));sc.mapPosition.x=x;sc.mapPosition.y=y;dot.style.left=`${x*100}%`;dot.style.top=`${y*100}%`;});const stop=()=>{if(drag){drag=false;setDirty();}};dot.addEventListener('pointerup',stop);dot.addEventListener('pointercancel',stop);dot.addEventListener('click',e=>e.stopPropagation());plan.append(dot);});
      const planHint=document.createElement('small');planHint.textContent='Выберите панораму в разделе «Шоурумы», затем нажмите на план, чтобы поставить её точку. Существующие точки можно перетаскивать.';fileCell.append(plan,planHint);row.append(title, building, level, zone, fileCell, remove);
      list.append(row);
    });
  }

  function syncEditorHotspots(){if(!editorViewer)return;const item=scene();if(!item)return;try{(item.hotspots||[]).forEach(h=>{try{editorViewer.removeHotSpot(h.id);}catch{};editorViewer.addHotSpot({id:h.id,pitch:Number(h.pitch)||0,yaw:Number(h.yaw)||0,text:h.title||'',type:'info',clickHandlerFunc:()=>{const row=[...document.querySelectorAll('.hotspot-row')].find(r=>r.dataset.hotspotId===h.id);row?.scrollIntoView({behavior:'smooth',block:'center'});}});const nodes=[...$('editor-panorama').querySelectorAll('.pnlm-hotspot-base')];const node=nodes.find(n=>!n.dataset.hotspotId&&(n.querySelector('.pnlm-tooltip span')?.textContent||n.textContent||'').trim()===(h.title||''))||nodes.find(n=>!n.dataset.hotspotId);if(node)node.dataset.hotspotId=h.id;});}catch(err){console.warn('Не удалось обновить маркеры без перезапуска панорамы',err);renderPanoramaEditor();}}
  function refreshNewHotspotTarget(){const type=$('hotspot-new-type')?.value,sel=$('hotspot-new-target');if(!sel)return;sel.replaceChildren();const arr=type==='scene'?project.scenes.filter(x=>x.id!==scene()?.id):project.cards;arr.forEach(x=>sel.add(new Option(x.title||x.id,x.id)));if(!arr.length)sel.add(new Option(type==='scene'?'Нет других панорам':'Сначала создайте карточку',''));}
  $('hotspot-new-type')?.addEventListener('change',refreshNewHotspotTarget);
  $('hotspot-new-target')?.addEventListener('focus',refreshNewHotspotTarget);
  function renderHotspots() {
    const list = $('hotspot-list');
    list.replaceChildren();

    const item = scene();
    refreshNewHotspotTarget();

    $('empty-hotspots').hidden =
      !!item && (item.hotspots || []).length > 0;

    if (!item) {
      $('empty-hotspots').textContent =
        'Сначала выберите сцену слева.';
      return;
    }

    $('empty-hotspots').textContent =
      'У этой сцены пока нет маркеров. Добавьте переход или информационную точку.';

    (item.hotspots || []).forEach((hotspot) => {
      const row = document.createElement('div');
      row.className = 'hotspot-row';
      row.dataset.hotspotId = hotspot.id;

      const title = document.createElement('input');
      title.value = hotspot.title || '';
      title.placeholder = 'Название';
      title.setAttribute('aria-label', 'Название маркера');

      const yaw = document.createElement('input');
      yaw.type = 'number';
      yaw.value = hotspot.yaw ?? 0;
      yaw.title = 'Yaw';
      yaw.setAttribute('aria-label', 'Yaw');

      const pitch = document.createElement('input');
      pitch.type = 'number';
      pitch.value = hotspot.pitch ?? 0;
      pitch.title = 'Pitch';
      pitch.setAttribute('aria-label', 'Pitch');

      const target = document.createElement('select');

      if (hotspot.type === 'scene') {
        project.scenes
          .filter((s) => s.id !== item.id)
          .forEach((s) => {
            target.add(
              new Option(s.title || s.id, s.id)
            );
          });

        target.value = hotspot.targetSceneId || '';
      } else {
        project.cards.forEach((c) => {
          target.add(
            new Option(c.title || c.id, c.id)
          );
        });

        target.value = hotspot.cardId || '';
      }

      target.setAttribute(
        'aria-label',
        hotspot.type === 'scene'
          ? 'Целевая сцена'
          : 'Информационная карточка'
      );

      [title, yaw, pitch, target].forEach((control) => {
        control.addEventListener('change', () => {
          hotspot.title = title.value;
          hotspot.yaw = Number(yaw.value);
          hotspot.pitch = Number(pitch.value);

          if (hotspot.type === 'scene') {
            hotspot.targetSceneId = target.value;
          } else {
            hotspot.cardId = target.value;
          }

          setDirty();
          syncEditorHotspots();
        });
      });

      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = 'Удалить маркер';

      remove.addEventListener('click', () => {
        item.hotspots = item.hotspots.filter(
          (h) => h.id !== hotspot.id
        );

        setDirty();
        renderHotspots();
        syncEditorHotspots();
      });

      const dragHint = document.createElement('span'); dragHint.className='hotspot-drag-hint'; dragHint.textContent='↕ Перетащите точку на панораме';
      row.append(title, yaw, pitch, target, remove, dragHint);
      list.append(row);
    });
  }

  function renderCards() {
    const list = $('cards-list');
    list.replaceChildren();
    project.cards.forEach((card,cardIndex) => {
      const row=document.createElement('article');row.className='card-editor rich-card-editor';
      const heading=document.createElement('div');heading.className='rich-card-heading';
      const name=document.createElement('strong');name.textContent=card.title||'Новая карточка';
      const moveUp=document.createElement('button');moveUp.className='button secondary';moveUp.type='button';moveUp.textContent='↑';moveUp.disabled=cardIndex===0;moveUp.onclick=()=>{[project.cards[cardIndex-1],project.cards[cardIndex]]=[project.cards[cardIndex],project.cards[cardIndex-1]];setDirty();renderCards();};const moveDown=document.createElement('button');moveDown.className='button secondary';moveDown.type='button';moveDown.textContent='↓';moveDown.disabled=cardIndex===project.cards.length-1;moveDown.onclick=()=>{[project.cards[cardIndex+1],project.cards[cardIndex]]=[project.cards[cardIndex],project.cards[cardIndex+1]];setDirty();renderCards();};const duplicate=document.createElement('button');duplicate.className='button secondary';duplicate.type='button';duplicate.textContent='Дублировать';duplicate.addEventListener('click',()=>{const cp=clone(card);cp.id=`card-${Date.now()}`;cp.title=`${card.title||'Карточка'} — копия`;project.cards.splice(project.cards.indexOf(card)+1,0,cp);setDirty();renderCards();renderHotspots();});const remove=document.createElement('button');remove.className='remove';remove.type='button';remove.textContent='×';remove.title='Удалить карточку';
      remove.addEventListener('click',()=>{if(!confirm(`Удалить карточку «${card.title||'Без названия'}»?`))return;project.cards=project.cards.filter(c=>c.id!==card.id);project.scenes.forEach(s=>s.hotspots=(s.hotspots||[]).filter(h=>h.cardId!==card.id));(project.overviewScenes||[]).forEach(os=>(os.markers||[]).forEach(m=>{if(m.targetType==='card'&&m.targetId===card.id){m.targetId='';m.disabled=true;}}));setDirty();renderHotspots();renderCards();renderPanoramaEditor();});
      heading.append(name,moveUp,moveDown,duplicate,remove);
      const fields=document.createElement('div');fields.className='rich-card-fields';
      const field=(caption,control,hint='')=>{const wrap=document.createElement('label');wrap.className='rich-card-field';const title=document.createElement('span');title.textContent=caption;wrap.append(title,control);if(hint){const small=document.createElement('small');small.textContent=hint;wrap.append(small);}return wrap;};
      const title=document.createElement('input');title.value=card.title||'';title.placeholder='Например: Ресепшен';title.addEventListener('input',()=>{card.title=title.value;name.textContent=title.value||'Новая карточка';setDirty();});
      const body=document.createElement('textarea');body.value=card.body||'';body.rows=3;body.placeholder='Описание, характеристики или полезная информация';body.addEventListener('input',()=>{card.body=body.value;setDirty();});
      const imageUrl=document.createElement('input');imageUrl.type='url';imageUrl.placeholder='https://example.com/image.jpg';imageUrl.value=card.image&&!card.image.startsWith('data:')?card.image:'';imageUrl.addEventListener('change',()=>{card.image=imageUrl.value.trim();setDirty();});
      const imageFile=document.createElement('input');imageFile.type='file';imageFile.accept='image/*';imageFile.addEventListener('change',async()=>{const f=imageFile.files?.[0];if(!f)return;try{card.image=await readImage(f);imageUrl.value='';setDirty();renderCards();}catch(e){alert('Не удалось загрузить изображение: '+e.message);}});
      const mainPreview=document.createElement('div');mainPreview.className='rich-card-main-preview';if(card.image){const im=document.createElement('img');im.src=card.image.startsWith('data:')?card.image:resolveProjectAsset(card.image);im.alt='Главное изображение карточки';im.onerror=()=>{im.alt='Не удалось загрузить изображение';};mainPreview.append(im);}
      const galleryInput=document.createElement('input');galleryInput.type='file';galleryInput.accept='image/*';galleryInput.multiple=true;galleryInput.addEventListener('change',async()=>{const files=[...(galleryInput.files||[])];if(!files.length)return;card.gallery||=[];for(const f of files){try{card.gallery.push(await readImage(f));}catch(e){console.warn('Пропущено изображение галереи',f.name,e);}}setDirty();renderCards();});
      const gallery=document.createElement('div');gallery.className='rich-card-gallery-list';(card.gallery||[]).forEach((src,i)=>{const tile=document.createElement('div');tile.className='rich-card-gallery-item';const img=document.createElement('img');img.src=src;img.alt=`Изображение галереи ${i+1}`;const del=document.createElement('button');del.type='button';del.className='remove';del.textContent='×';del.title='Удалить изображение';del.addEventListener('click',()=>{card.gallery.splice(i,1);setDirty();renderCards();});tile.append(img,del);gallery.append(tile);});
      const video=document.createElement('input');video.type='url';video.placeholder='YouTube, Vimeo или прямая ссылка на MP4/WebM';video.value=card.video&&!card.video.startsWith('data:')?card.video:'';video.addEventListener('change',()=>{card.video=video.value.trim();setDirty();});const videoFile=document.createElement('input');videoFile.type='file';videoFile.accept='video/mp4,video/webm,video/ogg';videoFile.addEventListener('change',async()=>{const f=videoFile.files?.[0];if(!f)return;if(f.size>80*1024*1024){alert('Файл больше 80 МБ. Для больших видео используйте внешнюю ссылку на MP4/WebM или видеохостинг.');return;}try{card.video=await readVideoFile(f);video.value='';setDirty();alert('Видео добавлено в проект. Учтите, что оно увеличивает размер JSON и локального хранилища.');}catch(e){alert('Не удалось прочитать видео: '+e.message);}});
      const link=document.createElement('input');link.type='url';link.placeholder='https://example.com';link.value=card.link||'';link.addEventListener('change',()=>{card.link=link.value.trim();setDirty();});
      const linkLabel=document.createElement('input');linkLabel.placeholder='Например: Подробнее о проекте';linkLabel.value=card.linkLabel||'Подробнее';linkLabel.addEventListener('input',()=>{card.linkLabel=linkLabel.value;setDirty();});
      fields.append(field('Название карточки',title),field('Текст карточки',body),field('Главное изображение — URL',imageUrl,'Или загрузите файл без потери исходного качества.'),field('Загрузить главное изображение',imageFile),mainPreview,field('Добавить фотографии в галерею',galleryInput,`${(card.gallery||[]).length} изображений. Миниатюры можно удалять по отдельности.`),gallery,field('Видео — ссылка',video,'Поддерживаются YouTube, Vimeo и прямые MP4/WebM/OGG URL.'),field('Загрузить видеофайл до 80 МБ',videoFile,'Файл встраивается в проект и увеличивает его размер.'),field('Внешняя ссылка',link),field('Подпись кнопки ссылки',linkLabel));
      row.append(heading,fields);list.append(row);
    });
  }

  function bindValue(
    id,
    setter,
    transform = (v) => v
  ) {
    $(id).addEventListener('input', (event) => {
      setter(transform(event.target.value));
      setDirty();

      if (id === 'project-title') {
        $('page-title').textContent =
          event.target.value || 'Без названия';
      }
    });
  }

  bindValue(
    'project-title',
    (v) => project.title = v
  );

  bindValue(
    'project-description',
    (v) => project.description = v
  );

  bindValue(
    'project-id',
    (v) => project.id = safeId(v)
  );

  $('start-scene').addEventListener('change', (e) => {
    project.startSceneId = e.target.value;
    setDirty();
  });

  [
    ['show-title', 'showProjectTitle'],
    ['show-scenes', 'showSceneList'],
    ['show-map', 'showMap'],
    ['show-fullscreen', 'showFullscreen'],
    ['show-labels', 'showHotspotLabels']
  ].forEach(([id, key]) => {
    $(id).addEventListener('change', (e) => {
      project.viewer ||= {};
      project.viewer[key] = e.target.checked;
      setDirty();
    });
  });

  bindValue('scene-title', (v) => {
    const s = scene();

    if (s) {
      s.title = v;
      renderSceneList();
      renderProject();
    }
  });

  

  bindValue('scene-panorama', (v) => {
    const s = scene();
    if (s) s.panorama = v;
  });

  $('scene-panorama').addEventListener(
    'change',
    renderPanoramaEditor
  );

  $('scene-panorama-file').addEventListener('change', async (e) => {
    const file=e.target.files?.[0]; if(!file || !scene()) return;
    const note=$('scene-panorama-file').parentElement?.querySelector('.file-note');
    try{
      scene().panorama=await readImage(file);
      $('scene-panorama').value=assetLabel(scene().panorama);
      if(note)note.textContent=`Выбрано: ${file.name}`;
      renderImagePreview($('scene-panorama-preview'),scene().panorama,'Панорама шоурума');
      setDirty(); renderPanoramaEditor();
    }catch(error){
      if(note)note.textContent='Не удалось прочитать файл';
      alert(`Не удалось загрузить панораму: ${error.message}`);
    }
  });

  [
    ['scene-yaw', 'yaw'],
    ['scene-pitch', 'pitch'],
    ['scene-hfov', 'hfov']
  ].forEach(([id, key]) => {
    bindValue(
      id,
      (v) => {
        const s = scene();

        if (s) {
          s.initialView ||= {};
          s.initialView[key] = Number(v);
        }
      },
      Number
    );
  });

  $('scene-map').addEventListener('change', (e) => {
    const s = scene();
    if (!s) return;

    if (!e.target.value) {
      delete s.mapPosition;
    } else {
      s.mapPosition ||= { x: 0.5, y: 0.5 };
      s.mapPosition.mapId = e.target.value;
    }

    setDirty();
    renderMaps();
  });

  [
    ['scene-x', 'x'],
    ['scene-y', 'y']
  ].forEach(([id, key]) => {
    bindValue(
      id,
      (v) => {
        const s = scene();

        if (s) {
          s.mapPosition ||= {
            mapId: project.maps[0]?.id || '',
            x: 0.5,
            y: 0.5
          };

          s.mapPosition[key] =
            Math.max(0, Math.min(1, Number(v)));
        }
      },
      Number
    );
  });

  ['scene-x','scene-y'].forEach(id=>$(id)?.addEventListener('change',renderMaps));

  $('add-showroom')?.addEventListener('click',()=>{const id=`showroom-${Date.now()}`;project.showrooms.push({id,title:`Шоурум ${project.showrooms.length+1}`,startSceneId:'',sceneIds:[]});setDirty();renderAll();});

  $('add-scene').addEventListener('click', () => {
    let id = `scene-${project.scenes.length + 1}`;

    while (project.scenes.some((s) => s.id === id)) {
      id += '-new';
    }

    const item = {
      id,
      title: `Новая сцена ${project.scenes.length + 1}`,
      panorama: '',
      initialView: {
        yaw: 0,
        pitch: 0,
        hfov: 100
      },
      hotspots: []
    };

    project.scenes.push(item);
    if (!project.showrooms.length) project.showrooms.push({ id: 'showroom-main', title: 'Шоурум 1', startSceneId: id, sceneIds: [] });
    const defaultShowroom = project.showrooms[0];
    defaultShowroom.sceneIds ||= [];
    if (!defaultShowroom.sceneIds.includes(id)) defaultShowroom.sceneIds.push(id);
    if (!defaultShowroom.startSceneId) defaultShowroom.startSceneId = id;
    item.showroomIds=[defaultShowroom.id];

    if (!project.startSceneId) {
      project.startSceneId = id;
    }

    activeSceneId = id;

    setDirty();
    renderAll();
    switchTab('scene');
  });

  $('move-scene-up')?.addEventListener('click',()=>reorderScene(-1));
  $('move-scene-down')?.addEventListener('click',()=>reorderScene(1));
  $('duplicate-scene')?.addEventListener('click',()=>{const src=scene();if(!src)return;const copy=clone(src);copy.id=`scene-${Date.now()}`;copy.title=`${src.title||'Панорама'} — копия`;copy.hotspots=(copy.hotspots||[]).map(h=>({...h,id:`hotspot-${Date.now()}-${Math.random().toString(36).slice(2,7)}`}));project.scenes.splice(project.scenes.findIndex(x=>x.id===src.id)+1,0,copy);project.showrooms.forEach(sh=>{if((src.showroomIds||[]).includes(sh.id)){sh.sceneIds||=[];sh.sceneIds.push(copy.id);}});copy.showroomIds=[...(src.showroomIds||[])];activeSceneId=copy.id;setDirty();renderAll();});
  function reorderScene(delta){const i=project.scenes.findIndex(x=>x.id===activeSceneId),j=i+delta;if(i<0||j<0||j>=project.scenes.length)return;[project.scenes[i],project.scenes[j]]=[project.scenes[j],project.scenes[i]];setDirty();renderSceneList();}

  $('delete-scene').addEventListener('click', () => {
    const item = scene();
    if (!item || project.scenes.length <= 1) return;

    if (!confirm(
      `Удалить сцену «${item.title}»? Переходы на неё также будут удалены.`
    )) return;

    project.scenes = project.scenes.filter(
      (s) => s.id !== item.id
    );

    project.scenes.forEach((s) => {
      s.hotspots = (s.hotspots || []).filter(
        (h) => h.targetSceneId !== item.id
      );
    });
    (project.overviewScenes||[]).forEach(os=>(os.markers||[]).forEach(m=>{if(m.targetType==='panorama'&&m.targetId===item.id){m.targetId='';m.disabled=true;}}));
    project.showrooms.forEach(showroom => {
      showroom.sceneIds = (showroom.sceneIds || []).filter(id => id !== item.id);
      if (showroom.startSceneId === item.id) showroom.startSceneId = showroom.sceneIds[0] || '';
    });
    project.objects.forEach(obj => { if (obj.showroomId && !project.showrooms.some(sh => sh.id === obj.showroomId && sh.sceneIds.length)) obj.showroomId = ''; });

    if (project.startSceneId === item.id) {
      project.startSceneId =
        project.scenes[0]?.id || '';
    }

    activeSceneId =
      project.scenes[0]?.id || null;

    setDirty();
    renderAll();
  });

  $('add-map').addEventListener('click', () => {
    let id = `map-${project.maps.length + 1}`;

    while (project.maps.some((m) => m.id === id)) {
      id += '-new';
    }

    project.maps.push({
      id,
      title: `Карта ${project.maps.length + 1}`,
      image: ''
    });

    setDirty();
    renderAll();
  });

  $('place-hotspot').addEventListener(
    'click',
    beginHotspotPlacement
  );

  $('editor-panorama').addEventListener(
    'click',
    handlePanoramaClick
  );

  let draggedHotspot = null;
  const panoramaHost = $('editor-panorama');
  panoramaHost.addEventListener('pointerdown', (event) => {
    const marker = event.target.closest('.pnlm-hotspot-base');
    if (!marker || !editorViewer || placingHotspot) return;
    const item = scene();
    const markerId=marker.dataset.hotspotId || marker.getAttribute('data-hotspot-id') || marker.id?.replace(/^pnlm-hotspot-/, '');
    const hotspot = item?.hotspots?.find(h=>h.id===markerId) || item?.hotspots?.find(h=>h.title===marker.querySelector('.pnlm-tooltip span')?.textContent);
    if (!hotspot) return;
    event.preventDefault(); event.stopPropagation();
    draggedHotspot = { hotspot, pointerId: event.pointerId };
    panoramaHost.setPointerCapture?.(event.pointerId);
    $('editor-preview-status').textContent = 'Перетащите маркер в нужное место панорамы.';
  });
  panoramaHost.addEventListener('pointermove', (event) => {
    if (!draggedHotspot || !editorViewer) return;
    const coords = editorViewer.mouseEventToCoords(event);
    if (!coords || coords.length < 2) return;
    draggedHotspot.hotspot.pitch = Number(coords[0].toFixed(2));
    draggedHotspot.hotspot.yaw = Number(coords[1].toFixed(2));
    $('editor-preview-status').textContent = `Позиция: yaw ${coords[1].toFixed(1)}°, pitch ${coords[0].toFixed(1)}°`;
  });
  const finishHotspotDrag = () => {
    if (!draggedHotspot) return;
    draggedHotspot = null;
    setDirty(); renderHotspots(); syncEditorHotspots();
  };
  panoramaHost.addEventListener('pointerup', finishHotspotDrag);
  panoramaHost.addEventListener('pointercancel', finishHotspotDrag);

  $('add-card').addEventListener('click', () => {
    let id = `card-${project.cards.length + 1}`;

    while (project.cards.some((c) => c.id === id)) {
      id += '-new';
    }

    project.cards.push({
      id,
      title: 'Новая карточка',
      body: ''
    });

    setDirty();
    renderCards();
  });

  function unzipStore(bytes){const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),out=[];let p=0;while(p+30<bytes.length&&view.getUint32(p,true)===0x04034b50){const method=view.getUint16(p+8,true),size=view.getUint32(p+18,true),nl=view.getUint16(p+26,true),el=view.getUint16(p+28,true),name=new TextDecoder().decode(bytes.slice(p+30,p+30+nl));if(method!==0)throw new Error('Поддерживается ZIP без сжатия (Store).');const start=p+30+nl+el;out.push({name,data:bytes.slice(start,start+size)});p=start+size;}return out;}
  function replaceAssetReference(root,ref,data){if(Array.isArray(root)){root.forEach((v,i)=>{if(v===ref)root[i]=data;else replaceAssetReference(v,ref,data);});}else if(root&&typeof root==='object'){Object.keys(root).forEach(k=>{if(root[k]===ref)root[k]=data;else replaceAssetReference(root[k],ref,data);});}}
  function crc32(bytes){let c=~0;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xEDB88320:0);}return(~c)>>>0;}
  function zipStore(files){
    const enc=new TextEncoder(),locals=[],centrals=[];let offset=0;
    for(const f of files){const name=enc.encode(f.name),data=f.data instanceof Uint8Array?f.data:new Uint8Array(f.data),crc=crc32(data),local=new Uint8Array(30+name.length+data.length),v=new DataView(local.buffer);
      v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0,true);v.setUint16(8,0,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);local.set(name,30);local.set(data,30+name.length);locals.push(local);
      const cd=new Uint8Array(46+name.length),d=new DataView(cd.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0,true);d.setUint16(10,0,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,name.length,true);d.setUint32(42,offset,true);cd.set(name,46);centrals.push(cd);offset+=local.length;
    }
    const centralSize=centrals.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),dv=new DataView(end.buffer);dv.setUint32(0,0x06054b50,true);dv.setUint16(8,files.length,true);dv.setUint16(10,files.length,true);dv.setUint32(12,centralSize,true);dv.setUint32(16,offset,true);return new Blob([...locals,...centrals,end],{type:'application/zip'});
  }
  async function collectPublishFiles(){
    const output=clone(project),files=[];const assetKeys=new Set(['panorama','image','video']);let n=0;const assetCache=new Map();
    async function addAsset(value){if(!value||typeof value!=='string'||value.startsWith('assets/'))return value;if(assetCache.has(value))return assetCache.get(value);if(value.startsWith('data:')){const m=value.match(/^data:([^;,]+)?;base64,([\s\S]*)$/i);if(!m)return value;const mime=m[1]||'application/octet-stream',binary=atob(m[2]),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);const ext=({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','video/webm':'webm','video/ogg':'ogg'})[mime]||'bin';const path=`assets/${String(++n).padStart(4,'0')}-uploaded.${ext}`;files.push({name:path,data:bytes});assetCache.set(value,path);return path;}let url;try{url=new URL(value,projectAssetBase||location.href);}catch{return value;}if(!['http:','https:'].includes(url.protocol))return value; if(url.origin!==location.origin && !value.startsWith('../')&&!value.startsWith('./'))return value;
      try{const r=await fetch(url);if(!r.ok)throw new Error(`HTTP ${r.status}`);const bytes=new Uint8Array(await r.arrayBuffer());const ext=(url.pathname.split('.').pop()||'bin').replace(/[^a-z0-9]/gi,'').slice(0,8)||'bin';const path=`assets/${String(++n).padStart(4,'0')}-${safeId(url.pathname.split('/').pop()||'media')}.${ext}`;files.push({name:path,data:bytes});assetCache.set(value,path);return path;}catch(err){throw new Error(`Не удалось включить ресурс «${value}» в пакет: ${err.message}`);}}
    async function walk(node,key=''){if(Array.isArray(node)){for(let i=0;i<node.length;i++){if(['frames','gallery'].includes(key)&&typeof node[i]==='string')node[i]=await addAsset(node[i]);else await walk(node[i],key);}return node;}if(!node||typeof node!=='object')return node;for(const k of Object.keys(node)){if(assetKeys.has(k)&&typeof node[k]==='string')node[k]=await addAsset(node[k]);else if(['frames','gallery'].includes(k)&&Array.isArray(node[k]))node[k]=await walk(node[k],k);else await walk(node[k],k);}return node;}
    await walk(output);files.unshift({name:'project.json',data:new TextEncoder().encode(JSON.stringify(output,null,2)+'\n')});
    for(const path of ['viewer/index.html','viewer/viewer.js','viewer/viewer.css','engine/pannellum/pannellum.js','engine/pannellum/pannellum.css','engine/pannellum/LICENSE.txt']){const r=await fetch(new URL('../'+path,location.href));if(!r.ok)throw new Error(`Не удалось включить ${path}`);files.push({name:path,data:new Uint8Array(await r.arrayBuffer())});}
    files.push({name:'index.html',data:new TextEncoder().encode('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>360° тур</title><style>html,body{margin:0;width:100%;height:100%;background:#101714}iframe{display:block;width:100%;height:100%;border:0}</style><iframe src="viewer/index.html?project=../project.json" allowfullscreen title="360° тур"></iframe></html>')});files.push({name:'embed-snippet.html',data:new TextEncoder().encode('<iframe src="https://YOUR-DOMAIN.example/TOUR-PATH/viewer/index.html?project=../project.json" title="360° тур" loading="lazy" allowfullscreen style="width:100%;height:720px;border:0"></iframe>')});files.push({name:'README-PUBLISH.txt',data:new TextEncoder().encode('Статический пакет 360 Tour Platform.\nЗапустите локальный HTTP-сервер из корня архива и откройте index.html.\nВстраивание: используйте embed-snippet.html, заменив YOUR-DOMAIN и TOUR-PATH.\nДля публикации разместите все файлы архива на одном web-хостинге, сохранив структуру каталогов.\nПубличный URL появляется после размещения архива на выбранном вами хостинге; сам редактор сервер не создаёт.\n')});return files;
  }
  async function exportProject() {
    try {
      clearTimeout(autosaveTimer);syncActiveOverview();
      const errors=validateProjectReferences(project);if(errors.length){const ok=confirm(`Найдены проблемы целостности (${errors.length}). Экспорт всё равно продолжить?\n\n${errors.slice(0,12).join('\n')}`);if(!ok){$('save-status').textContent=`Экспорт остановлен: ${errors.length} проблем`;return;}}
      await saveAutosave();const files=await collectPublishFiles();const blob=zipStore(files);const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${safeId(project.id||'tour')}-publish.zip`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);$('save-status').textContent=`Пакет Viewer экспортирован · ${files.length} файлов · ${(blob.size/1024/1024).toFixed(1)} МБ`;
    } catch (error) { $('save-status').textContent='Не удалось экспортировать пакет: '+error.message;console.error('Publish package export failed',error);alert('Не удалось собрать пакет. '+error.message); }
  }

  $('export-button').addEventListener(
    'click',
    exportProject
  );

  $('footer-export').addEventListener(
    'click',
    exportProject
  );

  $('import-file').addEventListener(
    'change',
    async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      try {
        let parsed; if(file.name.toLowerCase().endsWith('.zip')){const entries=await unzipStore(new Uint8Array(await file.arrayBuffer()));const pj=entries.find(x=>x.name==='project.json');if(!pj)throw new Error('В ZIP не найден project.json');parsed=JSON.parse(new TextDecoder().decode(pj.data));for(const entry of entries){if(entry.name.startsWith('assets/')){const ref=entry.name;const mime=({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',ogg:'video/ogg'})[entry.name.split('.').pop().toLowerCase()]||'application/octet-stream';let binary='';for(let i=0;i<entry.data.length;i+=0x8000)binary+=String.fromCharCode(...entry.data.subarray(i,i+0x8000));const dataUrl=`data:${mime};base64,${btoa(binary)}`;replaceAssetReference(parsed,ref,dataUrl);}}}else parsed=JSON.parse(await file.text());

        if (!Array.isArray(parsed.scenes)) {
          throw new Error('В JSON не найден массив scenes.');
        }
        if (!parsed.id || !/^[a-zA-Z0-9_-]+$/.test(String(parsed.id))) {
          throw new Error('У проекта должен быть ID из латинских букв, цифр, дефиса или подчёркивания.');
        }
        parsed.viewer ||= {}; parsed.maps ||= []; parsed.cards ||= []; parsed.overview ||= { title: 'Осмотрите проект', description: '', frames: [] }; parsed.objects ||= []; parsed.showrooms ||= [];
        activeOverviewSceneId = null;
        normalizeOverviewModel(parsed);
        const modelErrors = validateProjectReferences(parsed);
        if (modelErrors.length) {
          activeOverviewSceneId = project.activeOverviewSceneId || project.overviewScenes?.[0]?.id || null;
          const details = modelErrors.slice(0, 8).map(message => `• ${message}`).join('\n');
          const remainder = modelErrors.length > 8 ? `\n…и ещё ${modelErrors.length - 8}` : '';
          throw new Error(`Структура проекта содержит ошибки:\n${details}${remainder}`);
        }

        project = parsed;
        projectRevision = 0; savedRevision = 0;
        projectAssetBase = project.id === 'demo-tour' ? demoProjectUrl : new URL(`../projects/${safeId(project.id)}/project.json`, location.href);
        project.viewer ||= {};
        project.maps ||= [];
        project.cards ||= [];
        project.overview ||= { title: "Осмотрите проект", description: "", frames: [] };
        project.objects ||= [];
        project.showrooms ||= [];

        activeSceneId =
          project.startSceneId ||
          project.scenes[0]?.id ||
          null;

        dirty = true;
        projectRevision++;
        clearTimeout(autosaveTimer);
        await saveAutosave();
        updateViewerPreviewLink();

        $('save-status').textContent =
          `Загружен файл: ${file.name}. Сохранено локально.`;

        renderAll();
        switchTab('project');
      } catch (err) {
        alert(
          `Не удалось открыть проект: ${err.message}`
        );
      }

      e.target.value = '';
    }
  );

  document.querySelectorAll('.main-nav .tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });
  $('open-viewer-preview')?.addEventListener('click', openViewerPreview);
  window.addEventListener('resize', () => { try { editorViewer?.resize?.(); } catch {} });
  document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) { clearTimeout(autosaveTimer); saveAutosave().catch(error => { $('save-status').textContent = 'Ошибка автосохранения: ' + error.message; }); } });

  async function loadDefault() {
    try {
      const response = await fetch(
        '../projects/demo-tour/project.json'
      );

      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }

      project = await response.json();
      projectAssetBase = demoProjectUrl;
      activeOverviewSceneId=null; normalizeOverviewModel(project);

      activeSceneId =
        project.startSceneId ||
        project.scenes[0]?.id ||
        null;

      $('save-status').textContent =
        'Загружен демонстрационный проект.';
    } catch {
      project = clone(defaultProject);
      projectAssetBase = demoProjectUrl;
      activeSceneId = null;

      $('save-status').textContent =
        'Создан пустой проект. Откройте JSON или добавьте сцены.';
    }

    // Последняя локальная версия имеет приоритет
    // над демонстрационным проектом.
    projectAssetBase ||= demoProjectUrl;
    normalizeOverviewModel(project);
    await restoreAutosave();
    normalizeOverviewModel(project);
    updateViewerPreviewLink();
    renderAll();
  }

  loadDefault();
})();
