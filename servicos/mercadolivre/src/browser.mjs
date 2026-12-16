import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { limitarNavegacao } from './navigation.mjs';
import { lerPagina, normalizarPagina, chaveItem, urlProduto } from './extract.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export class MercadoLivreBrowser {
  constructor(dataDir) {
    this.dir=dataDir; this.context=null; this.page=null; this.mode='headless';
    this.estado='desconectado'; this.detalhe='Entre na conta pelo login assistido';
    this.jobs=[]; this.running=false; this.children=[]; this.expires=null; this.timer=null;
    this.cache={}; this.cursor={}; this.progress=null;
  }
  async init() {
    await fs.mkdir(this.dir,{recursive:true,mode:0o700});
    try { this.cache=JSON.parse(await fs.readFile(path.join(this.dir,'links.json'),'utf8')); } catch {}
    try { this.cursor=JSON.parse(await fs.readFile(path.join(this.dir,'cursor.json'),'utf8')); } catch {}
    try { this.account=JSON.parse(await fs.readFile(path.join(this.dir,'conta.json'),'utf8')); this.estado='precisa_validar'; this.detalhe='Sessão salva; confirme a conexão antes de coletar'; } catch {}
  }
  status() { return {estado:this.estado,detalhe:this.detalhe,etiqueta:this.account?.word || null,loginAte:this.expires,progresso:this.progress,naFila:this.jobs.length}; }
  async write(name,obj) {
    const target=path.join(this.dir,name); const temp=`${target}.tmp`;
    await fs.writeFile(temp,JSON.stringify(obj),{mode:0o600}); await fs.rename(temp,target);
  }
  enqueue(fn, priority=false) {
    if(this.jobs.length>40) return Promise.reject(new Error('Fila do navegador cheia'));
    return new Promise((resolve,reject)=>{ const job={fn,resolve,reject,priority}; priority?this.jobs.unshift(job):this.jobs.push(job); this.drain(); });
  }
  async drain() {
    if(this.running) return; this.running=true;
    while(this.jobs.length) {
      const {fn,resolve,reject}=this.jobs.shift();
      try { resolve(await fn()); }
      catch(e) {
        const message=String(e.message || e);
        if(message.startsWith('LOGIN:') || message.startsWith('INTERVENCAO:')) { this.estado='precisa_intervencao'; this.detalhe=message; }
        reject(e);
      }
    }
    this.running=false;
  }
  async priorityJobs() {
    while(this.jobs[0]?.priority) {
      const {fn,resolve,reject}=this.jobs.shift();
      try{resolve(await fn());}catch(e){if(/^(LOGIN|INTERVENCAO):/.test(e.message)){this.estado='precisa_intervencao';this.detalhe=e.message;}reject(e);}
    }
    if(this.mode!=='headless')throw new Error('LOGIN: coleta pausada durante sessão assistida');
    this.ensureReady();
  }
  async launch(headless=true) {
    if(this.context) return;
    if(process.env.HOME) await fs.mkdir(process.env.HOME,{recursive:true,mode:0o700});
    this.context=await chromium.launchPersistentContext(path.join(this.dir,'perfil'),{
      headless, locale:'pt-BR', timezoneId:'America/Sao_Paulo', viewport:{width:1280,height:850},
      acceptDownloads:false, args:['--disable-dev-shm-usage'],
    });
    this.context.setDefaultTimeout(15000); this.context.setDefaultNavigationTimeout(25000);
    await this.context.route('**/*',route=>limitarNavegacao(route,this.mode==='assistido'));
    this.page=this.context.pages()[0] || await this.context.newPage();
    this.context.on('page',page=>{ if(this.mode==='headless') page.close().catch(()=>{}); });
  }
  async closeBrowser() { if(this.context) await this.context.close(); this.context=null; this.page=null; }
  async navigate(url) {
    const response=await this.page.goto(url,{waitUntil:'domcontentloaded'});
    if(response && [403,429].includes(response.status())) throw new Error(`INTERVENCAO: acesso bloqueado (${response.status()}); coleta pausada`);
    await this.page.locator('body').waitFor();
    const title=await this.page.title();
    if(/captcha|challenge|verifica|acesso negado/i.test(title)) throw new Error('INTERVENCAO: verificação solicitada pelo site');
    if(/\/login|\/registration/.test(new URL(this.page.url()).pathname)) throw new Error('LOGIN: sessão expirada');
  }
  ensureReady() { if(this.mode!=='headless' || !['conectado','coletando'].includes(this.estado)) throw new Error(this.detalhe || 'Conecte o navegador do Mercado Livre'); }
  async verifyAccount(tag) {
    await this.launch();
    await this.navigate('https://www.mercadolivre.com.br/afiliados/linkbuilder');
    const textarea=this.page.getByRole('textbox',{name:/Insira 1 ou mais URLs/i});
    if(!await textarea.isVisible()) throw new Error('LOGIN: abra a Central de Afiliados e confirme o acesso');
    const label=(await this.page.getByRole('combobox',{name:/Selecione sua etiqueta/i}).textContent())?.trim();
    if(label!==tag.word) throw new Error('LOGIN: etiqueta selecionada difere da configuração do painel');
    this.account={word:tag.word,tool:tag.tool}; await this.write('conta.json',this.account);
    this.estado='conectado'; this.detalhe='Sessão e etiqueta confirmadas; coleta disponível';
    return this.status();
  }
  async processChild(command,args) {
    const child=spawn(command,args,{stdio:'ignore'}); this.children.push(child);
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
    child.on('error',()=>{}); return child;
  }
  async startLogin() {
    this.mode='assistido'; this.estado='aguardando_login'; this.detalhe='Abra a sessão temporária e entre na Central de Afiliados';
    try {
      await this.closeBrowser(); await this.stopDesktop();
      const password=crypto.randomBytes(6).toString('base64url').slice(0,8);
      await new Promise((resolve,reject)=>{
        const p=spawn('x11vnc',['-storepasswd',password,'/tmp/ml-vnc-auth'],{stdio:'ignore'}); p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(new Error('Falha ao preparar senha temporária')));
      });
      await fs.chmod('/tmp/ml-vnc-auth',0o600);
      await this.processChild('Xvfb',[':99','-screen','0','1280x850x24','-nolisten','tcp']);
      for(let i=0;i<30;i++){try{await fs.stat('/tmp/.X11-unix/X99');break;}catch{await sleep(100);}}
      await this.processChild('x11vnc',['-display',':99','-localhost','-rfbport','5900','-rfbauth','/tmp/ml-vnc-auth','-forever','-shared','-quiet']);
      await this.processChild('websockify',['--web=/usr/share/novnc','0.0.0.0:6080','127.0.0.1:5900']);
      await this.launch(false);
      await this.page.goto('https://www.mercadolivre.com.br/afiliados/linkbuilder',{waitUntil:'domcontentloaded'});
      this.expires=new Date(Date.now()+15*60000).toISOString();
      this.timer=setTimeout(()=>this.enqueue(async()=>{await this.closeBrowser();await this.stopDesktop();this.mode='headless';this.estado='precisa_intervencao';this.detalhe='Tempo do login assistido esgotado; abra novamente';},true).catch(()=>{}),15*60000);
      this.timer.unref();
      return {...this.status(),senha:password,url:'http://localhost:6080/vnc.html?autoconnect=1&resize=scale'};
    } catch(e) {
      await this.closeBrowser().catch(()=>{}); await this.stopDesktop(); this.mode='headless';this.estado='erro';this.detalhe='Não foi possível abrir o login assistido';throw e;
    }
  }
  async stopDesktop() {
    if(this.timer) clearTimeout(this.timer); this.timer=null; this.expires=null;
    for(const child of this.children.reverse()){child.kill('SIGTERM');}
    this.children=[];
    await fs.rm('/tmp/ml-vnc-auth',{force:true});
  }
  async finishLogin(tag) {
    // Verifica no navegador assistido antes de fechar a sessão, permitindo corrigir a etiqueta.
    await this.verifyAccount(tag);
    await this.closeBrowser(); await this.stopDesktop(); this.mode='headless';
    await this.verifyAccount(tag);
    return this.status();
  }
  async cancelLogin() {
    await this.closeBrowser();await this.stopDesktop();this.mode='headless';this.estado='desconectado';this.detalhe='Sessão assistida encerrada';return this.status();
  }
  async readProduct(url,expected) {
    if(!urlProduto(url)) throw new Error('URL de produto não permitida');
    await this.navigate(url);
    await this.page.locator('h1').waitFor();
    // Compra é apenas lida; não clica em Comprar/Adicionar.
    await this.page.locator('.ui-pdp-buybox').first().waitFor();
    return normalizarPagina(await this.page.evaluate(lerPagina),expected);
  }
  async search(niche) {
    const terms=niche.incluir.slice(0,30); if(!terms.length) return [];
    const categories=niche.categorias?.mercadolivre?.length?niche.categorias.mercadolivre:[null];
    const combinations=terms.flatMap(term=>categories.map(category=>({term,category})));
    const offset=this.cursor[niche.id] || 0;
    const selected=Array.from({length:Math.min(3,combinations.length)},(_,i)=>combinations[(offset+i)%combinations.length]);
    const urls=new Set();
    for(const {term,category} of selected) {
      await this.navigate(`https://lista.mercadolivre.com.br/${encodeURIComponent(term.trim().replace(/\s+/g,'-'))}`);
      await this.page.locator('.ui-search-layout, .ui-search-results, [data-testid="search-results"]').first().waitFor();
      if(category) {
        const links=await this.page.locator('a[href]').evaluateAll(as=>as.map(a=>a.href));
        const categoryLink=links.find(link=>{
          try{const u=new URL(link);const filter=u.searchParams.get('category_id');const pathId=u.pathname.match(/_CatID_(\d+)(?:_|$)/)?.[1];return filter===category || filter===category.replace(/^MLB/,'') || pathId===category.replace(/^MLB/,'');}catch{return false;}
        });
        if(!categoryLink) throw new Error('Categoria configurada não encontrada nos filtros da busca; ajuste a categoria no nicho');
        const target=new URL(categoryLink); if(!target.hostname.endsWith('.mercadolivre.com.br')) throw new Error('Filtro de categoria inválido');
        await this.navigate(categoryLink);
      }
      const found=await this.page.locator('.ui-search-layout a[href], .ui-search-results a[href], [data-testid="search-results"] a[href]').evaluateAll(as=>as.map(a=>a.href));
      for(const raw of found) {
        if(!urlProduto(raw)) continue;
        const u=new URL(raw);u.hash='';
        const wid=u.searchParams.get('wid');const filter=u.searchParams.get('pdp_filters');u.search='';
        if(wid)u.searchParams.set('wid',wid);if(filter)u.searchParams.set('pdp_filters',filter);
        urls.add(u.toString());
      }
    }
    this.cursor[niche.id]=(offset+selected.length)%combinations.length;await this.write('cursor.json',this.cursor);
    return [...urls];
  }
  async collect(niche,known) {
    this.ensureReady(); await this.launch(); this.estado='coletando';
    const summary={encontrados:0,observados:0,descartados:0,erros:[],itens:[]}; this.progress=summary;
    const deadline=Date.now()+10*60000;
    try {
      const refreshed=known.slice(0,30); const knownIds=new Set(refreshed.map(i=>i.id));
      for(const item of refreshed) {
        await this.priorityJobs();
        if(Date.now()>=deadline)break;
        try { summary.itens.push(await this.readProduct(item.url,item));summary.observados++; }
        catch(e) { if(/^(LOGIN|INTERVENCAO):/.test(e.message))throw e;summary.erros.push(`${item.id}: ${e.message}`); }
        await sleep(1500);
      }
      if(refreshed.length<30 && Date.now()<deadline) {
        const urls=await this.search(niche);summary.encontrados=urls.length;
        let newCount=0;
        for(const url of urls) {
          await this.priorityJobs();
          if(newCount>=10 || refreshed.length+newCount>=30 || Date.now()>=deadline)break;
          try {
            const item=await this.readProduct(url);
            if(knownIds.has(item.id))continue;
            knownIds.add(item.id);
            const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ');
            const title=` ${norm(item.titulo)} `;
            if(niche.excluir.some(t=>title.includes(` ${norm(t).trim()} `)) || !(niche.incluir.some(t=>title.includes(` ${norm(t).trim()} `)) || (niche.categorias?.mercadolivre || []).includes(item.categoria))){summary.descartados++;continue;}
            summary.itens.push(item);summary.observados++;newCount++;
          } catch(e) { if(/^(LOGIN|INTERVENCAO):/.test(e.message))throw e;summary.descartados++;summary.erros.push(e.message); }
          await sleep(1500);
        }
      }
      this.estado='conectado';this.detalhe=`Coleta concluída: ${summary.observados} observações`;return summary;
    } catch(e) {
      if(this.mode==='assistido'){/* mantém a sessão de intervenção aberta */}
      else if(/^(LOGIN|INTERVENCAO):/.test(e.message)){this.estado='precisa_intervencao';this.detalhe=e.message;}
      else {this.estado='erro';this.detalhe='Coleta interrompida; confira a sessão e os filtros';}
      summary.erros.push(e.message);return summary;
    } finally {
      this.progress={encontrados:summary.encontrados,observados:summary.observados,descartados:summary.descartados,erros:summary.erros.slice(0,10)};
      if(this.estado==='coletando') {this.estado='erro';this.detalhe='Coleta interrompida; verifique a sessão';}
    }
  }
  async prepareLink(item,tag) {
    this.ensureReady(); const key=JSON.stringify([chaveItem(item),tag.word,tag.tool]);
    if(this.cache[key]?.urlProduto===item.url) return this.cache[key];
    await this.verifyAccount(tag);
    await this.page.getByRole('textbox',{name:/Insira 1 ou mais URLs/i}).fill(item.url);
    await this.page.getByRole('button',{name:'Gerar',exact:true}).click();
    const full=this.page.getByRole('radio',{name:'Link completo',exact:true});await full.waitFor();await full.check();
    const output=this.page.getByRole('textbox',{name:'Copie o link e comece a compartilhá-lo',exact:true});
    await output.waitFor();
    // Aguarda a atualização de curto -> completo, sem regenerar o link.
    await this.page.waitForFunction(()=>[...document.querySelectorAll('input')].some(i=>i.value?.includes('matt_word=')),null,{timeout:15000});
    const url=await output.inputValue();const u=new URL(url);
    if(u.protocol!=='https:' || u.hostname!=='www.mercadolivre.com.br' || u.searchParams.get('matt_word')!==tag.word || u.searchParams.get('matt_tool')!==tag.tool) throw new Error('Link oficial gerado com identificação divergente');
    const record={url,produto:chaveItem(item),urlProduto:item.url,word:tag.word,tool:tag.tool,geradoEm:new Date().toISOString()};
    this.cache[key]=record;await this.write('links.json',this.cache);return record;
  }
  validateLink(item,tag) {
    const record=this.cache[JSON.stringify([chaveItem(item),tag.word,tag.tool])];
    return Boolean(record && record.url===item.urlAfiliado && record.urlProduto===item.url);
  }
  async shutdown() { await this.closeBrowser().catch(()=>{});await this.stopDesktop(); }
}
