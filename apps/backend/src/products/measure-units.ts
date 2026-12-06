import type { UnitDimension } from '../generated/prisma/client';

export const defaultMeasureUnits = [
  { code: 'UN', name: 'Unidade', dimension: 'COUNT' },
  { code: 'KG', name: 'Quilograma', dimension: 'MASS' },
  { code: 'G', name: 'Grama', dimension: 'MASS' },
  { code: 'L', name: 'Litro', dimension: 'VOLUME' },
  { code: 'ML', name: 'Mililitro', dimension: 'VOLUME' },
  { code: 'CX', name: 'Caixa', dimension: 'PACKAGING' },
  { code: 'PCT', name: 'Pacote', dimension: 'PACKAGING' },
  { code: 'FD', name: 'Fardo', dimension: 'PACKAGING' },
  { code: 'DZ', name: 'Dúzia', dimension: 'PACKAGING' },
  { code: 'M', name: 'Metro', dimension: 'LENGTH' },
] satisfies { code: string; name: string; dimension: UnitDimension }[];
