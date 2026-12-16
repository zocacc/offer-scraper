import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const filhos = [];

function subir(nome, comando, args, cwd) {
  const proc = spawn(comando, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  proc.on("exit", (code) => {
    console.log(`[${nome}] encerrado (codigo ${code ?? 0})`);
  });
  filhos.push(proc);
}

const raiz = process.cwd();
const waDir = path.join(raiz, "servicos", "whatsapp");
const appUrl = (process.env.APP_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const producao = process.argv.includes("--producao") || process.env.PEGA_PRODUCAO === "1";

/** Segredo compartilhado entre painel, coletor e WhatsApp (dados/segredo-interno). */
function segredoInterno() {
  const doEnv = (process.env.PEGA_SEGREDO_INTERNO || "").trim();
  if (doEnv) return doEnv;
  const dir = process.env.PEGA_DADOS_DIR || path.join(raiz, "dados");
  fs.mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, "segredo-interno");
  for (let i = 0; i < 5; i++) {
    try {
      const lido = fs.readFileSync(arquivo, "utf8").trim();
      if (lido) return lido;
    } catch {
      /* ainda nao existe */
    }
    const novo = crypto.randomBytes(32).toString("hex");
    const tmp = `${arquivo}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, novo, { mode: 0o600 });
      fs.linkSync(tmp, arquivo);
      return novo;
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
  throw new Error(`Nao foi possivel criar ${arquivo}`);
}
const SEGREDO = segredoInterno();

if (producao && !fs.existsSync(path.join(raiz, ".next", "BUILD_ID"))) {
  console.log("[tudo] Modo producao sem build. Rode antes: npm run build (ou use npm run producao).");
  process.exit(1);
}

console.log(
  `[tudo] Subindo pega-oferta ${producao ? "(PRODUCAO)" : "(desenvolvimento)"}: Web + WhatsApp QR + Radar por nicho (15 min), revisão humana...`
);
subir("web", "npm", ["run", producao ? "start" : "dev"], raiz);

if (fs.existsSync(path.join(waDir, "node_modules"))) {
  subir("whatsapp", "npm", ["start"], waDir);
} else {
  console.log("[tudo] servicos/whatsapp nao instalado. Rode: cd servicos/whatsapp && npm install");
}

// Coletor continuo de todas as fontes ativas a cada 20 segundos (sem duplicar)
let coletandoFontes = false;
async function rodarColetorContinuo() {
  if (coletandoFontes) return;
  coletandoFontes = true;
  try {
    const res = await fetch(`${appUrl}/api/radar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-pega-segredo": SEGREDO },
      body: JSON.stringify({ acao: "coletar" }),
    });
    if (!res.ok) return;
    const out = await res.json().catch(() => ({}));
    if (out?.novas > 0) {
      console.log(`[coletor-20s] +${out.novas} novas ofertas (${out.duplicadas || 0} duplicadas barradas)`);
    }
  } catch {
    /* servidor ainda subindo */
  } finally {
    coletandoFontes = false;
  }
}

const inicioColetor = setTimeout(() => {
  rodarColetorContinuo();
}, 6_000);

const timerColetor = setInterval(() => {
  rodarColetorContinuo();
}, 15 * 60_000);

// O Piloto Automatico agora roda dentro do proprio servidor (src/instrumentation.ts).

function encerrar() {
  clearTimeout(inicioColetor);
  clearInterval(timerColetor);
  for (const p of filhos) {
    try {
      p.kill();
    } catch {
      /* ja encerrado */
    }
  }
  process.exit(0);
}

process.on("SIGINT", encerrar);
process.on("SIGTERM", encerrar);