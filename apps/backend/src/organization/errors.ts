import { ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

export function uniqueConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException('Já existe um registro com esses dados.');
  }
  throw error;
}
