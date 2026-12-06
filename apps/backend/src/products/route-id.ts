import { Param, ParseUUIDPipe } from '@nestjs/common';

export function ResourceId(name: string): ParameterDecorator {
  return Param(name, new ParseUUIDPipe({ version: '4' }), { transform: (value: string) => value.toLowerCase() });
}
