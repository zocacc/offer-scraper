// Playwright pode emitir uma navegação de popup antes de criar seu frame.
// A falha de frame não deve encerrar o processo nem liberar destinos arbitrários.
export async function limitarNavegacao(route, interactive=false) {
  try {
    const req=route.request();
    if(req.isNavigationRequest()) {
      let main=true;
      try {const frame=req.frame();main=frame===frame.page().mainFrame();} catch { /* popup ainda sem frame: trata como documento principal */ }
      if(main) {
        const u=new URL(req.url());
        const mercado=u.hostname==='mercadolivre.com.br'||u.hostname.endsWith('.mercadolivre.com.br')||u.hostname==='mercadolibre.com'||u.hostname.endsWith('.mercadolibre.com');
        const sso=interactive && u.hostname==='accounts.google.com';
        if(u.protocol!=='https:' || u.username || u.password || !(mercado||sso) || /\/(checkout|gz\/cart|purchase)/.test(u.pathname)) {await route.abort();return;}
      }
    }
    await route.continue();
  } catch {await route.abort().catch(()=>{});}
}
