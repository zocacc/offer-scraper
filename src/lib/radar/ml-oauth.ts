import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ehMascara, mascararSegredo } from "../segredo-interno";
import { radarDb, transacao } from "./db";

export const REDIRECT_URI_PADRAO_ML = "https://enzocapellari.is-a.dev/oauth/mercadolivre/callback";
const STATE_TTL_MS = 15 * 60_000;
const REFRESH_MARGEM_MS = 5 * 60_000;

export type EstadoSessaoML =
  | "sem_credenciais"
  | "desconectado"
  | "conectado_pendente_validacao"
  | "conectado"
  | "gate_bloqueado"
  | "reconectar_necessario"
  | "erro_autorizacao";

export interface CheckEndpointML {
  ok: boolean;
  status: number;
  resumo: string;
}

export interface GateValidacaoML {
  aprovado: boolean;
  validadoEm: string;
  termoTeste: string;
  resumo: string;
  usuario?: { id: string; nickname: string; siteId: string } | null;
  checks: {
    usersMe: CheckEndpointML;
    productsSearch: CheckEndpointML;
    productDetail: CheckEndpointML;
    ofertaConcreta: CheckEndpointML;
  };
  camposObservados?: {
    catalogId: string;
    itemId: string | null;
    sellerId: string | null;
    precoCentavos: number | null;
    moeda: string | null;
    condicao: string | null;
    estoqueExplicito: number | null;
    variacao: string | null;
  } | null;
}

export class ErroMLApi extends Error {
  readonly codigo: "sem_credenciais" | "desconectado" | "invalid_grant" | "permissao_negada" | "rate_limit" | "http_erro";
  readonly status: number;

  constructor(
    codigo: ErroMLApi["codigo"],
    status: number,
    mensagem: string
  ) {
    super(mensagem);
    this.name = "ErroMLApi";
    this.codigo = codigo;
    this.status = status;
  }
}

const chavesCache = new Map<string, Buffer>();

function dirDados(): string {
  return process.env.PEGA_DADOS_DIR?.trim() || path.join(process.cwd(), "dados");
}

function chaveCriptografiaOAuth(): Buffer {
  const envKey = (process.env.ML_OAUTH_KEY || "").trim();
  if (envKey) {
    return crypto.createHash("sha256").update(envKey, "utf8").digest();
  }
  const dir = path.resolve(dirDados());
  const cached = chavesCache.get(dir);
  if (cached) return cached;

  fs.mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, "ml-oauth-key");

  for (let tentativa = 0; tentativa < 5; tentativa++) {
    try {
      const lido = fs.readFileSync(arquivo, "utf8").trim();
      if (lido.length >= 64) {
        const key = crypto.createHash("sha256").update(lido, "utf8").digest();
        chavesCache.set(dir, key);
        return key;
      }
    } catch {
      /* arquivo ainda nao existe */
    }
    const novo = crypto.randomBytes(32).toString("hex");
    const tmp = `${arquivo}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, novo, { mode: 0o600 });
      fs.linkSync(tmp, arquivo);
      const key = crypto.createHash("sha256").update(novo, "utf8").digest();
      chavesCache.set(dir, key);
      return key;
    } catch {
      /* outro processo criou antes */
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ja removido */
      }
    }
  }
  throw new Error(`Não foi possível criar chave de criptografia em ${arquivo}`);
}

export function cifrarSegredo(texto: string): string {
  if (!texto) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", chaveCriptografiaOAuth(), iv);
  const enc = Buffer.concat([cipher.update(texto, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${enc.toString("base64url")}`;
}

