const fs = require('node:fs');
const bytes = fs.readFileSync(process.argv[2]);
function crc32(buf) {
  let c=~0;
  for(const b of buf){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}
  return (~c)>>>0;
}
const end = bytes.length-22;
if(end<0 || bytes.readUInt32LE(end)!==0x06054b50) throw Error('ZIP end record missing');
const count=bytes.readUInt16LE(end+10);
let p=bytes.readUInt32LE(end+16), project;
for(let i=0;i<count;i++){
  if(bytes.readUInt32LE(p)!==0x02014b50) throw Error('Central directory invalid');
  const method=bytes.readUInt16LE(p+10), crc=bytes.readUInt32LE(p+16), size=bytes.readUInt32LE(p+24);
  const nl=bytes.readUInt16LE(p+28), el=bytes.readUInt16LE(p+30), cl=bytes.readUInt16LE(p+32);
  const local=bytes.readUInt32LE(p+42), name=bytes.subarray(p+46,p+46+nl).toString();
  if(method!==0 || bytes.readUInt32LE(local)!==0x04034b50) throw Error('Unsupported or invalid entry '+name);
  const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
  const data=bytes.subarray(start,start+size);
  if(data.length!==size || crc32(data)!==crc) throw Error('CRC mismatch '+name);
  if(name==='project.json') project=JSON.parse(data.toString('utf8'));
  p+=46+nl+el+cl;
}
console.log('PASS ZIP structure and CRC: '+count+' entries');
const frameCounts=[...(project?.overviewScenes||[]).map(s=>s.frames?.length ?? 'missing'),...(Array.isArray(project?.overview?.frames)?[project.overview.frames.length]:[])];
console.log('Project overview frames: '+JSON.stringify(frameCounts));
if(!frameCounts.length || frameCounts.some(count=>typeof count!=='number'||count<1)) throw Error('Exported project is missing overview frames');
