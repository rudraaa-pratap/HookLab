import { z } from 'zod';

export const apiErrorSchema = z.object({
  ok: z.literal(false),
  error: z.string(),
});

export const apiOkSchema = z.object({
  ok: z.literal(true),
});

export const userDtoSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  createdAt: z.string(),
});

export const projectDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  redactSensitiveHeaders: z.boolean(),
  retentionDays: z.number().int(),
  createdAt: z.string(),
});

export type UserDto = z.infer<typeof userDtoSchema>;
export type ProjectDto = z.infer<typeof projectDtoSchema>;

export function toUserDto(row: {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
}): UserDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toProjectDto(row: {
  id: string;
  name: string;
  redactSensitiveHeaders: boolean;
  retentionDays: number;
  createdAt: Date;
}): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    redactSensitiveHeaders: row.redactSensitiveHeaders,
    retentionDays: row.retentionDays,
    createdAt: row.createdAt.toISOString(),
  };
}
