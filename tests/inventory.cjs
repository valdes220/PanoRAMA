const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../source__v0.8.1.19/work_08119');
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const full = path.join(dir,entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile()) {
      const data = fs.readFileSync(full);
      files.push({path:path.relative(root,full).split(path.sep).join('/'),bytes:data.length,
        sha256:crypto.createHash('sha256').update(data).digest('hex')});
    }
  }
}
walk(root);
files.sort((a,b)=>a.path.localeCompare(b.path));
const out = {source:'source__v0.8.1.19/work_08119',fileCount:files.length,
  totalBytes:files.reduce((n,f)=>n+f.bytes,0),files};
fs.writeFileSync(path.resolve(__dirname,'../reports/SOURCE_INVENTORY_v0.8.1.19.json'),JSON.stringify(out,null,2)+'\n');
console.log(files.length+' files, '+out.totalBytes+' bytes');
