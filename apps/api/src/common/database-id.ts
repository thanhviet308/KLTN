import {
  applyDecorators,
  ParseUUIDPipe,
  type ArgumentMetadata,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { Matches, type ValidationOptions } from 'class-validator';

// SQL Server uniqueidentifier values do not require RFC version or variant bits.
export const DATABASE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function IsDatabaseId(options?: ValidationOptions) {
  const normalize = (id: unknown) =>
    typeof id === 'string' ? id.toLowerCase() : id;
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      options?.each && Array.isArray(value)
        ? value.map(normalize)
        : normalize(value),
    ),
    Matches(DATABASE_ID, options),
  );
}

export class DatabaseIdPipe extends ParseUUIDPipe {
  override async transform(value: string, metadata: ArgumentMetadata) {
    return (await super.transform(value, metadata)).toLowerCase();
  }
}
