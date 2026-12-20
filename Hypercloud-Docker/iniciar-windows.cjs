'use strict';
const fs = require('node:fs');
const {randomBytes} = require('node:crypto');
const {spawnSync, spawn} = require('node:child_process');
const http = require('node:http');
if (process.platform !== 'win32') { console.error('Este lanzador es para Windows.'); process.exit(1); }
const npm = 'npm.cmd';
const dc = ['compose', '--project-name', 'hypercloud-local'];
function run(cmd, args, options = {}) {
  console.log('\n> ' + cmd + ' ' + args.join(' '));
  const r = spawnSync(cmd, args, {stdio: 'inherit', shell: true, ...options});
  if (r.error || r.status !== 0) throw new Error(`Fallo ${cmd}: ${r.error?.message || r.status}`);
}
function check(cmd, args) { const r = spawnSync(cmd, args, {stdio:'ignore', shell:true}); return r.status === 0; }
function delay(ms) {return new Promise(r => setTimeout(r, ms));}
async function waitHttp(url) {
  for (let n=0; n<90; n++) {
    const ok = await new Promise(resolve => { const req = http.get(url, res => {res.resume();resolve(res.statusCode < 500);}); req.on('error',()=>resolve(false)); req.setTimeout(1500,()=>req.destroy()); });
    if (ok) return true;
    await delay(1000);
  }
  return false;
}
async function main() {
  console.log('HYPERCLOUD LOCAL - Preparando el inicio. La primera vez puede tardar.');
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('Instala Node.js version 20 o superior. Consulta PRIMERO-LEEME.txt.');
  if (!check('docker', ['info'])) throw new Error('Abre Docker Desktop y espera a que diga que esta funcionando. Despues vuelve a abrir este archivo.');
  if (!check('docker', ['compose','version'])) throw new Error('No se encontro Docker Compose. Revisa la instalacion de Docker Desktop.');
  if (!fs.existsSync('backend/.env')) {
    const jwt = randomBytes(48).toString('hex'); const aes = randomBytes(32).toString('hex');
    fs.writeFileSync('backend/.env', `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/drime_vault\nREDIS_URL=redis://localhost:6379\nJWT_SECRET=${jwt}\nTOKEN_ENCRYPTION_KEY=${aes}\nDRIME_API_BASE_URL=https://app.drime.cloud/api/v1\nFRONTEND_URL=http://localhost:5173\nAPI_PUBLIC_URL=http://localhost:4000\nPORT=4000\n`, {flag:'wx'});
  }
  if (!fs.existsSync('frontend/.env')) fs.writeFileSync('frontend/.env', 'VITE_API_URL=http://localhost:4000/api\n', {flag:'wx'});
  run('docker', [...dc,'up','-d']);
  console.log('Esperando a que la base de datos y Redis esten listos...');
  let ready = false;
  for (let n=0; n<90; n++) {
    if (check('docker',[...dc,'exec','-T','postgres','pg_isready','-U','postgres','-d','drime_vault']) && check('docker',[...dc,'exec','-T','redis','redis-cli','ping'])) {ready = true; break;}
    await delay(2000);
  }
  if (!ready) throw new Error('La base de datos no arranco. Comprueba Docker Desktop y los puertos 5432 y 6379.');
  if (!fs.existsSync('node_modules/.hypercloud-local-listo')) {
    run(npm,['ci','--no-audit','--no-fund']);
    run(npm,['run','prisma:generate','-w','backend']);
    fs.writeFileSync('node_modules/.hypercloud-local-listo','1\n');
  }
  run(npm,['run','prisma:deploy','-w','backend']);
  console.log('\nIniciando Hypercloud. No cierres esta ventana mientras lo uses.');
  const child = spawn(npm, ['run','dev'], {stdio:'inherit',shell:true});
  child.on('error', err => {console.error('No se pudieron iniciar los servicios:', err.message); process.exit(1);});
  child.on('exit', code => {console.log('Hypercloud se detuvo.'); process.exit(code || 0);});
  const [web, api] = await Promise.all([waitHttp('http://localhost:5173/'), waitHttp('http://127.0.0.1:4000/health')]);
  if (web && api) {
    console.log('\nHypercloud listo: http://localhost:5173');
    spawn('rundll32.exe',['url.dll,FileProtocolHandler','http://localhost:5173'],{detached:true,stdio:'ignore',windowsHide:true}).unref();
    const programar = () => spawn(npm, ['run','schedule:local','-w','backend'], {stdio:'inherit',shell:true}).on('error', err => console.error('No se pudo programar:', err.message));
    programar();
    setInterval(programar, 6 * 60 * 60 * 1000);
  } else console.log('\nNo se pudo confirmar el inicio. Revisa los mensajes anteriores y abre http://localhost:5173');
}
main().catch(e => {console.error('\nERROR: '+e.message); process.exitCode=1;});
