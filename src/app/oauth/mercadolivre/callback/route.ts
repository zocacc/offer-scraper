import { concluirCallbackOAuthML } from "@/lib/radar/ml-oauth";
import { validarGateApiML } from "@/lib/radar/ml-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function escapeHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function respostaHtml(status: number, titulo: string, corpoHtml: string): Response {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>${escapeHtml(titulo)} — Pega Oferta</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #e5e7eb; margin: 0; padding: 32px 16px; }
    main { max-width: 640px; margin: 0 auto; background: #181b22; border: 1px solid #2a2f3a; border-radius: 12px; padding: 24px; }
    h1 { margin-top: 0; font-size: 1.35rem; }
    p, li { line-height: 1.55; color: #cbd5e1; }
    .ok { color: #4ade80; font-weight: 600; }
    .warn { color: #fbbf24; font-weight: 600; }
    .err { color: #f87171; font-weight: 600; }
    ul { padding-left: 20px; }
    code { background: #0f1115; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(titulo)}</h1>
    ${corpoHtml}
  </main>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const errorDescription = url.searchParams.get("error_description");

  try {
    await concluirCallbackOAuthML({ code, state, error, errorDescription });
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : "Não foi possível concluir a autenticação OAuth.";
    return respostaHtml(
      400,
      "Autorização não concluída",
      `<p class="err">${escapeHtml(mensagem)}</p>
       <p>Feche esta aba, volte ao painel privado do <strong>Pega Oferta</strong> (<code>http://localhost:3000/radar</code>) e clique novamente em <strong>Autorizar no Mercado Livre</strong>.</p>`
    );
  }

  try {
    const gate = await validarGateApiML("basquete");
    const statusClasse = gate.aprovado ? "ok" : "warn";
    return respostaHtml(
      200,
      gate.aprovado ? "Mercado Livre conectado e validado!" : "Conta conectada — verifique o Gate da API",
      `<p class="${statusClasse}">${escapeHtml(gate.resumo)}</p>
       <ul>
         <li><strong>/users/me:</strong> ${escapeHtml(gate.checks.usersMe.resumo)}</li>
         <li><strong>/products/search:</strong> ${escapeHtml(gate.checks.productsSearch.resumo)}</li>
         <li><strong>Detalhe / Oferta concreta:</strong> ${escapeHtml(gate.checks.ofertaConcreta.resumo)}</li>
       </ul>
       <p>Você já pode fechar esta aba e voltar ao painel privado em <code>http://localhost:3000/radar</code>.</p>`
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro ao executar validação inicial da API.";
    return respostaHtml(
      200,
      "Conta Mercado Livre conectada",
      `<p class="warn">Token OAuth salvo com segurança, porém a validação automática inicial falhou: ${escapeHtml(msg)}</p>
       <p>Volte ao painel privado (<code>http://localhost:3000/radar</code>) e clique em <strong>Validar Acesso da API</strong>.</p>`
    );
  }
}