export function decifrarSegredo(cifrado: string): string {
  if (!cifrado) return "";
  const partes = cifrado.split(":");
  if (partes.length !== 4 || partes[0] !== "v1") {
    throw new Error("Formato de segredo cifrado inválido");
  }
  const iv = Buffer.from(partes[1], "base64url");
  const tag = Buffer.from(partes[2], "base64url");
  const enc = Buffer.from(partes[3], "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", chaveCriptografiaOAuth(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

export function mlApiBase(): string {
  return (process.env.ML_API_BASE_URL || "https://api.mercadolibre.com").replace(/\/+$/, "");
}

export function mlAuthUrl(): string {
  return (process.env.ML_AUTH_URL || "https://auth.mercadolivre.com.br/authorization").trim();
}

function validarRedirectUri(uri: string): string {
  const limpo = uri.trim();
  let u: URL;
  try {
    u = new URL(limpo);
  } catch {
    throw new Error("Redirect URI inválida");
  }
  const permiteHttpTeste = process.env.ML_ALLOW_HTTP_REDIRECT_TEST === "1" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (u.protocol !== "https:" && !permiteHttpTeste) {
    throw new Error("Redirect URI do Mercado Livre exige HTTPS");
  }
  if (u.hash) {
    throw new Error("Redirect URI não pode conter fragmento (#)");
  }
  return u.toString();
}

export function lerCredenciaisAppML(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  viaEnv: boolean;
} {
  const db = radarDb();
  const row = db
    .prepare("SELECT client_id, client_secret_cifrado, redirect_uri FROM radar_ml_app_config WHERE id = 1")
    .get() as { client_id: string; client_secret_cifrado: string; redirect_uri: string } | undefined;

  const envId = (process.env.ML_CLIENT_ID || "").trim();
  const envSecret = (process.env.ML_CLIENT_SECRET || "").trim();
  const envRedirect = (process.env.ML_REDIRECT_URI || "").trim();

  const clientId = envId || row?.client_id || "";
  let dbSecret = "";
  if (row?.client_secret_cifrado) {
    try {
      dbSecret = decifrarSegredo(row.client_secret_cifrado);
    } catch {
      dbSecret = "";
    }
  }
  const clientSecret = envSecret || dbSecret;
  const redirectUri = validarRedirectUri(envRedirect || row?.redirect_uri || REDIRECT_URI_PADRAO_ML);

  return {
    clientId,
    clientSecret,
    redirectUri,
    viaEnv: Boolean(envId && envSecret),
  };
}

export function configAppPublicaML() {
  const c = lerCredenciaisAppML();
  return {
    clientId: c.clientId,
    temClientSecret: Boolean(c.clientSecret),
    secretMascarado: mascararSegredo(c.clientSecret),
    redirectUri: c.redirectUri,
    viaEnv: c.viaEnv,
  };
}

export function salvarConfigAppML(input: {
  clientId: string;
  clientSecret?: string;
  redirectUri?: string;
}) {
  const db = radarDb();
  const clientId = input.clientId.trim();
  if (!/^\d{5,30}$/.test(clientId)) {
    throw new Error("App ID (Client ID) do Mercado Livre deve conter apenas dígitos (5 a 30 números)");
  }
  const atual = db
    .prepare("SELECT client_id, client_secret_cifrado, redirect_uri FROM radar_ml_app_config WHERE id = 1")
    .get() as { client_id: string; client_secret_cifrado: string; redirect_uri: string } | undefined;

  const rawSecret = (input.clientSecret || "").trim();
  let secretCifrado = atual?.client_secret_cifrado || "";
  if (rawSecret && !ehMascara(rawSecret)) {
    if (rawSecret.length < 8) {
      throw new Error("Secret Key inválida (curta demais)");
    }
    secretCifrado = cifrarSegredo(rawSecret);
  }
  if (!secretCifrado && !(process.env.ML_CLIENT_SECRET || "").trim()) {
    throw new Error("Informe a Secret Key (Client Secret) da aplicação do DevCenter");
  }

  const redirectUri = validarRedirectUri(
    (input.redirectUri || "").trim() || atual?.redirect_uri || REDIRECT_URI_PADRAO_ML
  );
  const mudouClient = atual && atual.client_id && atual.client_id !== clientId;

  transacao(() => {
    db.prepare(
      `INSERT INTO radar_ml_app_config (id, client_id, client_secret_cifrado, redirect_uri, atualizado_em)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         client_id = excluded.client_id,
         client_secret_cifrado = excluded.client_secret_cifrado,
         redirect_uri = excluded.redirect_uri,
         atualizado_em = excluded.atualizado_em`
    ).run(clientId, secretCifrado, redirectUri, new Date().toISOString());

    if (mudouClient) {
      db.prepare("DELETE FROM radar_ml_oauth_states").run();
      db.prepare("DELETE FROM radar_ml_oauth_sessao WHERE id = 1").run();
    }
  });

  return configAppPublicaML();
}

export function gerarPkceS256(verifier?: string) {
  const codeVerifier = verifier || crypto.randomBytes(48).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function iniciarAutorizacaoML(): { url: string; expiraEm: string; redirectUri: string } {
  const creds = lerCredenciaisAppML();
  if (!creds.clientId || !creds.clientSecret) {
    throw new ErroMLApi(
      "sem_credenciais",
      422,
      "Configure primeiro o App ID e a Secret Key da aplicação do Mercado Livre DevCenter"
    );
  }

  const db = radarDb();
  const agora = Date.now();
  const expira = agora + STATE_TTL_MS;
  const state = crypto.randomBytes(32).toString("base64url");
  const stateHash = crypto.createHash("sha256").update(state, "utf8").digest("hex");
  const { codeVerifier, codeChallenge } = gerarPkceS256();

  transacao(() => {
    db.prepare("DELETE FROM radar_ml_oauth_states WHERE expira_em < ?").run(agora);
    db.prepare(
      "INSERT INTO radar_ml_oauth_states (state_hash, verifier_cifrado, expira_em, criado_em) VALUES (?, ?, ?, ?)"
    ).run(stateHash, cifrarSegredo(codeVerifier), expira, new Date(agora).toISOString());
  });

  const url = new URL(mlAuthUrl());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", creds.clientId);
  url.searchParams.set("redirect_uri", creds.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");

  return {
    url: url.toString(),
    expiraEm: new Date(expira).toISOString(),
    redirectUri: creds.redirectUri,
  };
}

function sanitizarMensagemUpstream(dados: unknown, fallback: string): string {
  if (!dados || typeof dados !== "object") return fallback;
  const obj = dados as Record<string, unknown>;
  const partes = [obj.error, obj.message, obj.error_description]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((s) => s.trim().slice(0, 180));
  return partes.length ? partes.join(" — ") : fallback;
}

export async function concluirCallbackOAuthML(params: {
  code?: string | null;
  state?: string | null;
  error?: string | null;
  errorDescription?: string | null;
}): Promise<{ userId: string; expiraEm: string }> {
  const state = (params.state || "").trim();
  if (!state || state.length < 16 || state.length > 256) {
    throw new Error("Parâmetro state ausente ou inválido. Inicie a autorização novamente pelo painel privado.");
  }

  const db = radarDb();
  const stateHash = crypto.createHash("sha256").update(state, "utf8").digest("hex");
  const agora = Date.now();

  const consumido = transacao(() => {
    db.prepare("DELETE FROM radar_ml_oauth_states WHERE expira_em < ?").run(agora);
    const row = db
      .prepare("SELECT verifier_cifrado, expira_em FROM radar_ml_oauth_states WHERE state_hash = ?")
      .get(stateHash) as { verifier_cifrado: string; expira_em: number } | undefined;
    if (!row) return null;
    db.prepare("DELETE FROM radar_ml_oauth_states WHERE state_hash = ?").run(stateHash);
    return row;
  });

  if (!consumido || consumido.expira_em < agora) {
    throw new Error("Estado OAuth inválido, já utilizado ou expirado (limite de 15 minutos). Inicie novamente pelo painel.");
  }

  if (params.error) {
    const motivo = [params.error, params.errorDescription]
      .filter((s): s is string => Boolean(s && s.trim()))
      .map((s) => s.trim().slice(0, 140))
      .join(": ");
    const detalhe = `Autorização recusada ou interrompida no Mercado Livre (${motivo || "erro_oauth"}).`;
    salvarEstadoSessaoSemTokens("erro_autorizacao", detalhe);
    throw new Error(detalhe);
  }

  const code = (params.code || "").trim();
  if (!code || code.length > 512) {
    throw new Error("Código de autorização ausente na resposta do Mercado Livre.");
  }

  const creds = lerCredenciaisAppML();
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error("Credenciais da aplicação ausentes no servidor.");
  }
  const codeVerifier = decifrarSegredo(consumido.verifier_cifrado);

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code,
    redirect_uri: creds.redirectUri,
    code_verifier: codeVerifier,
  });

  const res = await fetch(`${mlApiBase()}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });

  const dados = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof dados.access_token !== "string" || !dados.access_token) {
    const msg = sanitizarMensagemUpstream(dados, `Falha ao trocar código OAuth (HTTP ${res.status})`);
    salvarEstadoSessaoSemTokens("erro_autorizacao", msg);
    throw new Error(msg);
  }

  const accessToken = dados.access_token;
  const refreshToken = typeof dados.refresh_token === "string" ? dados.refresh_token : "";
  const expiresIn = typeof dados.expires_in === "number" && dados.expires_in > 0 ? dados.expires_in : 21_600;
  const expiraEm = Date.now() + expiresIn * 1000;
  const userId = dados.user_id !== undefined && dados.user_id !== null ? String(dados.user_id) : "";
  const scope = typeof dados.scope === "string" ? dados.scope : "";

  db.prepare(
    `INSERT INTO radar_ml_oauth_sessao
      (id, estado, detalhe, access_token_cifrado, refresh_token_cifrado, expira_em, user_id, nickname, scope, gate_json, atualizado_em)
     VALUES (1, ?, ?, ?, ?, ?, ?, '', ?, '', ?)
     ON CONFLICT(id) DO UPDATE SET
       estado = excluded.estado,
       detalhe = excluded.detalhe,
       access_token_cifrado = excluded.access_token_cifrado,
       refresh_token_cifrado = excluded.refresh_token_cifrado,
       expira_em = excluded.expira_em,
       user_id = excluded.user_id,
       scope = excluded.scope,
       gate_json = '',
       atualizado_em = excluded.atualizado_em`
  ).run(
    "conectado_pendente_validacao",
    "Token OAuth recebido e cifrado. Execute ou confira o Gate de Validação da API.",
    cifrarSegredo(accessToken),
    refreshToken ? cifrarSegredo(refreshToken) : "",
    expiraEm,
    userId,
    scope,
    new Date().toISOString()
  );

  return { userId, expiraEm: new Date(expiraEm).toISOString() };
}

function salvarEstadoSessaoSemTokens(estado: EstadoSessaoML, detalhe: string) {
  const db = radarDb();
  db.prepare(
    `INSERT INTO radar_ml_oauth_sessao
      (id, estado, detalhe, access_token_cifrado, refresh_token_cifrado, expira_em, atualizado_em)
     VALUES (1, ?, ?, '', '', 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       estado = excluded.estado,
       detalhe = excluded.detalhe,
       access_token_cifrado = '',
       refresh_token_cifrado = '',
       expira_em = 0,
       atualizado_em = excluded.atualizado_em`
  ).run(estado, detalhe, new Date().toISOString());
}

export function desconectarOAuthML() {
  const db = radarDb();
  transacao(() => {
    db.prepare("DELETE FROM radar_ml_oauth_states").run();
    db.prepare("DELETE FROM radar_ml_oauth_sessao WHERE id = 1").run();
  });
}

let refreshEmVoo: Promise<string> | null = null;

async function executarRefreshReal(): Promise<string> {
  const creds = lerCredenciaisAppML();
  if (!creds.clientId || !creds.clientSecret) {
    throw new ErroMLApi("sem_credenciais", 422, "Credenciais da aplicação Mercado Livre não configuradas");
  }

  const db = radarDb();
  const sessao = db
    .prepare("SELECT refresh_token_cifrado, estado FROM radar_ml_oauth_sessao WHERE id = 1")
    .get() as { refresh_token_cifrado: string; estado: string } | undefined;

  if (!sessao?.refresh_token_cifrado) {
    salvarEstadoSessaoSemTokens(
      "reconectar_necessario",
      "Sessão sem refresh_token disponível (verifique escopo offline_access). Reconecte sua conta no painel."
    );
    throw new ErroMLApi(
      "invalid_grant",
      401,
      "Sessão expirada sem refresh_token. Reconecte sua conta Mercado Livre no painel."
    );
  }

  const refreshToken = decifrarSegredo(sessao.refresh_token_cifrado);
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    refresh_token: refreshToken,
  });

  const res = await fetch(`${mlApiBase()}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });

  const dados = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const erroStr = String(dados.error || dados.message || "").toLowerCase();

  if (!res.ok || typeof dados.access_token !== "string" || !dados.access_token) {
    if (res.status === 400 || res.status === 401 || erroStr.includes("invalid_grant")) {
      salvarEstadoSessaoSemTokens(
        "reconectar_necessario",
        "Sessão OAuth expirada ou revogada (invalid_grant). Reconecte sua conta Mercado Livre no painel."
      );
      throw new ErroMLApi(
        "invalid_grant",
        401,
        "Refresh token expirado ou revogado (invalid_grant). Reconecte sua conta no painel."
      );
    }
    throw new ErroMLApi(
      "http_erro",
      res.status,
      sanitizarMensagemUpstream(dados, `Falha ao renovar token Mercado Livre (HTTP ${res.status})`)
    );
  }

  const novoAccess = dados.access_token;
  const novoRefresh = typeof dados.refresh_token === "string" && dados.refresh_token ? dados.refresh_token : refreshToken;
  const expiresIn = typeof dados.expires_in === "number" && dados.expires_in > 0 ? dados.expires_in : 21_600;
  const expiraEm = Date.now() + expiresIn * 1000;
  const scope = typeof dados.scope === "string" ? dados.scope : undefined;

  db.prepare(
    `UPDATE radar_ml_oauth_sessao
     SET access_token_cifrado = ?,
         refresh_token_cifrado = ?,
         expira_em = ?,
         scope = COALESCE(?, scope),
         atualizado_em = ?
     WHERE id = 1`
  ).run(cifrarSegredo(novoAccess), cifrarSegredo(novoRefresh), expiraEm, scope ?? null, new Date().toISOString());

  return novoAccess;
}

export async function renovarTokenOAuthML(): Promise<string> {
  if (refreshEmVoo) return refreshEmVoo;
  refreshEmVoo = executarRefreshReal().finally(() => {
    refreshEmVoo = null;
  });
  return refreshEmVoo;
}

async function obterAccessTokenValido(forcarRefresh = false): Promise<string> {
  if (forcarRefresh) return renovarTokenOAuthML();
  if (refreshEmVoo) return refreshEmVoo;

  const db = radarDb();
  const row = db
    .prepare("SELECT access_token_cifrado, refresh_token_cifrado, expira_em, estado FROM radar_ml_oauth_sessao WHERE id = 1")
    .get() as
    | { access_token_cifrado: string; refresh_token_cifrado: string; expira_em: number; estado: string }
    | undefined;

  if (!row || !row.access_token_cifrado) {
    if (row?.estado === "reconectar_necessario") {
      throw new ErroMLApi("invalid_grant", 401, "Reconecte sua conta Mercado Livre no painel.");
    }
    throw new ErroMLApi("desconectado", 401, "Conta Mercado Livre ainda não conectada via OAuth.");
  }

  if (row.expira_em - Date.now() < REFRESH_MARGEM_MS) {
    if (row.refresh_token_cifrado) {
      return renovarTokenOAuthML();
    }
    if (row.expira_em <= Date.now()) {
      salvarEstadoSessaoSemTokens("reconectar_necessario", "Access token expirado sem refresh_token. Reconecte no painel.");
      throw new ErroMLApi("invalid_grant", 401, "Access token expirado. Reconecte sua conta no painel.");
    }
  }

  return decifrarSegredo(row.access_token_cifrado);
}

function calcularEsperaRetryAfterMs(header: string | null, tentativa: number): number {
  if (header) {
    const seg = Number(header.trim());
    if (Number.isFinite(seg) && seg >= 0) return Math.round(seg * 1000);
    const data = Date.parse(header);
    if (Number.isFinite(data)) return Math.max(0, data - Date.now());
  }
  return Math.min(10_000, 1000 * 2 ** tentativa);
}

export async function mlApiFetch<T = unknown>(
  caminho: string,
  opcoes: { tentativas429?: number; maxWaitMs?: number; timeoutMs?: number; permitirStatus?: number[] } = {}
): Promise<{ status: number; ok: boolean; dados: T }> {
  const tentativas429 = opcoes.tentativas429 ?? 2;
  const maxWaitMs = opcoes.maxWaitMs ?? 15_000;
  const timeoutMs = opcoes.timeoutMs ?? 15_000;
  const permitir = new Set(opcoes.permitirStatus || []);

  let jaRenovou401 = false;
  let tentativa429 = 0;

  while (true) {
    const token = await obterAccessTokenValido(false);
    const url = `${mlApiBase()}${caminho.startsWith("/") ? caminho : `/${caminho}`}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 401 && !jaRenovou401) {
      jaRenovou401 = true;
      await obterAccessTokenValido(true);
      continue;
    }

    if (res.status === 429 && tentativa429 < tentativas429) {
      const espera = calcularEsperaRetryAfterMs(res.headers.get("retry-after"), tentativa429);
      if (espera <= maxWaitMs) {
        tentativa429++;
        await new Promise((r) => setTimeout(r, espera));
        continue;
      }
    }

    const dados = (await res.json().catch(() => ({}))) as T;

    if (permitir.has(res.status)) {
      return { status: res.status, ok: res.ok, dados };
    }

    if (res.status === 401) {
      throw new ErroMLApi(
        "invalid_grant",
        401,
        sanitizarMensagemUpstream(dados, `Não autorizado pela API do Mercado Livre em ${caminho} (401)`)
      );
    }

    if (res.status === 403) {
      throw new ErroMLApi(
        "permissao_negada",
        403,
        `Permissão negada (403) em ${caminho.split("?")[0]}: ${sanitizarMensagemUpstream(
          dados,
          "verifique se a aplicação já foi aprovada no DevCenter e possui escopo de leitura de catálogo"
        )}`
      );
    }

    if (res.status === 429) {
      throw new ErroMLApi(
        "rate_limit",
        429,
        `Limite de requisições atingido (429) em ${caminho.split("?")[0]}. Aguarde antes de tentar novamente.`
      );
    }

    if (!res.ok) {
      throw new ErroMLApi(
        "http_erro",
        res.status,
        sanitizarMensagemUpstream(dados, `API Mercado Livre respondeu HTTP ${res.status} em ${caminho.split("?")[0]}`)
      );
    }

    return { status: res.status, ok: true, dados };
  }
}

export function salvarResultadoGateML(gate: GateValidacaoML) {
  const db = radarDb();
  const estado: EstadoSessaoML = gate.aprovado ? "conectado" : "gate_bloqueado";
  db.prepare(
    `UPDATE radar_ml_oauth_sessao
     SET estado = ?,
         detalhe = ?,
         user_id = COALESCE(NULLIF(?, ''), user_id),
         nickname = COALESCE(NULLIF(?, ''), nickname),
         gate_json = ?,
         atualizado_em = ?
     WHERE id = 1`
  ).run(
    estado,
    gate.resumo,
    gate.usuario?.id || "",
    gate.usuario?.nickname || "",
    JSON.stringify(gate),
    new Date().toISOString()
  );
}

export function estadoOAuthPublicoML() {
  const app = configAppPublicaML();
  const db = radarDb();
  const row = db
    .prepare(
      "SELECT estado, detalhe, expira_em, user_id, nickname, scope, gate_json, atualizado_em FROM radar_ml_oauth_sessao WHERE id = 1"
    )
    .get() as
    | {
        estado: EstadoSessaoML;
        detalhe: string;
        expira_em: number;
        user_id: string;
        nickname: string;
        scope: string;
        gate_json: string;
        atualizado_em: string;
      }
    | undefined;

  let gate: GateValidacaoML | null = null;
  if (row?.gate_json) {
    try {
      gate = JSON.parse(row.gate_json) as GateValidacaoML;
    } catch {
      gate = null;
    }
  }

  if (!app.clientId || !app.temClientSecret) {
    return {
      modo: "api" as const,
      estado: "sem_credenciais" as EstadoSessaoML,
      detalhe: "Cadastre sua aplicação no DevCenter do Mercado Livre e informe o App ID e a Secret Key.",
      app,
      conectado: false,
      coletaLiberada: false,
      usuario: null,
      expiraEm: null,
      temRefresh: false,
      scope: "",
      gate,
      atualizadoEm: row?.atualizado_em || null,
    };
  }

  if (!row) {
    return {
      modo: "api" as const,
      estado: "desconectado" as EstadoSessaoML,
      detalhe: "Credenciais salvas. Clique em “Autorizar no Mercado Livre” para conectar via OAuth 2.0 + PKCE.",
      app,
      conectado: false,
      coletaLiberada: false,
      usuario: null,
      expiraEm: null,
      temRefresh: false,
      scope: "",
      gate: null,
      atualizadoEm: null,
    };
  }

  const temTokensRow = db
    .prepare("SELECT access_token_cifrado, refresh_token_cifrado FROM radar_ml_oauth_sessao WHERE id = 1")
    .get() as { access_token_cifrado: string; refresh_token_cifrado: string } | undefined;

  const temAccess = Boolean(temTokensRow?.access_token_cifrado);
  const temRefresh = Boolean(temTokensRow?.refresh_token_cifrado);

  return {
    modo: "api" as const,
    estado: row.estado,
    detalhe: row.detalhe,
    app,
    conectado: temAccess && row.estado === "conectado" && Boolean(gate?.aprovado),
    coletaLiberada: temAccess && row.estado === "conectado" && Boolean(gate?.aprovado),
    usuario: row.user_id || row.nickname ? { id: row.user_id, nickname: row.nickname } : null,
    expiraEm: row.expira_em ? new Date(row.expira_em).toISOString() : null,
    temRefresh,
    scope: row.scope,
    gate,
    atualizadoEm: row.atualizado_em,
  };
}
