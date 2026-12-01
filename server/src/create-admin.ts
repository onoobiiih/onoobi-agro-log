// Cria (ou promove) o primeiro administrador num servidor novo, sem os dados de demonstração.
// Uso:  bun src/create-admin.ts voce@empresa.com.br "Seu Nome"
// Senha: defina ADMIN_PASSWORD (mín. 10 caracteres) ou deixe em branco para gerar uma aleatória.
import { hashPassword } from './auth';
import { sql } from './db';
import { migrate } from './migrate';

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = String(emailArg ?? '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Uso: bun src/create-admin.ts email@dominio "Nome"');
  process.exit(1);
}
const name = nameParts.join(' ').trim() || 'Administrador';
const generated = !process.env.ADMIN_PASSWORD;
const password = process.env.ADMIN_PASSWORD || Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 55]).join('');
if (password.length < 10) {
  console.error('ADMIN_PASSWORD precisa ter pelo menos 10 caracteres.');
  process.exit(1);
}

await migrate(false);
const [existing] = await sql`SELECT id FROM users WHERE lower(email) = ${email}`;
if (existing) {
  await sql`UPDATE users SET is_admin = true, status = 'ativo' WHERE id = ${existing.id}`;
  console.log(`[admin] ${email} já existia e agora é administrador (senha mantida).`);
} else {
  await sql`INSERT INTO users (email, name, password_hash, is_admin) VALUES (${email}, ${name}, ${await hashPassword(password)}, true)`;
  console.log(`[admin] administrador criado: ${email}`);
  if (generated) console.log(`[admin] senha gerada (anote agora, ela não aparece de novo): ${password}`);
  console.log('[admin] Depois de entrar, troque a senha e cadastre as organizações e o seu pessoal em Administração.');
}
await sql.close();
