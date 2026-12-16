import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Nicho } from "../src/lib/radar/model";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ml-oauth-api-test-"));
process.env.PEGA_DADOS_DIR = dir;
delete process.env.MERCADOLIVRE_MODO;
process.env.ML_ALLOW_HTTP_REDIRECT_TEST = "1";

const { radarDb } = await import("../src/lib/radar/db");
const {
  salvarConfigAppML,
  iniciarAutorizacaoML,
  concluirCallbackOAuthML,
  estadoOAuthPublicoML,
  mlApiFetch,
  ErroMLApi,
} = await import("../src/lib/radar/ml-oauth");
const { validarGateApiML, importarLinkOficialML, listarPendentesLinkML } = await import("../src/lib/radar/ml-api");
const { salvarNicho, salvarGrupo, observar, coletar, estado, publicar, mensagem } = await import("../src/lib/radar/service");
const { consultar } = await import("../src/lib/radar/conector");

let ultimoChallenge = "";
let accessAtual = "tok_inicial_secreto_123456";
let refreshAtual = "ref_rotativo_unico_1";
let refreshCalls = 0;
let simular403Search = false;
let simularInvalidGrant = false;
let tentativas429Restantes = 0;
let sellerVencedor = 998877;
let precoVencedor = 80.0;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  let raw = "";
  for await (const c of req) raw += c;
  res.setHeader("Content-Type", "application/json");

  if (req.method === "POST" && u.pathname === "/oauth/token") {
    const params = new URLSearchParams(raw);
    const grant = params.get("grant_type");

    if (grant === "authorization_code") {
      const verifier = params.get("code_verifier") || "";
      const esperado = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
      if (!ultimoChallenge || esperado !== ultimoChallenge) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "invalid_grant", message: "PKCE mismatch" }));
        return;
      }
      accessAtual = "tok_autorizado_abc987654";
      refreshAtual = "ref_rotativo_unico_1";
      res.end(
        JSON.stringify({
          access_token: accessAtual,
          refresh_token: refreshAtual,
          expires_in: 21600,
          user_id: 554433,
          scope: "read offline_access",
        })
      );
      return;
    }

    if (grant === "refresh_token") {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, 25));
      if (simularInvalidGrant || params.get("refresh_token") !== refreshAtual) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "invalid_grant", message: "refresh token already used or revoked" }));
        return;
      }
      accessAtual = `tok_renovado_${refreshCalls}_xyz`;
      refreshAtual = `ref_rotativo_unico_${refreshCalls + 1}`;
      res.end(
        JSON.stringify({
          access_token: accessAtual,
          refresh_token: refreshAtual,
          expires_in: 21600,
          scope: "read offline_access",
        })
      );
      return;
    }
  }

  const auth = req.headers.authorization || "";
  if (auth !== `Bearer ${accessAtual}`) {
    res.statusCode = 401;
    res.end(JSON.stringify({ message: "invalid_token" }));
    return;
  }

  if (tentativas429Restantes > 0) {
    tentativas429Restantes--;
    res.statusCode = 429;
    res.setHeader("Retry-After", "0.05");
    res.end(JSON.stringify({ message: "too_many_requests" }));
    return;
  }

  if (u.pathname === "/users/me") {
    res.end(JSON.stringify({ id: 554433, nickname: "ENZO_BASKA", site_id: "MLB" }));
    return;
  }

  if (u.pathname === "/products/search") {
    if (simular403Search) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: "forbidden", message: "Application pending review for catalog search" }));
      return;
    }
    res.end(
      JSON.stringify({
        paging: { total: 2, offset: 0, limit: 20 },
        results: [
          {
            id: "MLB27000000",
            name: "Bola de Basquete Spalding TF-250 Oficial",
            status: "active",
            buy_box_winner: null,
            children_ids: ["MLB27010982"],
          },
          {
            id: "MLB27999999",
            name: "Bola de Futebol Campo Oficial",
            status: "active",
            buy_box_winner: null,
            children_ids: [],
          },
        ],
      })
    );
    return;
  }

  if (u.pathname === "/products/MLB27000000") {
    res.end(
      JSON.stringify({
        id: "MLB27000000",
        name: "Bola de Basquete Spalding TF-250 Oficial",
        status: "active",
        domain_id: "MLB-BASKETBALLS",
        buy_box_winner: null,
        children_ids: ["MLB27010982"],
      })
    );
    return;
  }

  if (u.pathname === "/products/MLB27010982") {
    res.end(
      JSON.stringify({
        id: "MLB27010982",
        name: "Bola de Basquete Spalding TF-250 Tamanho 7",
        status: "active",
        domain_id: "MLB-BASKETBALLS",
        permalink: "https://www.mercadolivre.com.br/bola-basquete-spalding/p/MLB27010982",
        attributes: [
          { id: "ITEM_CONDITION", name: "Condição do item", value_name: "Novo" },
          { id: "BALL_SIZE", name: "Tamanho da bola", value_name: "7" },
        ],
        buy_box_winner: {
          item_id: "MLB4149385404",
          category_id: "MLB9910",
          seller_id: sellerVencedor,
          price: precoVencedor,
          currency_id: "BRL",
          available_quantity: 12,
          condition: "new",
        },
      })
    );
    return;
  }

  if (u.pathname === "/items/MLB4149385404") {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "forbidden_item_endpoint" }));
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ error: "not_found" }));
});

