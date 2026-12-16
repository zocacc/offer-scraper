import { getDb } from '../db';
export function radarDb() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS radar_nichos (id TEXT PRIMARY KEY, dados TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_grupos (jid TEXT PRIMARY KEY, dados TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_produtos (chave TEXT PRIMARY KEY, loja TEXT NOT NULL, dados TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_vinculos (nicho TEXT NOT NULL, produto TEXT NOT NULL, PRIMARY KEY(nicho, produto));
    CREATE TABLE IF NOT EXISTS radar_precos (produto TEXT NOT NULL, em TEXT NOT NULL, preco INTEGER NOT NULL, PRIMARY KEY(produto, em));
    CREATE TABLE IF NOT EXISTS radar_candidatos (id TEXT PRIMARY KEY, nicho TEXT NOT NULL, produto TEXT NOT NULL, dados TEXT NOT NULL, em TEXT NOT NULL, UNIQUE(nicho, produto, em));
    CREATE TABLE IF NOT EXISTS radar_envios (id TEXT PRIMARY KEY, candidato TEXT NOT NULL, grupo TEXT NOT NULL, status TEXT NOT NULL, mensagem TEXT NOT NULL, em TEXT NOT NULL, detalhe TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS radar_envio_real ON radar_envios(candidato,grupo) WHERE status != 'simulado';
    CREATE INDEX IF NOT EXISTS radar_precos_produto ON radar_precos(produto, em);
    CREATE TABLE IF NOT EXISTS radar_coleta (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, estado TEXT NOT NULL, detalhe TEXT NOT NULL, lease INTEGER NOT NULL, iniciado INTEGER NOT NULL, atualizado_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_eventos (id INTEGER PRIMARY KEY, em TEXT NOT NULL, detalhe TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_locks (nome TEXT PRIMARY KEY, ate INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_ml_app_config (id INTEGER PRIMARY KEY CHECK(id=1), client_id TEXT NOT NULL DEFAULT '', client_secret_cifrado TEXT NOT NULL DEFAULT '', redirect_uri TEXT NOT NULL DEFAULT '', atualizado_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_ml_oauth_states (state_hash TEXT PRIMARY KEY, verifier_cifrado TEXT NOT NULL, expira_em INTEGER NOT NULL, criado_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_ml_oauth_sessao (id INTEGER PRIMARY KEY CHECK(id=1), estado TEXT NOT NULL, detalhe TEXT NOT NULL, access_token_cifrado TEXT NOT NULL DEFAULT '', refresh_token_cifrado TEXT NOT NULL DEFAULT '', expira_em INTEGER NOT NULL DEFAULT 0, user_id TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT '', gate_json TEXT NOT NULL DEFAULT '', atualizado_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_ml_catalogo (catalog_id TEXT PRIMARY KEY, titulo TEXT NOT NULL, status TEXT NOT NULL, tem_winner INTEGER NOT NULL, dados TEXT NOT NULL, atualizado_em TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS radar_links_importados (produto TEXT PRIMARY KEY, item_id TEXT NOT NULL, vendedor TEXT NOT NULL, variacao TEXT NOT NULL, url_afiliado TEXT NOT NULL, origem_declarada TEXT NOT NULL, importado_em TEXT NOT NULL);
  `);
  return db;
}
export function transacao<T>(fn: () => T): T {
  const db = radarDb(); db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function lock(nome: string, ms: number) {
  const db = radarDb();
  return Number(db.prepare('INSERT INTO radar_locks VALUES (?, ?) ON CONFLICT(nome) DO UPDATE SET ate=excluded.ate WHERE radar_locks.ate < ?').run(nome, Date.now()+ms, Date.now()).changes) > 0;
}
