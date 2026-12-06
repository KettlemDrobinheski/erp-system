import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';
import { createApplication } from '../application';
import { AuthService } from '../auth/auth.service';
import { ProvisionDto } from './dto';
import { ProvisionService } from './provision.service';

async function readInput(): Promise<Record<string, unknown>> {
  if (process.stdin.isTTY) throw new Error('Forneça o JSON por um pipe privado.');
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin as AsyncIterable<string>) {
    input += chunk;
    if (input.length > 16_384) throw new Error('Entrada muito longa.');
  }
  const parsed: unknown = JSON.parse(input);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Entrada inválida.');
  return parsed as Record<string, unknown>;
}

async function run() {
  const action = process.argv[2];
  if (process.argv.length !== 3 || !['first-company', 'grant-platform', 'revoke-platform'].includes(action)) {
    throw new Error('Comando inválido.');
  }
  const { accessToken, ...payload } = await readInput();
  if (typeof accessToken !== 'string' || !/^[A-Za-z0-9_.-]{1,2048}$/.test(accessToken)) throw new Error('Token inválido.');
  const app = await createApplication(false);
  try {
    const actor = await app.get(AuthService).authenticate(accessToken);
    const service = app.get(ProvisionService);
    if (action === 'first-company') {
      const input = plainToInstance(ProvisionDto, payload);
      if (validateSync(input, { whitelist: true, forbidNonWhitelisted: true }).length) throw new Error('Dados inválidos.');
      await service.firstCompany(actor, input);
    } else {
      const { userId } = payload;
      if (Object.keys(payload).length !== 1 || typeof userId !== 'string' || !isUUID(userId, '4')) {
        throw new Error('Identificador inválido.');
      }
      await service.platformAccess(actor, userId.toLowerCase(), action === 'grant-platform');
    }
    console.log('Provisionamento concluído.');
  } finally {
    await app.close();
  }
}

void run().catch(() => {
  console.error('Provisionamento recusado. Confira o comando, os dados, a sessão e o estado do banco.');
  process.exitCode = 1;
});
