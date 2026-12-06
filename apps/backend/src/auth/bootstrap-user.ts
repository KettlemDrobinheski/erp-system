import 'reflect-metadata';
import { isEmail, length } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeEmail } from './auth.dto';
import { hashPassword } from './password';

async function readPassword() {
  if (process.stdin.isTTY) throw new Error('Forneça a senha por um pipe privado.');
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin as AsyncIterable<string>) {
    input += chunk;
    if (input.length > 258) throw new Error('Senha inválida.');
  }
  const password = input.replace(/\r?\n$/, '');
  if (!length(password, 15, 128) || !password.trim() || /[\r\n\0]/.test(password)) {
    throw new Error('Use uma senha de 15 a 128 caracteres em uma única linha.');
  }
  return password;
}

async function bootstrapUser() {
  const email = normalizeEmail(process.argv[2] ?? '');
  if (process.argv.length !== 3 || email.length > 254 || !isEmail(email)) {
    throw new Error('Informe somente o e-mail como argumento.');
  }
  const passwordHash = await hashPassword(await readPassword());
  const prisma = new PrismaService();
  try {
    const created = await prisma.database.$transaction(async (tx) => {
      // Serializa o bootstrap e bloqueia outras inserções até o fim da transação.
      await tx.$executeRaw`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
      if (await tx.user.findFirst({ select: { id: true } })) return false;
      await tx.user.create({ data: { email, passwordHash }, select: { id: true } });
      return true;
    }, { isolationLevel: 'ReadCommitted' });
    if (created) {
      console.log('Usuário inicial criado.');
    } else {
      console.error('O banco já possui usuários.');
      process.exitCode = 1;
    }
  } catch {
    throw new Error('Falha ao criar o usuário inicial. Confira a conexão e as migrações.');
  } finally {
    await prisma.onApplicationShutdown();
  }
}

void bootstrapUser().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Falha ao criar o usuário inicial.');
  process.exitCode = 1;
});
