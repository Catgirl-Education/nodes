import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import type { PluginApi } from '../api.js';
import type { User } from '../../packages/shared/src/protocol.js';
import { createNodeService, nodesError } from './service.js';
import { uuidSchema, workspaceInputSchema, type Workspace } from './model.js';

const kind = z.enum(['normal', 'brew']);
const registration = z
  .object({
    requestId: uuidSchema,
    botId: uuidSchema,
    workspaceId: uuidSchema,
    x: z.number().int().min(-30000000).max(30000000),
    y: z.number().int().min(-2048).max(2048),
    z: z.number().int().min(-30000000).max(30000000),
    blockName: z
      .string()
      .max(160)
      .regex(/^minecraft:[a-z0-9_]+$/),
    blockLabel: z.string().trim().max(64).optional(),
    player: z
      .string()
      .regex(/^[a-zA-Z0-9_]{1,16}$/)
      .optional(),
    afterSummon: z.boolean().default(false),
  })
  .strict();
const observation = z.discriminatedUnion('state', [
  z.object({ state: z.literal('unreachable') }),
  z.object({
    state: z.literal('block'),
    blockName: z.string(),
    role: z.enum(['brew:ingredient', 'brew:fermenter', 'brew:distillery', 'brew:aging']).optional(),
    label: z.string().optional(),
    bindingKey: z.string().optional(),
    item: z.string().optional(),
  }),
]);
type Warp = {
  network: {
    submit(
      ctx: { actor: User; requestId: string; profile: true },
      intent: { kind: 'summon'; botId: string; player: string },
    ): Promise<unknown>;
  };
};
type Queue = {
  getBotState(user: string, bot: string): Promise<{ busy: boolean; paused: boolean }>;
};
type Bot = {
  id: string;
  name: string;
  brew: boolean;
  actions: boolean;
  warp: boolean;
  queued: boolean;
};
function actor(req: FastifyRequest) {
  if (!req.user || req.user.disabled || !req.apiTokenId) throw nodesError('请先配对 Mod', 401);
  return req.user;
}
function view({ id, name, worldKey, dimension, kind }: Workspace) {
  return { id, name, worldKey, dimension, kind };
}
export function registerV1(api: PluginApi) {
  async function owned(user: User) {
    const { rows } = await api.db.query<Bot>(
      `WITH allowed AS (SELECT plugin_id,access_mode,allowed_bot_ids FROM plugin_settings WHERE enabled AND (access_mode<>'admin_only' OR $2::boolean))
      SELECT b.id,COALESCE(b.mc_username,b.name) AS name,
      ((modules->'plugins') ? 'brew' AND 'brew' IN (SELECT plugin_id FROM allowed WHERE access_mode<>'bot_allowlist' OR allowed_bot_ids ? b.id::text)) AS brew,
      ((modules->'plugins') ? 'actions' AND 'actions' IN (SELECT plugin_id FROM allowed WHERE access_mode<>'bot_allowlist' OR allowed_bot_ids ? b.id::text)) AS actions,
      ((modules->'plugins') ? 'warp' AND 'warp' IN (SELECT plugin_id FROM allowed WHERE access_mode<>'bot_allowlist' OR allowed_bot_ids ? b.id::text)) AS warp,
      (modules->'plugins') ? 'queue' AS queued
      FROM bots b WHERE owner_id=$1 ORDER BY b.name`,
      [user.id, user.is_admin],
    );
    return rows
      .filter((b) => b.actions || b.brew)
      .map((b) => ({ ...b, online: !!api.position(b.id) }));
  }
  async function checkKind(user: User, k: string) {
    if (k === 'brew' && !(await owned(user)).some((b) => b.brew))
      throw nodesError('请先给自己的 Bot 挂载酿酒插件', 409);
  }
  api.app.get('/directory', async (req, reply) => {
    const user = actor(req);
    reply.header('cache-control', 'private, no-store');
    const spaces = await createNodeService(api.db, user.id).listWorkspaces();
    return {
      ok: true,
      data: {
        workspaces: spaces.map(view),
        bots: (await owned(user)).map(({ queued, ...b }) => b),
      },
    };
  });
  api.app.post('/workspaces', async (req, reply) => {
    const user = actor(req);
    const { kind: k, ...workspace } = workspaceInputSchema
      .omit({ warpPointId: true })
      .extend({ kind: kind.default('normal') })
      .parse(req.body);
    await checkKind(user, k);
    const data = await createNodeService(api.db, user.id).createWorkspace(workspace, k);
    return reply.code(201).send({ ok: true, data: view(data) });
  });
  api.app.put('/workspaces/:id/kind', async (req) => {
    const user = actor(req);
    const { id } = z.object({ id: uuidSchema }).parse(req.params);
    const { kind: k } = z.object({ kind }).strict().parse(req.body);
    await checkKind(user, k);
    return { ok: true, data: view(await createNodeService(api.db, user.id).setKind(id, k)) };
  });
  api.app.post('/registrations', async (req, reply) => {
    const user = actor(req);
    const {
      workspaceId,
      botId,
      x,
      y,
      z: height,
      blockName,
      blockLabel,
      requestId,
      afterSummon,
      player,
    } = registration.parse(req.body);
    const nodes = createNodeService(api.db, user.id);
    const workspace = await nodes.getWorkspace(workspaceId);
    const cellar = workspace.kind === 'brew';
    const bot = (await owned(user)).find((b) => b.id === botId);
    if (!bot || (cellar && !bot.brew)) throw nodesError('请选择自己名下可核验该工作区的 Bot', 403);
    if (!bot.online) throw nodesError('登记 Bot 不在线', 409);
    if (bot.queued) {
      const q = await api.getPluginService<Queue>('queue')?.getBotState(user.id, botId);
      if (!q || q.busy || q.paused) throw nodesError('登记 Bot 忙碌或队列不可用', 409);
    }
    const plugin = bot.brew ? 'brew' : 'actions';
    const pos = { x, y, z: height };
    const input = {
      op: 'inspect-block',
      ...pos,
      dimension: workspace.dimension,
      ...(plugin === 'brew' ? { cellar, blockName } : { deadline: Date.now() + 10000 }),
    };
    let result: z.infer<typeof observation> | undefined;
    try {
      for await (const frame of api.task({
        id: botId,
        run: randomUUID(),
        type: 'plugin',
        plugin,
        input,
      })) {
        const parsed = observation.safeParse(frame);
        if (parsed.success) result = parsed.data;
      }
    } catch (error) {
      throw nodesError(error instanceof Error ? error.message : 'Bot 核验失败，请稍后重试', 409);
    }
    if (!result) throw nodesError('Bot 没有返回有效核验结果', 409);
    if (result.state === 'unreachable') {
      if (afterSummon) throw nodesError('召集后仍无法核验，请检查维度、区块与距离', 409);
      const warp = bot.warp && api.getPluginService<Warp>('warp');
      if (!warp || !warp.network) throw nodesError('请让 Bot 靠近方块，或为其挂载 Warp', 409);
      const profile = user.mc_accounts?.find(
        (a) => a.username.toLowerCase() === player?.toLowerCase(),
      );
      if (!profile) throw nodesError('请先绑定当前游戏角色再召集 Bot', 403);
      const transfer = await warp.network.submit(
        { actor: user, requestId, profile: true },
        { kind: 'summon', botId, player: profile.username },
      );
      return reply.code(202).send({ ok: true, data: { state: 'summoning', transfer } });
    }
    if (result.blockName !== blockName || /^minecraft:(air|cave_air|void_air)$/.test(blockName))
      throw nodesError('Bot 核验的方块与准星目标不符', 409);
    const { role, label, bindingKey, item } = result;
    const fallback =
      blockLabel && /\p{Script=Han}/u.test(blockLabel) && !/[\p{C}§#]/u.test(blockLabel)
        ? blockLabel
        : blockName.slice(10);
    const container =
      /^minecraft:(chest|trapped_chest|barrel|(?:[a-z_]+_)?shulker_box|hopper|dropper|dispenser|furnace|smoker|blast_furnace|crafter|ender_chest|brewing_stand)$/.test(
        blockName,
      );
    const node = await nodes.createNode(
      workspaceId,
      {
        ...pos,
        alias: label || fallback,
        blockName,
        roles: role ? [role] : [],
        containerMode: item ? 'dedicated' : container && !role ? 'mixed' : null,
        boundItem: item ?? null,
      },
      { workspace, bindingKey, numbered: !!role },
    );
    return reply.code(201).send({
      ok: true,
      data: {
        state: 'registered',
        id: node.id,
        alias: node.alias,
        roles: node.roles,
        containerMode: node.containerMode,
      },
    });
  });
}
