"use client";
import { useEffect, useState } from "react";

interface CheckEndpoint {
  ok: boolean;
  status: number;
  resumo: string;
}

interface GateValidacao {
  aprovado: boolean;
  validadoEm: string;
  termoTeste: string;
  resumo: string;
  checks: {
    usersMe: CheckEndpoint;
    productsSearch: CheckEndpoint;
    productDetail: CheckEndpoint;
    ofertaConcreta: CheckEndpoint;
  };
}

interface PendenteLink {
  chaveProduto: string;
  catalogId: string | null;
  itemId: string;
  titulo: string;
  vendedor: string;
  variacao: string;
  precoCentavos: number;
  urlProduto: string;
}

interface EstadoOAuthUI {
  estado: string;
  detalhe: string;
  conectado: boolean;
  coletaLiberada: boolean;
  app: {
    clientId: string;
    temClientSecret: boolean;
    secretMascarado: string;
    redirectUri: string;
    viaEnv: boolean;
  };
  usuario: { id: string; nickname: string } | null;
  expiraEm: string | null;
  temRefresh: boolean;
  gate: GateValidacao | null;
  pendentesLink: PendenteLink[];
}

export function MercadoLivreBrowserCard() {
  const [estado, setEstado] = useState<EstadoOAuthUI>();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editouForm, setEditouForm] = useState(false);
  const [linksInput, setLinksInput] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");

  async function atualizar() {
    const r = await fetch("/api/mercadolivre", { cache: "no-store" });
    if (!r.ok) return;
    const next = (await r.json()) as EstadoOAuthUI;
    setEstado(next);
    if (!editouForm && next.app) {
      setClientId(next.app.clientId || "");
      setClientSecret(next.app.secretMascarado || "");
    }
  }

  useEffect(() => {
    void atualizar();
    const timer = setInterval(() => void atualizar(), 5000);
    return () => clearInterval(timer);
  }, [editouForm]);

  async function enviar(body: Record<string, unknown>) {
    setBusy(true);
    setErro("");
    setAviso("");
    try {
      const r = await fetch("/api/mercadolivre", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.erro || "Operação recusada");
      setEstado(data);
      if (body.acao === "salvar_credenciais") {
        setEditouForm(false);
        setAviso("Credenciais salvas com criptografia no servidor.");
      }
      if (body.acao === "iniciar_oauth" && data.autorizacaoUrl) {
        window.open(String(data.autorizacaoUrl), "_blank", "noopener,noreferrer");
        setAviso("Janela de autorização aberta no Mercado Livre. Conclua o login lá e aguarde a atualização automática.");
      }
      if (body.acao === "validar_gate") {
        setAviso(data.gate?.aprovado ? "Gate aprovado! Coleta periódica via API liberada." : "Gate executado — confira o diagnóstico abaixo.");
      }
      if (body.acao === "importar_link") {
        setAviso("Link oficial associado ao produto acompanhado.");
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha na operação");
    } finally {
      setBusy(false);
      await atualizar();
    }
  }

  const redirectUri = estado?.app?.redirectUri || "https://enzocapellari.is-a.dev/oauth/mercadolivre/callback";
  const btn = "border rounded px-3 py-2 disabled:opacity-50";
  const inp = "border rounded p-2 bg-transparent";

  return (
    <section className="border rounded p-4 space-y-4" aria-label="Conexão Mercado Livre API Oficial">
      <div className="space-y-1">
        <h2 className="text-xl font-bold">Mercado Livre — API Oficial (OAuth 2.0 + PKCE)</h2>
        <p>
          Estado: <strong>{estado?.estado || "consultando"}</strong> · {estado?.detalhe}
        </p>
        {estado?.usuario && (
          <p className="text-sm opacity-80">
            Conta conectada: <strong>{estado.usuario.nickname || estado.usuario.id}</strong>
            {estado.temRefresh ? " · Renovação automática ativa (refresh rotativo)" : " · Sem refresh_token"}
            {estado.expiraEm ? ` · Token atual válido até ${estado.expiraEm}` : ""}
          </p>
        )}
      </div>

      <div className="border rounded p-3 space-y-2">
        <p className="font-semibold">1. Redirect URI HTTPS para cadastrar no DevCenter:</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="border rounded px-2 py-1 select-all break-all">{redirectUri}</code>
          <button
            type="button"
            className={btn}
            onClick={() => {
              void navigator.clipboard?.writeText(redirectUri);
              setAviso("Redirect URI copiada para a área de transferência.");
            }}
          >
            Copiar URL
          </button>
        </div>
      </div>

      <form
        className="border rounded p-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar({ acao: "salvar_credenciais", clientId, clientSecret });
        }}
      >
        <p className="font-semibold">2. Credenciais da Aplicação (DevCenter):</p>
        <div className="flex flex-wrap gap-2">
          <input
            className={inp + " flex-1 min-w-[200px]"}
            placeholder="App ID (Client ID numérico)"
            value={clientId}
            disabled={busy || estado?.app?.viaEnv}
            onChange={(e) => {
              setEditouForm(true);
              setClientId(e.target.value);
            }}
            required
          />
          <input
            className={inp + " flex-1 min-w-[220px]"}
            type="password"
            placeholder="Secret Key (Client Secret)"
            value={clientSecret}
            disabled={busy || estado?.app?.viaEnv}
            onChange={(e) => {
              setEditouForm(true);
              setClientSecret(e.target.value);
            }}
            required={!estado?.app?.temClientSecret}
          />
          {!estado?.app?.viaEnv && (
            <button className={btn} disabled={busy}>
              Salvar credenciais
            </button>
          )}
        </div>
      </form>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn}
          disabled={busy || !estado?.app?.clientId || !estado?.app?.temClientSecret}
          onClick={() => void enviar({ acao: "iniciar_oauth" })}
        >
          3. Autorizar conta no Mercado Livre
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy || estado?.estado === "sem_credenciais" || estado?.estado === "desconectado"}
          onClick={() => void enviar({ acao: "validar_gate", termoTeste: "basquete" })}
        >
          4. Validar Gate Real da API
        </button>
        {estado?.usuario && (
          <button
            type="button"
            className={btn}
            disabled={busy}
            onClick={() => void enviar({ acao: "desconectar" })}
          >
            Desconectar conta
          </button>
        )}
      </div>

      {aviso && <p role="status">{aviso}</p>}
      {erro && (
        <p role="alert" className="text-red-400 font-medium">
          {erro}
        </p>
      )}

      {estado?.gate && (
        <div className="border rounded p-3 space-y-1 text-sm">
          <p className="font-semibold">
            Diagnóstico do Gate ({estado.gate.aprovado ? "APROVADO" : "BLOQUEADO"} em {estado.gate.validadoEm}):
          </p>
          <p>• /users/me: {estado.gate.checks.usersMe.ok ? "OK" : "FALHOU"} — {estado.gate.checks.usersMe.resumo}</p>
          <p>• /products/search: {estado.gate.checks.productsSearch.ok ? "OK" : "FALHOU"} — {estado.gate.checks.productsSearch.resumo}</p>
          <p>• /products/&#123;id&#125;: {estado.gate.checks.productDetail.ok ? "OK" : "FALHOU"} — {estado.gate.checks.productDetail.resumo}</p>
          <p>• Oferta concreta: {estado.gate.checks.ofertaConcreta.ok ? "OK" : "FALHOU"} — {estado.gate.checks.ofertaConcreta.resumo}</p>
        </div>
      )}

      {Boolean(estado?.pendentesLink?.length) && (
        <details className="border rounded p-3 space-y-2">
          <summary className="cursor-pointer font-semibold">
            Produtos aguardando link oficial do Portal de Afiliados ({estado?.pendentesLink.length})
          </summary>
          <div className="space-y-3 pt-2">
            {estado?.pendentesLink.slice(0, 15).map((p) => (
              <div key={p.chaveProduto} className="border rounded p-2 space-y-2 text-sm">
                <p>
                  <a href={p.urlProduto} target="_blank" rel="noreferrer" className="font-semibold underline">
                    {p.titulo}
                  </a>{" "}
                  · R$ {(p.precoCentavos / 100).toFixed(2)} · {p.itemId} · {p.vendedor} · {p.variacao}
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    className={inp + " flex-1 min-w-[260px]"}
                    placeholder="Cole o link oficial gerado no portal (https://mercadolivre.com/sec/... ou /social/...)"
                    value={linksInput[p.chaveProduto] || ""}
                    onChange={(e) => setLinksInput((prev) => ({ ...prev, [p.chaveProduto]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className={btn}
                    disabled={busy || !(linksInput[p.chaveProduto] || "").trim()}
                    onClick={() =>
                      void enviar({
                        acao: "importar_link",
                        chaveProduto: p.chaveProduto,
                        urlAfiliado: linksInput[p.chaveProduto],
                        origemDeclarada: "portal_afiliados_ml",
                      })
                    }
                  >
                    Associar link oficial
                  </button>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
