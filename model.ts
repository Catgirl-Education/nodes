import { z } from 'zod';

export const uuidSchema = z.string().uuid();
const name = z.string().trim().min(1).max(80);
const itemId = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .transform((v) => (v.includes(':') ? v : `minecraft:${v}`))
  .pipe(z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/, '物品或方块 ID 格式无效'));

export const workspaceInputSchema = z
  .object({
    name,
    worldKey: z.string().trim().min(1).max(160),
    dimension: z.enum(['overworld', 'the_nether', 'the_end']),
    warpPointId: z.string().min(1).max(80).nullable().optional(),
  })
  .strict();

export const nodeInputSchema = z
  .object({
    alias: name,
    x: z.number().int().min(-30000000).max(30000000),
    y: z.number().int().min(-2048).max(2048),
    z: z.number().int().min(-30000000).max(30000000),
    blockName: itemId.nullable().default(null),
    roles: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(
            /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/,
            '用途请使用小写标识，如 brew:ingredient',
          ),
      )
      .max(32)
      .default([])
      .transform((v) => [...new Set(v)]),
    containerMode: z.enum(['mixed', 'dedicated']).nullable().default(null),
    boundItem: itemId.nullable().default(null),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.containerMode === 'dedicated' && !value.boundItem)
      ctx.addIssue({ code: 'custom', path: ['boundItem'], message: '专用容器必须绑定物品' });
    if (value.containerMode !== 'dedicated' && value.boundItem)
      ctx.addIssue({ code: 'custom', path: ['boundItem'], message: '只有专用容器可以绑定物品' });
  });

export const nodeQuerySchema = z
  .object({
    workspaceId: uuidSchema.optional(),
    worldKey: z.string().trim().min(1).max(160).optional(),
    dimension: workspaceInputSchema.shape.dimension.optional(),
    alias: name.optional(),
    role: z.string().trim().min(1).max(64).optional(),
    blockName: itemId.optional(),
    containerMode: z.enum(['mixed', 'dedicated']).optional(),
    boundItem: itemId.optional(),
    search: z.string().trim().max(160).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
  })
  .strict();

export type WorkspaceInput = z.input<typeof workspaceInputSchema>;
export type NodeInput = z.input<typeof nodeInputSchema>;
export type NodeQuery = z.input<typeof nodeQuerySchema>;
export type Workspace = WorkspaceInput & {
  kind?: 'normal' | 'brew';
  id: string;
  ownerId: string;
  nodeCount: number;
  createdAt: string;
  updatedAt: string;
};
export type WarpOption = { id: string; label: string; group: string };
export type Node = z.output<typeof nodeInputSchema> & {
  bindingKey?: string | null;
  id: string;
  workspaceId: string;
  workspaceName: string;
  worldKey: string;
  dimension: WorkspaceInput['dimension'];
  createdAt: string;
  updatedAt: string;
};
