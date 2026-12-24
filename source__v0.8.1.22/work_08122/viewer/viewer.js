(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const projectUrl = params.get('project') || '../projects/demo-tour/project.json';
  const requestedProjectId = params.get('projectId');
  const ui = Object.fromEntries(['app-shell','overview-view','showroom-view','overview-image-wrap','overview-image','object-hotspots','project-title','project-subtitle','overview-heading','overview-description','frame-counter','loading-state','error-state','object-card','object-card-image','object-card-gallery','object-card-modules','object-card-title','object-card-body','object-card-close','card-backdrop','open-showroom','return-overview','back-to-card','showroom-project-title','showroom-scene-title','scene-dock','map-toggle','map-panel','map-close','map-canvas','map-image','map-markers','map-select','panorama-card-media','panorama-card','panorama-card-title','panorama-card-body','panorama-card-close','overview-fullscreen','showroom-fullscreen'].map(id=>[id,$(id)]));
  let project, projectBase, frameIndex=0, pointerStart=null, activeObject=null, viewer=null, activeSceneId=null, lastCardObject=null, mapClosedByUser=false, activeOverviewSceneId=null, activeShowroomSceneIds=[];
  const asset = p => new URL(p, projectBase).href;
  const safeExternalUrl = value => {try{const u=new URL(String(value||''),location.href);return ['http:','https:'].includes(u.protocol)?u.href:'';}catch{return '';}};
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function fail(message){ui['loading-state'].hidden=true;ui['error-state'].textContent=message;ui['error-state'].hidden=false;}
  function currentOverview(){const scene=(project.overviewScenes||[]).find(s=>s.id===activeOverviewSceneId);return scene||project.overview||{};}
  function currentObjects(){const scene=(project.overviewScenes||[]).find(s=>s.id===activeOverviewSceneId);if(scene)return Array.isArray(scene.objects)?scene.objects:[];return Array.isArray(project.objects)?project.objects:[];}
  function currentFrames(){return currentOverview()?.frames||[];}
  function frameUrl(index){return asset(currentFrames()[index]);}
  function preload(index){if(index<0||index>=currentFrames().length)return;const img=new Image();img.src=frameUrl(index);}
  function renderFrame(index){const frames=currentFrames();if(!frames.length){ui['overview-image'].removeAttribute('src');fail('В выбранной обзорной сцене нет кадров. Добавьте изображения в редакторе.');return;}frameIndex=(index+frames.length)%frames.length;const img=ui['overview-image'];img.classList.add('frame-changing');img.ontransitionend=null;img.onerror=()=>{img.classList.remove('frame-changing');fail(`Не удалось загрузить кадр: ${frames[frameIndex]}`);};img.onload=()=>{syncHotspotBounds();window.setTimeout(()=>img.classList.remove('frame-changing'),150);};img.src=frameUrl(frameIndex);ui['frame-counter'].textContent=`${String(frameIndex+1).padStart(2,'0')} / ${String(frames.length).padStart(2,'0')}`;renderObjectHotspots();preload((frameIndex+1)%frames.length);preload((frameIndex-1+frames.length)%frames.length);}
  function hitAreaFor(object){const areas=object.hitAreas;if(Array.isArray(areas)&&areas.length)return areas[frameIndex]||areas[areas.length-1];return object.hitArea||null;}
  function syncHotspotBounds(){const img=ui['overview-image'],wrap=ui['overview-image-wrap'],layer=ui['object-hotspots'];const w=wrap.clientWidth,h=wrap.clientHeight,nw=img.naturalWidth,nh=img.naturalHeight;if(!w||!h||!nw||!nh){layer.style.left='0px';layer.style.top='0px';layer.style.right='auto';layer.style.bottom='auto';layer.style.width=`${w}px`;layer.style.height=`${h}px`;return;}const scale=Math.max(w/nw,h/nh),rw=nw*scale,rh=nh*scale;layer.style.left=`${(w-rw)/2}px`;layer.style.top=`${(h-rh)/2}px`;layer.style.right='auto';layer.style.bottom='auto';layer.style.width=`${rw}px`;layer.style.height=`${rh}px`;}
  function markerPositionForFrame(marker,index){const keys=[...(marker?.keyframes||[])].filter(k=>Number.isFinite(k.frameIndex)&&Number.isFinite(k.x)&&Number.isFinite(k.y)).sort((a,b)=>a.frameIndex-b.frameIndex);if(!keys.length)return{x:Number(marker?.x)||0,y:Number(marker?.y)||0};const exact=keys.find(k=>k.frameIndex===index);if(exact)return{x:exact.x,y:exact.y};const before=[...keys].reverse().find(k=>k.frameIndex<index),after=keys.find(k=>k.frameIndex>index);if(!before)return{x:keys[0].x,y:keys[0].y};if(!after)return{x:keys[keys.length-1].x,y:keys[keys.length-1].y};const t=(index-before.frameIndex)/(after.frameIndex-before.frameIndex);return{x:before.x+(after.x-before.x)*t,y:before.y+(after.y-before.y)*t};}
  function polygonForFrame(obj,index){const base=obj?.polygon||{};const keys=[...(base.keyframes||[])].sort((a,b)=>a.frameIndex-b.frameIndex);if(!keys.length)return base;const exact=keys.find(k=>k.frameIndex===index);if(exact)return exact;const before=[...keys].reverse().find(k=>k.frameIndex<index),after=keys.find(k=>k.frameIndex>index);if(!before)return keys[0];if(!after)return keys[keys.length-1];const a=before.points||[],b=after.points||[];if(a.length!==b.length)return index-before.frameIndex<=after.frameIndex-index?before:after;const t=(index-before.frameIndex)/(after.frameIndex-before.frameIndex);return{closed:before.closed,points:a.map((p,i)=>({x:p.x+(b[i].x-p.x)*t,y:p.y+(b[i].y-p.y)*t}))};}
  function renderObjectHotspots(){
    syncHotspotBounds();const layer=ui['object-hotspots'];layer.replaceChildren();
    const markerLayer=document.createElement('div');markerLayer.className='overview-marker-layer';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('class','overview-contour-overlay');svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');svg.style.pointerEvents='none';
    currentObjects().forEach(obj=>{
      const framePolygon=polygonForFrame(obj,frameIndex);
      if(framePolygon?.closed&&framePolygon.points?.length>=3){
        const poly=document.createElementNS('http://www.w3.org/2000/svg','polygon');poly.style.pointerEvents='auto';poly.setAttribute('points',framePolygon.points.map(p=>`${p.x*1000},${p.y*1000}`).join(' '));poly.setAttribute('fill',obj.fillColor||obj.outlineColor||'#b9e2d0');poly.setAttribute('fill-opacity',String(clamp(Number(obj.fillOpacity??18),0,100)/100));poly.setAttribute('stroke',obj.outlineColor||'#b9e2d0');poly.setAttribute('stroke-width','3');poly.setAttribute('vector-effect','non-scaling-stroke');poly.setAttribute('class','overview-object-contour');poly.setAttribute('pointer-events','all');poly.style.pointerEvents='all';poly.setAttribute('role','button');poly.setAttribute('tabindex','0');poly.addEventListener('pointerdown',e=>e.stopPropagation());poly.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openObject(obj.id);});poly.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openObject(obj.id);}});
        const showLabel=()=>{let tip=layer.querySelector('.contour-hover-label');if(!tip){tip=document.createElement('div');tip.className='contour-hover-label';layer.append(tip);}tip.textContent=obj.label||obj.title||'Открыть карточку';const lr=layer.getBoundingClientRect(),points=framePolygon.points||[],cx=points.reduce((a,p)=>a+p.x,0)/points.length,cy=points.reduce((a,p)=>a+p.y,0)/points.length;tip.style.left=`${Math.max(8,Math.min(lr.width-160,cx*lr.width))}px`;tip.style.top=`${Math.max(8,cy*lr.height-38)}px`;tip.hidden=false;};
        const hideLabel=()=>{const tip=layer.querySelector('.contour-hover-label');if(tip)tip.hidden=true;};poly.addEventListener('pointerenter',showLabel);poly.addEventListener('pointermove',showLabel);poly.addEventListener('pointerleave',hideLabel);poly.addEventListener('focus',showLabel);poly.addEventListener('blur',hideLabel);
        const title=document.createElementNS('http://www.w3.org/2000/svg','title');title.textContent=obj.label||obj.title||'Открыть карточку';poly.append(title);svg.append(poly);
      } else {
        const a=hitAreaFor(obj);if(!a)return;const b=document.createElement('button');b.className='object-hotspot';b.textContent='';b.setAttribute('aria-label',obj.label||obj.title||'Подробнее');b.style.left=`${a.x*100}%`;b.style.top=`${a.y*100}%`;b.style.width=`${a.w*100}%`;b.style.height=`${a.h*100}%`;b.style.setProperty('--outline-color',obj.outlineColor||'#b9e2d0');b.addEventListener('click',e=>{e.stopPropagation();openObject(obj.id);});layer.append(b);
      }
    });
    layer.prepend(svg);
    (currentOverview()?.transitions||[]).forEach(tr=>{const b=document.createElement('button');b.className='overview-transition-marker';b.textContent='↗';b.title=tr.label||'Перейти к обзору';b.setAttribute('aria-label',tr.label||'Перейти к обзору');b.style.left=`${tr.x*100}%`;b.style.top=`${tr.y*100}%`;b.addEventListener('pointerdown',e=>e.stopPropagation());b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();switchOverview(tr.targetSceneId);});markerLayer.append(b);});
    (currentOverview()?.markers||[]).filter(m=>!m.disabled).forEach(m=>{const pos=markerPositionForFrame(m,frameIndex);const b=document.createElement('button');b.className='overview-navigation-marker';b.textContent='●';b.title=m.label||'Перейти';b.setAttribute('aria-label',m.label||'Перейти');b.style.left=`${pos.x*100}%`;b.style.top=`${pos.y*100}%`;b.addEventListener('pointerdown',e=>e.stopPropagation());b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();activateOverviewMarker(m);});markerLayer.append(b);});
    layer.append(markerLayer);
  }
  function activateOverviewMarker(marker){const id=marker.targetId;if(!id)return;switch(marker.targetType){case 'showroom':enterShowroomById(id);break;case 'overview':switchOverview(id);break;case 'panorama':{const sh=(project.showrooms||[]).find(x=>x.id===marker.targetShowroomId&&(x.sceneIds||[]).includes(id))||(project.showrooms||[]).find(x=>(x.sceneIds||[]).includes(id));if(sh)enterShowroomById(sh.id,id);else fail('Эта панорама пока не включена ни в один шоурум.');break;}case 'object':openObject(id);break;case 'card':openProjectCard(id);break;}}
  function switchOverview(id){const sc=(project.overviewScenes||[]).find(x=>x.id===id);if(!sc)return;activeOverviewSceneId=id;frameIndex=sc.startFrame||0;ui['overview-heading'].textContent=sc.title||sc.name||'Обзор';ui['overview-description'].textContent=sc.description||'';renderFrame(frameIndex);}

  function renderCardExtras(container,card){
    const videoUrl=videoEmbedUrl(card.video);if(videoUrl){const wrap=document.createElement('section');wrap.className='object-module card-extra-media';const heading=document.createElement('h3');heading.textContent='Видео';wrap.append(heading);if(/youtube-nocookie\.com\/embed|player\.vimeo\.com\/video/.test(videoUrl)){const frame=document.createElement('iframe');frame.src=videoUrl;frame.title='Видео';frame.loading='lazy';frame.allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';frame.allowFullscreen=true;wrap.append(frame);}else if(/^data:video\/(mp4|webm|ogg);base64,/i.test(videoUrl)||/\.(mp4|webm|ogg)(?:$|[?#])/i.test(videoUrl)){const v=document.createElement('video');v.src=videoUrl;v.controls=true;v.playsInline=true;v.preload='metadata';wrap.append(v);}else{const a=document.createElement('a');a.href=videoUrl;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Открыть видео';wrap.append(a);}container.append(wrap);}
    const link=safeExternalUrl(card.link);if(link){const a=document.createElement('a');a.className='card-media-link';a.href=link;a.target='_blank';a.rel='noopener noreferrer';a.textContent=card.linkLabel||'Подробнее';container.append(a);}
  }
  function openObject(id){const obj=currentObjects().find(x=>x.id===id)||(project.objects||[]).find(x=>x.id===id)||(project.overviewScenes||[]).flatMap(s=>s.objects||[]).find(x=>x.id===id);if(!obj){console.warn('Overview object not found for card:',id);return;}activeObject=obj;lastCardObject=obj;ui['object-card-title'].textContent=obj.title||'';ui['object-card-body'].textContent=obj.body||'';ui['object-card-image'].style.backgroundImage=obj.image?`url(${JSON.stringify(asset(obj.image))})`:'';const gallery=ui['object-card-gallery'];gallery.replaceChildren();(obj.gallery||[]).forEach((src,i)=>{const im=document.createElement('img');im.src=asset(src);im.alt=`Изображение ${i+1}`;im.onerror=()=>{im.alt='Изображение недоступно';im.classList.add('image-load-error')};im.addEventListener('click',()=>ui['object-card-image'].style.backgroundImage=`url(${JSON.stringify(asset(src))})`);gallery.append(im);});const modules=ui['object-card-modules'];modules.replaceChildren();(obj.modules||[]).forEach(m=>{if(!m.title&&!m.value)return;const block=document.createElement('section');block.className='object-module';const h=document.createElement('h3');h.textContent=m.title||'';const v=document.createElement('p');v.textContent=m.value||'';block.append(h,v);modules.append(block);});renderCardExtras(modules,obj);ui['open-showroom'].hidden=!obj.showroomId;ui['object-card'].hidden=false;}
  function videoEmbedUrl(value){
    const raw=String(value||'').trim();if(!raw)return '';if(/^data:video\/(mp4|webm|ogg);base64,/i.test(raw))return raw;
    const url=safeExternalUrl(raw);if(!url)return '';
    try{const u=new URL(url);const host=u.hostname.toLowerCase().replace(/^www\./,'');
      if(host==='youtu.be'){const id=u.pathname.split('/').filter(Boolean)[0];return id?`https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`:'';}
      if(host==='youtube.com'||host==='m.youtube.com'||host==='youtube-nocookie.com'){
        let id=u.searchParams.get('v');const parts=u.pathname.split('/').filter(Boolean);
        if(!id&&['embed','shorts','live'].includes(parts[0]))id=parts[1];
        if(id)return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
        if(parts[0]==='embed'&&parts[1])return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(parts[1])}`;
      }
      if(host==='vimeo.com'||host==='player.vimeo.com'){const parts=u.pathname.split('/').filter(Boolean);const id=parts.at(-1);return id&&/^\d+$/.test(id)?`https://player.vimeo.com/video/${id}`:'';}
      return url;
    }catch{return '';}
  }
  function renderCardMedia(container,card){
    container.replaceChildren();
    const addImage=(src,index,primary=false)=>{if(!src)return null;const img=document.createElement('img');img.src=asset(src);img.alt=`Изображение ${index+1}`;img.loading='lazy';img.onerror=()=>{img.remove();};if(!primary){img.className='card-media-thumb';img.tabIndex=0;const activate=()=>{let main=container.querySelector('.card-media-main');if(!main){main=document.createElement('img');main.className='card-media-main';const gallery=container.querySelector('.card-media-gallery');container.insertBefore(main,gallery||container.firstChild);}main.src=img.src;main.alt=img.alt;};img.addEventListener('click',activate);img.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate();}});}else img.className='card-media-main';return img;};
    const main=addImage(card.image,0,true);if(main)container.append(main);
    const images=Array.isArray(card.gallery)?card.gallery:[];
    if(images.length){const gallery=document.createElement('div');gallery.className='card-media-gallery';images.forEach((src,i)=>{const img=addImage(src,i+(card.image?1:0),false);if(img)gallery.append(img);});if(gallery.childElementCount)container.append(gallery);}
    if(card.video){const wrap=document.createElement('div');wrap.className='card-media-video';const url=videoEmbedUrl(card.video);if(url&&/youtube-nocookie\.com\/embed|player\.vimeo\.com\/video/.test(url)){const frame=document.createElement('iframe');frame.src=url;frame.title='Видео';frame.loading='lazy';frame.allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';frame.allowFullscreen=true;wrap.append(frame);}else if(url&&(/^data:video\/(mp4|webm|ogg);base64,/i.test(url)||/\.(mp4|webm|ogg)(?:$|[?#])/i.test(url))){const video=document.createElement('video');video.src=url;video.controls=true;video.playsInline=true;video.preload='metadata';wrap.append(video);}else if(url){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Открыть видео';wrap.append(a);}else{const note=document.createElement('span');note.textContent='Не удалось распознать адрес видео. Укажите ссылку YouTube, Vimeo или прямой MP4/WebM.';wrap.append(note);}container.append(wrap);}
    const link=safeExternalUrl(card.link);if(link){const a=document.createElement('a');a.href=link;a.target='_blank';a.rel='noopener noreferrer';a.textContent=card.linkLabel||'Подробнее';a.className='card-media-link';container.append(a);}
  }
  function openProjectCard(id){const card=(project.cards||[]).find(x=>x.id===id);if(!card)return;activeObject=null;lastCardObject=null;ui['object-card-title'].textContent=card.title||'Информация';ui['object-card-body'].textContent=card.body||'';ui['object-card-image'].style.backgroundImage=card.image?`url(${JSON.stringify(asset(card.image))})`:'';const gallery=ui['object-card-gallery'];gallery.replaceChildren();(card.gallery||[]).forEach((src,i)=>{const im=document.createElement('img');im.src=asset(src);im.alt=`Изображение ${i+1}`;im.onerror=()=>im.remove();im.addEventListener('click',()=>ui['object-card-image'].style.backgroundImage=`url(${JSON.stringify(asset(src))})`);gallery.append(im);});const modules=ui['object-card-modules'];modules.replaceChildren();renderCardExtras(modules,card);ui['open-showroom'].hidden=true;ui['object-card'].hidden=false;}
  function closeObjectCard(){ui['object-card'].hidden=true;}
  function showOverview(){ui['showroom-view'].hidden=true;ui['overview-view'].hidden=false;closeObjectCard();}
  function activatePanoramaHotspot(h){
    if(h.type==='scene'&&h.targetSceneId){
      if(activeShowroomSceneIds.includes(h.targetSceneId))goToScene(h.targetSceneId);
      else{
        const targetShowroom=(project.showrooms||[]).find(sh=>(sh.sceneIds||[]).includes(h.targetSceneId));
        if(targetShowroom)enterShowroomById(targetShowroom.id,h.targetSceneId);
        else fail('Целевая панорама не включена ни в один шоурум.');
      }
    }else if(h.type==='info'&&h.cardId){
      showPanoramaCard(h.cardId);
    }
  }
  function makeHotspots(scene){
    return(scene.hotspots||[]).map(h=>({
      id:h.id,type:'info',pitch:Number(h.pitch)||0,yaw:Number(h.yaw)||0,
      text:h.title||(h.type==='scene'?'Переход':'Информация'),
      cssClass:h.type==='scene'?'pnlm-hotspot pnlm-scene':'pnlm-hotspot pnlm-info',
      createTooltipFunc:(hotSpotDiv)=>{
        hotSpotDiv.dataset.hotspotId=h.id;
        hotSpotDiv.setAttribute('role','button');
        hotSpotDiv.setAttribute('tabindex','0');
        hotSpotDiv.setAttribute('aria-label',h.title||(h.type==='scene'?'Перейти к панораме':'Открыть информационную карточку'));
        hotSpotDiv.title=h.title||(h.type==='scene'?'Перейти к панораме':'Открыть информацию');
        hotSpotDiv.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();activatePanoramaHotspot(h);});
        hotSpotDiv.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activatePanoramaHotspot(h);}});
      }
    }));
  }
  function showPanoramaCard(id){const c=project.cards?.find(x=>x.id===id);if(!c)return;ui['panorama-card-title'].textContent=c.title||'';ui['panorama-card-body'].textContent=c.body||'';renderCardMedia(ui['panorama-card-media'],c);ui['panorama-card'].hidden=false;}
  function renderDock(){ui['scene-dock'].replaceChildren();project.scenes.filter(s=>activeShowroomSceneIds.includes(s.id)).forEach(s=>{const b=document.createElement('button');b.className='scene-button'+(s.id===activeSceneId?' active':'');b.textContent=s.title;b.addEventListener('click',()=>goToScene(s.id));ui['scene-dock'].append(b);});}
  let selectedMapId=null;
  function renderMap(){const active=project.scenes.find(s=>s.id===activeSceneId);const available=(project.maps||[]).filter(m=>m.image&&activeShowroomSceneIds.some(id=>project.scenes.find(s=>s.id===id)?.mapPosition?.mapId===m.id));const activeMapId=active?.mapPosition?.mapId;const chosen=available.find(m=>m.id===selectedMapId)||available.find(m=>m.id===activeMapId)||available[0];if(project.viewer?.showMap===false||!chosen){ui['map-toggle'].hidden=true;ui['map-panel'].hidden=true;return;}selectedMapId=chosen.id;ui['map-toggle'].hidden=false;ui['map-panel'].hidden=mapClosedByUser;const sel=ui['map-select'];sel.replaceChildren();available.forEach(m=>{const label=[m.building,m.level,m.zone,m.title||m.name||m.id].filter(Boolean).join(' · ');sel.add(new Option(label,m.id));});sel.value=selectedMapId;const map=available.find(m=>m.id===selectedMapId)||chosen;ui['map-image'].onload=()=>{if(ui['map-image'].naturalWidth&&ui['map-image'].naturalHeight)ui['map-canvas'].style.aspectRatio=`${ui['map-image'].naturalWidth} / ${ui['map-image'].naturalHeight}`;};if(ui['map-image'].dataset.mapId!==map.id){ui['map-image'].dataset.mapId=map.id;ui['map-image'].src=asset(map.image);}ui['map-markers'].replaceChildren();project.scenes.filter(s=>activeShowroomSceneIds.includes(s.id)).forEach((sc,i)=>{if(!sc.mapPosition||sc.mapPosition.mapId!==map.id)return;const b=document.createElement('button');b.className='map-marker'+(sc.id===activeSceneId?' active':'');b.style.left=`${Number(sc.mapPosition.x??.5)*100}%`;b.style.top=`${Number(sc.mapPosition.y??.5)*100}%`;b.textContent=String(i+1);b.title=sc.title;b.setAttribute('aria-label',sc.title||'Открыть панораму');b.addEventListener('click',()=>goToScene(sc.id));ui['map-markers'].append(b);});}
  function goToScene(id){const s=project.scenes.find(x=>x.id===id);if(!s||!viewer||!activeShowroomSceneIds.includes(id))return;activeSceneId=id;if(s.mapPosition?.mapId)selectedMapId=s.mapPosition.mapId;viewer.loadScene(id,s.initialView?.pitch??0,s.initialView?.yaw??0,s.initialView?.hfov??100);ui['showroom-scene-title'].textContent=s.title;ui['panorama-card'].hidden=true;renderDock();renderMap();}
  function enterShowroom(){const obj=activeObject;if(!obj?.showroomId)return;enterShowroomById(obj.showroomId);}
  function enterShowroomById(showroomId,preferredSceneId=null){mapClosedByUser=false;const showroom=project.showrooms?.find(s=>s.id===showroomId);if(!showroom){fail('Не найден выбранный шоурум.');return;}const linkedScenes=project.scenes.filter(s=>(showroom.sceneIds||[]).includes(s.id));const scenes=linkedScenes.filter(s=>!!s.panorama);if(!scenes.length){fail('В этом шоуруме пока нет панорам с выбранными изображениями. Добавьте панораму в редакторе.');return;}activeShowroomSceneIds=scenes.map(s=>s.id);activeSceneId=preferredSceneId&&activeShowroomSceneIds.includes(preferredSceneId)?preferredSceneId:(activeShowroomSceneIds.includes(showroom.startSceneId)?showroom.startSceneId:scenes[0].id);ui['overview-view'].hidden=true;ui['showroom-view'].hidden=false;ui['object-card'].hidden=true;ui['showroom-project-title'].textContent=project.title;ui['showroom-scene-title'].textContent=scenes.find(s=>s.id===activeSceneId)?.title||'';const sceneMap=Object.fromEntries(scenes.map(s=>[s.id,{type:s.multires?'multires':'equirectangular',panorama:asset(s.panorama),...(s.multires?{multiRes:{basePath:new URL(s.multires.basePath,projectBase).href,path:s.multires.path||'%l/%s%y_%x',extension:s.multires.extension||'jpg',tileResolution:Number(s.multires.tileResolution)||512,maxLevel:Number(s.multires.maxLevel)||5}}:{}),yaw:s.initialView?.yaw??0,pitch:s.initialView?.pitch??0,hfov:s.initialView?.hfov??100,hotSpots:makeHotspots(s)}]));if(viewer){try{viewer.destroy();}catch(e){}}viewer=pannellum.viewer('panorama',{default:{firstScene:activeSceneId,sceneFadeDuration:400,autoLoad:true,showControls:false,compass:false},scenes:sceneMap});viewer.on('load',()=>{ui['loading-state'].hidden=true;ui['error-state'].hidden=true;});viewer.on('error',err=>fail(`Не удалось загрузить панораму: ${err||'проверьте файл'}`));viewer.on('scenechange',id=>{activeSceneId=id;const s=scenes.find(x=>x.id===id);if(s){ui['showroom-scene-title'].textContent=s.title;if(s.mapPosition?.mapId)selectedMapId=s.mapPosition.mapId;}renderDock();renderMap();});renderDock();renderMap();}
  function bind(){const wrap=ui['overview-image-wrap'];const stopNativeDrag=e=>{e.preventDefault();};wrap.addEventListener('dragstart',stopNativeDrag,true);wrap.addEventListener('selectstart',stopNativeDrag,true);ui['overview-image'].addEventListener('dragstart',stopNativeDrag);ui['overview-image'].addEventListener('pointerdown',e=>{if(e.button===0)e.preventDefault();});wrap.addEventListener('pointerdown',e=>{if(e.target.closest('button, .overview-object-contour, a'))return;if(e.button!==undefined&&e.button!==0)return;e.preventDefault();pointerStart={x:e.clientX,lastX:e.clientX,accumulatedX:0,pointerId:e.pointerId};wrap.classList.add('dragging');try{wrap.setPointerCapture(e.pointerId);}catch(err){console.debug('Pointer capture unavailable; using window-level move tracking.',err);}});wrap.addEventListener('pointermove',e=>{if(!pointerStart||e.pointerId!==pointerStart.pointerId)return;e.preventDefault();const dx=e.clientX-pointerStart.lastX;pointerStart.lastX=e.clientX;if(Math.abs(e.clientX-pointerStart.x)>4){pointerStart.accumulatedX+=dx;const configured=Number(currentOverview()?.dragSensitivityPx);const pixelsPerFrame=Number.isFinite(configured)&&configured>0?Math.max(8,Math.min(600,configured)):80;const steps=Math.floor(Math.abs(pointerStart.accumulatedX)/pixelsPerFrame);if(steps>0){const direction=pointerStart.accumulatedX<0?1:-1;renderFrame(frameIndex+direction*steps);pointerStart.accumulatedX-=Math.sign(pointerStart.accumulatedX)*steps*pixelsPerFrame;}}});const end=e=>{if(e&&pointerStart&&e.pointerId!==undefined&&e.pointerId!==pointerStart.pointerId)return;pointerStart=null;wrap.classList.remove('dragging');};wrap.addEventListener('pointerup',end);wrap.addEventListener('pointercancel',end);wrap.addEventListener('lostpointercapture',end);ui['object-card-close'].addEventListener('click',closeObjectCard);ui['card-backdrop'].addEventListener('click',closeObjectCard);ui['return-overview'].addEventListener('click',showOverview);ui['open-showroom'].addEventListener('click',enterShowroom);ui['back-to-card'].addEventListener('click',()=>{ui['showroom-view'].hidden=true;ui['overview-view'].hidden=false;if(lastCardObject){activeObject=lastCardObject;openObject(lastCardObject.id);}});ui['map-select'].addEventListener('change',()=>{selectedMapId=ui['map-select'].value;renderMap();});ui['map-toggle'].addEventListener('click',()=>{ui['map-panel'].hidden=!ui['map-panel'].hidden;mapClosedByUser=ui['map-panel'].hidden;});ui['map-close'].addEventListener('click',()=>{ui['map-panel'].hidden=true;mapClosedByUser=true;});ui['panorama-card-close'].addEventListener('click',()=>ui['panorama-card'].hidden=true);ui['overview-fullscreen'].addEventListener('click',toggleFullscreen);ui['showroom-fullscreen'].addEventListener('click',toggleFullscreen);window.addEventListener('resize',syncHotspotBounds);window.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!ui['object-card'].hidden)closeObjectCard();else if(!ui['showroom-view'].hidden)showOverview();}});}
  function applyViewerSettings(){const v=project.viewer||{};document.querySelectorAll('.topbar .brand').forEach(el=>{el.hidden=v.showProjectTitle===false;});ui['scene-dock'].hidden=v.showSceneList===false;ui['map-toggle'].hidden=v.showMap===false;ui['showroom-fullscreen'].hidden=v.showFullscreen===false;ui['overview-fullscreen'].hidden=v.showFullscreen===false;document.getElementById('app-shell').classList.toggle('hide-hotspot-labels',v.showHotspotLabels===false);}
  function toggleFullscreen(){const el=ui['app-shell'];if(!document.fullscreenElement)el.requestFullscreen?.();else document.exitFullscreen?.();}
  async function readLocalProject(projectId){
    if(!projectId || !('indexedDB' in window)) return null;
    const db = await new Promise((resolve,reject)=>{
      const req=indexedDB.open('360-tour-editor',3);
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error||new Error('Не удалось открыть локальное хранилище редактора'));
      req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains('projects'))d.createObjectStore('projects');if(!d.objectStoreNames.contains('backups'))d.createObjectStore('backups');};
    });
    try {
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('projects','readonly');
        const req=tx.objectStore('projects').get(`project:${projectId}`);
        req.onsuccess=()=>resolve(req.result?.project||null);
        req.onerror=()=>reject(req.error||new Error('Не удалось прочитать сохранённый проект'));
      });
    } finally { db.close(); }
  }
  async function init(){try{
    const projectId=requestedProjectId || (!params.has('project')?(()=>{try{return localStorage.getItem('360-tour-last-project-id')}catch{return null}})():null);
    if(projectId){
      try {
        project=await readLocalProject(projectId);
      } catch(storageError) {
        console.warn('Не удалось прочитать локальный проект; пробую JSON-файл',storageError);
      }
    }
    if(project){
      projectBase=new URL(`../projects/${encodeURIComponent(String(project.id||projectId))}/project.json`,location.href);
    } else {
      if(requestedProjectId) throw new Error(`Локальная версия проекта «${requestedProjectId}» не найдена. Откройте проект в редакторе и нажмите «Сохранить», затем откройте просмотр снова.`);
      projectBase=new URL(projectUrl,location.href);
      const r=await fetch(projectBase);
      if(!r.ok)throw new Error(`Не удалось загрузить проект (${r.status})`);
      project=await r.json();
    }
    if(!project.overviewScenes?.length&&project.overview?.frames?.length){project.overviewScenes=[{id:'overview-main',...project.overview,objects:project.objects||[],transitions:[]}];}else if(Array.isArray(project.overviewScenes)){project.overviewScenes.forEach((sc,i)=>{if(!Object.prototype.hasOwnProperty.call(sc,'objects'))sc.objects=i===0?(project.objects||[]):[];if(!Object.prototype.hasOwnProperty.call(sc,'markers'))sc.markers=i===0?(project.overview?.markers||[]):[];if(!Object.prototype.hasOwnProperty.call(sc,'transitions'))sc.transitions=i===0?(project.overview?.transitions||[]):[];});}
    activeOverviewSceneId=project.activeOverviewSceneId||project.overviewScenes?.[0]?.id||null;
    if(!currentFrames().length)throw new Error('В выбранном проекте не настроена обзорная последовательность ракурсов.');
    ui['project-title'].textContent=project.title||'Проект';ui['project-subtitle'].textContent=project.description||'Интерактивная презентация';ui['overview-heading'].textContent=currentOverview().title||currentOverview().name||'Осмотрите проект';ui['overview-description'].textContent=currentOverview().description||'Вращайте сцену и выбирайте объекты.';ui['showroom-project-title'].textContent=project.title||'Шоурум';applyViewerSettings();bind();renderFrame(currentOverview().startFrame||0);ui['loading-state'].hidden=true;
  }catch(e){fail(`${e.message}. Проверьте конфигурацию проекта и файлы изображений.`);}}
  init();
})();
