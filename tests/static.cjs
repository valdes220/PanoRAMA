const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv/dist/2020');
const root = path.resolve(__dirname, '../source__v0.8.1.22/work_08122');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const schema = JSON.parse(read('shared/project.schema.json'));
const project = JSON.parse(read('projects/demo-tour/project.json'));
const validate = new Ajv({strict:false, allErrors:true}).compile(schema);
let failures = 0;
function check(name, errors) {
  console.log((errors.length ? 'FAIL' : 'PASS') + ' ' + name);
  for (const error of errors) console.log('  ' + error);
  failures += errors.length;
}
check('Demo JSON Schema', validate(project) ? [] : validate.errors.map(e=>JSON.stringify(e)));
const media = [];
function collect(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [key,value] of Object.entries(obj)) {
    if (['panorama','image','video'].includes(key) && typeof value === 'string') media.push(value);
    if (['frames','gallery'].includes(key) && Array.isArray(value)) media.push(...value.filter(v=>typeof v==='string'));
    if (typeof value === 'object') collect(value);
  }
}
collect(project);
const missing = [...new Set(media)].filter(v=>v && !/^(data:|blob:|https?:|\/\/)/i.test(v))
  .filter(v=>!fs.existsSync(path.resolve(root,'projects/demo-tour',decodeURIComponent(v.split(/[?#]/)[0]))));
check('Demo local media (' + new Set(media).size + ' references)', missing);
for (const page of ['index.html','editor/index.html','viewer/index.html','embed-demo/index.html','tours/index.html']) {
  const html = read(page), ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(m=>m[1]);
  check(page + ' unique IDs', ids.filter((id,i)=>ids.indexOf(id)!==i));
  const refs = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)].map(m=>m[1])
    .filter(v=>v && !/^(https?:|data:|#|\/\/)/i.test(v));
  check(page + ' local links', refs.filter(v=>{
    const target = path.resolve(root,path.dirname(page),v.split(/[?#]/)[0]);
    return !fs.existsSync(target);
  }));
}
process.exitCode = failures ? 1 : 0;
