const {spawn} = require('node:child_process');
const {createServer} = require('node:net');
const {once} = require('node:events');
const path = require('node:path');

async function reservePort() {
  const probe = createServer();
  await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port = probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  return port;
}

async function waitForServer(url, child) {
  const deadline = Date.now()+10000;
  while (Date.now()<deadline) {
    if (child.exitCode!==null) throw new Error(`Local server exited with code ${child.exitCode}`);
    try { const response=await fetch(url); if(response.ok)return; } catch {}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error(`Local HTTP server did not start: ${url}`);
}

async function stopChild(child) {
  if (!child || child.exitCode!==null) return;
  child.kill();
  await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,3000))]);
  if (child.exitCode===null) child.kill('SIGKILL');
}

(async()=>{
  const port=await reservePort();
  const baseURL=`http://127.0.0.1:${port}`;
  const server=spawn(process.execPath,[path.join(__dirname,'server.cjs'),String(port)],{stdio:'ignore'});
  let runner;
  try {
    await waitForServer(`${baseURL}/editor/`,server);
    runner=spawn(process.execPath,[path.resolve(__dirname,'../node_modules/playwright/cli.js'),'test',...process.argv.slice(2)],{
      env:{...process.env,PLAYWRIGHT_EXTERNAL_SERVER:'1',PLAYWRIGHT_BASE_URL:baseURL},stdio:'inherit'
    });
    const [code,signal]=await once(runner,'exit');
    process.exitCode=signal?1:code;
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  } finally {
    await stopChild(runner);
    await stopChild(server);
  }
})().catch(error=>{console.error(error);process.exitCode=1});
