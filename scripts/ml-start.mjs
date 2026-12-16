import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
if(fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
const dir=path.resolve(process.env.PEGA_DADOS_DIR || 'dados');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
fs.mkdirSync(path.join(dir,'mercadolivre'),{recursive:true,mode:0o700});
const secret=path.join(dir,'segredo-interno');
try{fs.writeFileSync(secret,process.env.PEGA_SEGREDO_INTERNO?.trim() || crypto.randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
if(!fs.readFileSync(secret,'utf8').trim())throw new Error('O segredo interno está vazio');
const out=spawnSync('docker',['compose','-f','compose.mercadolivre.yml','up','-d','--build'],{stdio:'inherit',env:{...process.env,PEGA_DADOS_DIR:dir,ML_UID:String(process.getuid?.() || 1000),ML_GID:String(process.getgid?.() || 1000)}});
process.exit(out.status ?? 1);
