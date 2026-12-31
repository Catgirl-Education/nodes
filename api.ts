import { z } from 'zod';
import type { ApiPluginModule, PluginApi } from '../api.js';
import { manifest } from './manifest.js';
import { registerV1 } from './mod.js';
import { createNodeQueryService, createNodeService, migrateNodes, nodesError } from './service.js';
import type { User } from '../../packages/shared/src/protocol.js';
import type { WarpOption } from './model.js';
import { uuidSchema, workspaceInputSchema, nodeInputSchema, nodeQuerySchema } from './model.js';

const params = z.object({ id: uuidSchema });
const deletion = z.object({ confirmName: z.string().min(1).max(80) }).strict();

export function registerNodes({ app, db, provideService, getPluginService }: PluginApi) {
  async function destinations(actor: User) {
    const warp = getPluginService<{
      list(ctx: { actor: User }): Promise<{ cards: WarpOption[] }>;
      actions?: { point?: unknown };
    }>('warp');
    if (!warp?.actions?.point || getPluginService<{ version: number }>('actions')?.version !== 1)
      return;
    const enabled = await db.query(
      "SELECT plugin_id FROM plugin_settings WHERE enabled AND plugin_id IN ('actions','warp') AND (access_mode<>'admin_only' OR $1::boolean)",
      [actor.is_admin],
    );
    if (enabled.rowCount !== 2) return;
    const { cards } = await warp.list({ actor });
    return cards.map(({ id, label, group }) => ({ id, label, group }));
  }
  provideService(createNodeQueryService(db));
  async function validatePoint(actor: User, point?: string | null) {
    if (point && !(await destinations(actor))?.some((p) => p.id === point))
      throw nodesError('传送点不可用或无权访问，请刷新后重新选择', 409);
  }
  async function workspaceInput(actor: User, body: unknown) {
    const value = workspaceInputSchema.parse(body);
    await validatePoint(actor, value.warpPointId);
    return value;
  }
  app.get('/api/plugins/nodes/arrivals', async (req) => ({ items: await destinations(req.user!) }));
  app.put('/api/plugins/nodes/workspaces/:id/arrival', async (req) => {
    const { warpPointId } = z
      .object({ warpPointId: z.string().min(1).max(80).nullable() })
      .strict()
      .parse(req.body);
    await validatePoint(req.user!, warpPointId);
    return createNodeService(db, req.user!.id).setArrival(params.parse(req.params).id, warpPointId);
  });
  app.get('/api/plugins/nodes/workspaces', async (req) => ({
    items: await createNodeService(db, req.user!.id).listWorkspaces(),
  }));
  app.post('/api/plugins/nodes/workspaces', async (req, reply) => {
    const workspace = await createNodeService(db, req.user!.id).createWorkspace(
      await workspaceInput(req.user!, req.body),
    );
    return reply.code(201).send(workspace);
  });
  app.get('/api/plugins/nodes/workspaces/:id', async (req) =>
    createNodeService(db, req.user!.id).getWorkspace(params.parse(req.params).id),
  );
  app.put('/api/plugins/nodes/workspaces/:id', async (req) =>
    createNodeService(db, req.user!.id).updateWorkspace(
      params.parse(req.params).id,
      await workspaceInput(req.user!, req.body),
    ),
  );
  app.delete('/api/plugins/nodes/workspaces/:id', async (req, reply) => {
    const body = deletion.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ message: '请输入工作区名称以确认删除' });
    await createNodeService(db, req.user!.id).deleteWorkspace(
      params.parse(req.params).id,
      body.data.confirmName,
    );
    return reply.code(204).send();
  });
  app.get('/api/plugins/nodes/nodes', async (req) =>
    createNodeService(db, req.user!.id).queryNodes(nodeQuerySchema.parse(req.query)),
  );
  app.post('/api/plugins/nodes/workspaces/:id/nodes', async (req, reply) => {
    const node = await createNodeService(db, req.user!.id).createNode(
      params.parse(req.params).id,
      nodeInputSchema.parse(req.body),
    );
    return reply.code(201).send(node);
  });
  app.get('/api/plugins/nodes/nodes/:id', async (req) =>
    createNodeService(db, req.user!.id).getNode(params.parse(req.params).id),
  );
  app.put('/api/plugins/nodes/nodes/:id', async (req) =>
    createNodeService(db, req.user!.id).updateNode(
      params.parse(req.params).id,
      nodeInputSchema.parse(req.body),
    ),
  );
  app.delete('/api/plugins/nodes/nodes/:id', async (req, reply) => {
    await createNodeService(db, req.user!.id).deleteNode(params.parse(req.params).id);
    return reply.code(204).send();
  });
}

export const nodesApi: ApiPluginModule = {
  manifest,
  migrate: migrateNodes,
  register: registerNodes,
  registerV1,
};

export default nodesApi;
