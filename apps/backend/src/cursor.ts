import { BadRequestException } from '@nestjs/common';

export function cursorAnchor<T>(page: number, anchor: T | null): T {
  if (page !== 1 || !anchor) {
    throw new BadRequestException('Cursor inválido para esta página ou filtro.');
  }
  return anchor;
}
