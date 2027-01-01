// npm run duas-etapas:desligar -- email@escritorio
// Para quem é o responsável e perdeu o celular e os códigos de reserva. Precisa de acesso ao servidor.
import { abrirBanco, banco, fecharBanco } from '../src/db.js';
import { LIMPAR } from '../src/duas-etapas.js';

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email.includes('@')) { console.error('Use: npm run duas-etapas:desligar -- email@escritorio'); process.exit(1); }
abrirBanco();
try {
  const r = await banco().query(`UPDATE usuarios SET ${LIMPAR} WHERE lower(email) = $1 RETURNING id`, [email]);
  if (!r.rowCount) throw new Error('Não há conta com este e-mail.');
  await banco().query('DELETE FROM sessoes WHERE usuario_id = $1', [r.rows[0].id]);
  console.log('Verificação em duas etapas desligada. A pessoa precisa entrar de novo com a senha e ligar outra vez.');
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await fecharBanco(); process.exit(); }
