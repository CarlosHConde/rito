// Verificação em duas etapas (TOTP, RFC 6238): o código de 6 dígitos do aplicativo autenticador, além da senha.
// Funciona com Google Authenticator, Microsoft Authenticator, Authy e os gerenciadores de senha. Nada de SMS.
//   POST /api/eu/duas-etapas/iniciar    { senha }          segredo para pôr no aplicativo
//   POST /api/eu/duas-etapas/confirmar  { codigo }         liga e devolve os códigos de reserva (só desta vez)
//   POST /api/eu/duas-etapas/desligar   { senha, codigo }
//   POST /api/equipe/:id/duas-etapas/desligar              o responsável destrava quem perdeu o celular
// O responsável que perdeu tudo: no servidor, npm run duas-etapas:desligar -- email@escritorio
import crypto from 'node:crypto';
import { banco, linha, query } from './db.js';
import { falha } from './http.js';
import { cifrar, decifrar, CONTEXTO } from './segredos.js';

const PASSO_S = 30;
const RESERVAS = 10;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function base32(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function deBase32(s) {
  const bits = [...s].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}
export function codigoTotp(segredo, passo) {
  const n = Buffer.alloc(8);
  n.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', deBase32(segredo)).update(n).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const passoAgora = (agora = Date.now()) => Math.floor(agora / 1000 / PASSO_S);

/** passo em que o código vale (aceita o anterior e o seguinte: relógio do celular um pouco fora); null se não vale */
export function conferirTotp(segredo, codigo, agora = Date.now()) {
  const c = String(codigo || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  let achou = null;
  for (const d of [-1, 0, 1]) {
    const p = passoAgora(agora) + d;
    if (crypto.timingSafeEqual(Buffer.from(codigoTotp(segredo, p)), Buffer.from(c))) achou = p;
  }
  return achou;
}
const normalizarReserva = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Confere o segundo fator e o gasta na mesma operação (dois logins ao mesmo tempo não usam o mesmo código).
 * Usa o banco fora do escritório: no login ainda não há conta escolhida.
 */
export async function gastarCodigo(usuarioId, contaId, codigo) {
  const u = (await banco().query('SELECT totp_segredo FROM usuarios WHERE id = $1 AND totp_ativo_em IS NOT NULL', [usuarioId])).rows[0];
  if (!u) return false;
  const reserva = normalizarReserva(codigo);
  if (reserva.length === 10) {
    return (await banco().query('UPDATE usuarios SET totp_reservas = array_remove(totp_reservas, $2) WHERE id = $1 AND $2 = ANY(totp_reservas)', [usuarioId, sha(reserva)])).rowCount === 1;
  }
  const segredo = decifrar(u.totp_segredo, CONTEXTO.totp(contaId, usuarioId));
  if (!segredo) falha(503, 'Não foi possível conferir o código: a chave de segredos do servidor mudou. Use um código de reserva.');
  const passo = conferirTotp(segredo, codigo);
  if (passo === null) return false;
  return (await banco().query('UPDATE usuarios SET totp_passo = $2 WHERE id = $1 AND (totp_passo IS NULL OR totp_passo < $2)', [usuarioId, passo])).rowCount === 1;
}

export async function iniciar(u) {
  const atual = await linha('SELECT totp_ativo_em FROM usuarios WHERE id = $1', [u.id]);
  if (atual.totp_ativo_em) falha(409, 'A verificação em duas etapas já está ligada.');
  const segredo = base32(crypto.randomBytes(20));
  await query('UPDATE usuarios SET totp_segredo = $2, totp_passo = NULL WHERE id = $1', [u.id, cifrar(segredo, CONTEXTO.totp(u.conta_id, u.id))]);
  const rotulo = encodeURIComponent(`Rito:${u.email}`);
  return { segredo, endereco: `otpauth://totp/${rotulo}?secret=${segredo}&issuer=Rito&digits=6&period=${PASSO_S}` };
}

export async function confirmar(u, codigo) {
  const a = await linha('SELECT totp_segredo, totp_ativo_em FROM usuarios WHERE id = $1 FOR UPDATE', [u.id]);
  if (a.totp_ativo_em) falha(409, 'A verificação em duas etapas já está ligada.');
  const segredo = a.totp_segredo && decifrar(a.totp_segredo, CONTEXTO.totp(u.conta_id, u.id));
  if (!segredo) falha(409, 'Comece de novo: o código do aplicativo ainda não foi gerado.');
  const passo = conferirTotp(segredo, codigo);
  if (passo === null) falha(400, 'Código incorreto. Confira o aplicativo e se a hora do celular está automática.');
  const reservas = Array.from({ length: RESERVAS }, () => base32(crypto.randomBytes(7)).slice(0, 10).toLowerCase());
  await query('UPDATE usuarios SET totp_ativo_em = now(), totp_passo = $2, totp_reservas = $3 WHERE id = $1', [u.id, passo, reservas.map(sha)]);
  // quem já estava logado em outro aparelho entra de novo, agora com as duas etapas
  await query('DELETE FROM sessoes WHERE usuario_id = $1 AND id <> $2', [u.id, u.sessao]);
  return reservas.map((r) => `${r.slice(0, 5)}-${r.slice(5)}`);
}
export const LIMPAR = `totp_segredo = NULL, totp_ativo_em = NULL, totp_passo = NULL, totp_reservas = '{}'`;
