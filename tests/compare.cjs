const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function inventory(root){
  const map=new Map();
  function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const f=path.join(dir,e.name);
    if(e.isDirectory())walk(f);
    else if(e.isFile())map.set(path.relative(root,f).split(path.sep).join('/'),crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'));
  }}
  walk(root);return map;
}
const old=inventory(path.resolve(__dirname,'../source__v0.8.1.14'));
const current=inventory(path.resolve(__dirname,'../source__v0.8.1.18/work_08118'));
const result={oldFiles:old.size,currentFiles:current.size,
  added:[...current.keys()].filter(k=>!old.has(k)),
  removed:[...old.keys()].filter(k=>!current.has(k)),
  changed:[...current.keys()].filter(k=>old.has(k)&&old.get(k)!==current.get(k)),
  unchanged:[...current.keys()].filter(k=>old.get(k)===current.get(k))};
fs.writeFileSync(path.resolve(__dirname,'../reports/VERSION_COMPARISON.json'),JSON.stringify(result,null,2)+'\n');
console.log(Object.fromEntries(Object.entries(result).map(([k,v])=>[k,Array.isArray(v)?v.length:v])));