await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;
process.env.ML_API_BASE_URL = `http://127.0.0.1:${port}`;
process.env.ML_AUTH_URL = `http://127.0.0.1:${port}/authorization`;

test("PKCE S256, state de uso único/expirado e segredos cifrados fora da BD", async () => {
  const pub = salvarConfigAppML({
    clientId: "1234567890",
    clientSecret: "segredo_super_confidencial_app",
    redirectUri: `http://127.0.0.1:${port}/oauth/mercadolivre/callback`,
  });
  assert.equal(pub.temClientSecret, true);
  assert.ok(!JSON.stringify(pub).includes("segredo_super_confidencial_app"));

  const keyPath = path.join(dir, "ml-oauth-key");
  assert.equal(fs.existsSync(keyPath), true);
  assert.equal(fs.statSync(keyPath).mode & 0o777, 0o600);

  const auth = iniciarAutorizacaoML();
  const authUrl = new URL(auth.url);
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  const state = authUrl.searchParams.get("state")!;
  ultimoChallenge = authUrl.searchParams.get("code_challenge")!;
  assert.ok(state.length >= 32);
  assert.ok(ultimoChallenge.length >= 32);

  await concluirCallbackOAuthML({ code: "codigo_unico_1", state });

  // Replay do mesmo state deve falhar imediatamente
  await assert.rejects(concluirCallbackOAuthML({ code: "codigo_unico_1", state }), /já utilizado ou expirado/);

  // State expirado deve falhar
  const authExp = iniciarAutorizacaoML();
  const stateExp = new URL(authExp.url).searchParams.get("state")!;
  radarDb().prepare("UPDATE radar_ml_oauth_states SET expira_em = ?").run(Date.now() - 1000);
  await assert.rejects(concluirCallbackOAuthML({ code: "qualquer", state: stateExp }), /expirado/);

  // Garantir que tokens e secret não existem em texto puro no SQLite
  const rawApp = JSON.stringify(radarDb().prepare("SELECT * FROM radar_ml_app_config").all());
  const rawSessao = JSON.stringify(radarDb().prepare("SELECT * FROM radar_ml_oauth_sessao").all());
  assert.ok(!rawApp.includes("segredo_super_confidencial_app"));
  assert.ok(!rawSessao.includes(accessAtual));
  assert.ok(!rawSessao.includes(refreshAtual));
});

test("rotação concorrente de refresh_token faz uma única chamada, 429 respeita Retry-After e invalid_grant exige reconectar", async () => {
  // Invalida access token no servidor para forçar 401 e renovação concorrente
  accessAtual = "token_antigo_expirado_no_ml";
  refreshCalls = 0;

  const paralelas = await Promise.all(
    Array.from({ length: 5 }, () => mlApiFetch<{ nickname: string }>("/users/me"))
  );
  assert.equal(refreshCalls, 1);
  for (const r of paralelas) assert.equal(r.dados.nickname, "ENZO_BASKA");

  // 429 com Retry-After curto faz backoff e conclui
  tentativas429Restantes = 2;
  const apos429 = await mlApiFetch<{ nickname: string }>("/users/me");
  assert.equal(apos429.dados.nickname, "ENZO_BASKA");

  // 403 bloqueia no gate sem fallback para navegador
  simular403Search = true;
  const gateBloq = await validarGateApiML("basquete");
  assert.equal(gateBloq.aprovado, false);
  assert.equal(estadoOAuthPublicoML().coletaLiberada, false);
  simular403Search = false;

  // invalid_grant derruba para reconectar_necessario
  simularInvalidGrant = true;
  accessAtual = "forcar_401";
  await assert.rejects(
    mlApiFetch("/users/me"),
    (err: unknown) => err instanceof ErroMLApi && err.codigo === "invalid_grant"
  );
  assert.equal(estadoOAuthPublicoML().estado, "reconectar_necessario");
  simularInvalidGrant = false;

  // Reconecta limpo para os testes de coleta
  const auth = iniciarAutorizacaoML();
  ultimoChallenge = new URL(auth.url).searchParams.get("code_challenge")!;
  await concluirCallbackOAuthML({ code: "novo_code", state: new URL(auth.url).searchParams.get("state")! });
});

test("gate aprovado, catálogo sem winner separado, coleta API, troca de vendedor e importação oficial de link", async () => {
  const gate = await validarGateApiML("basquete");
  assert.equal(gate.aprovado, true);
  assert.equal(estadoOAuthPublicoML().coletaLiberada, true);

  // Pai sem winner ficou registrado em radar_ml_catalogo com tem_winner=0
  const paiCat = radarDb()
    .prepare("SELECT tem_winner FROM radar_ml_catalogo WHERE catalog_id = 'MLB27000000'")
    .get() as { tem_winner: number } | undefined;
  assert.equal(paiCat?.tem_winner, 0);

  const nicho: Nicho = {
    id: "basquete",
    nome: "Basquete",
    incluir: ["basquete"],
    excluir: ["futebol"],
    categorias: {},
  };
  salvarNicho(nicho);
  salvarGrupo({ jid: "999888777@g.us", nome: "GNOMO PROMOS BASKA", instancia: "principal", nichoId: "basquete" });

  // Primeira coleta descobre o item concreto
  await coletar(true);
  assert.equal(estado().produtos, 1);
  const pendentes = listarPendentesLinkML();
  assert.equal(pendentes.length, 1);
  assert.equal(pendentes[0].vendedor, "ml_seller:998877");

  // Semeia 3 dias anteriores a R$ 100,00 para essa identidade exata da API
  const itemDescoberto = estado().acompanhamento[0].item;
  const agora = Date.now();
  for (const d of [8, 4, 1]) {
    const em = new Date(agora - d * 86400000).toISOString();
    observar(nicho, "mercadolivre", { ...itemDescoberto, precoCentavos: 10000, observadoEm: em }, Date.parse(em));
  }

  // Nova coleta com preço R$ 80,00 (-20%) gera candidato pendente de link oficial
  await coletar(true);
  assert.equal(estado().candidatos.length, 1);
  assert.equal(estado().candidatos[0].item.urlAfiliado, "");

  // Recusa link montado manualmente com matt_word/matt_tool na URL de produto
  assert.throws(
    () =>
      importarLinkOficialML({
        chaveProduto: pendentes[0].chaveProduto,
        urlAfiliado: "https://www.mercadolivre.com.br/p/MLB27010982?matt_word=teste&matt_tool=123456",
        origemDeclarada: "portal_afiliados_ml",
      }),
    /Central de Afiliados/
  );

  // Recusa vendedor divergente
  assert.throws(
    () =>
      importarLinkOficialML({
        chaveProduto: pendentes[0].chaveProduto,
        urlAfiliado: "https://mercadolivre.com/sec/2OficialBaska",
        origemDeclarada: "portal_afiliados_ml",
        vendedorEsperado: "ml_seller:000000",
      }),
    /Vendedor incompatível/
  );

  // Aceita link oficial do portal e libera simulação de publicação
  const linkPortal = "https://mercadolivre.com/sec/2OficialBaska";
  importarLinkOficialML({
    chaveProduto: pendentes[0].chaveProduto,
    urlAfiliado: linkPortal,
    origemDeclarada: "portal_afiliados_ml",
  });

  const cand = estado().candidatos[0];
  assert.equal(cand.item.urlAfiliado, linkPortal);
  const texto = mensagem(cand);
  assert.ok(texto.includes("preço anunciado na API, sem frete/cupons"));

  const pub = await publicar(cand.id, ["999888777@g.us"], texto, {
    consultar,
    enviar: async () => "nao-deve-enviar-em-modo-teste",
  });
  assert.equal(pub[0].status, "simulado");

  // Troca de vendedor no buy_box cria nova identidade (não herda histórico nem link do vendedor anterior)
  sellerVencedor = 112233;
  await assert.rejects(
    publicar(cand.id, ["999888777@g.us"], texto, {
      consultar,
      enviar: async () => "nunca",
    }),
    /estoque não confirmados/
  );
  await coletar(true);
  assert.equal(estado().produtos, 2);
});

test.after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(dir, { recursive: true, force: true });
});
