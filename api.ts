import { z } from 'zod';
import type { ApiPluginModule, PluginApi } from '../api.js';
import { manifest } from './manifest.js';
import { createNodeQueryService, createNodeService, migrateNodes } from './service.js';
import { uuidSchema, workspaceInputSchema, nodeInputSchema, nodeQuerySchema } from './model.js';

const params = z.object({ id: uuidSchema });
const deletion = z.object({ confirmName: z.string().min(1).max(80) }).strict();

export function registerNodes({ app, db, provideService }: PluginApi) {
  provideService(createNodeQueryService(db));
  app.get('/api/plugins/nodes/workspaces', async (req) => ({
    items: await createNodeService(db, req.user!.id).listWorkspaces(),
  }));
  app.post('/api/plugins/nodes/workspaces', async (req, reply) => {
    const workspace = await createNodeService(db, req.user!.id).createWorkspace(
      workspaceInputSchema.parse(req.body),
    );
    return reply.code(201).send(workspace);
  });
  app.get('/api/plugins/nodes/workspaces/:id', async (req) =>
    createNodeService(db, req.user!.id).getWorkspace(params.parse(req.params).id),
  );
  app.put('/api/plugins/nodes/workspaces/:id', async (req) =>
    createNodeService(db, req.user!.id).updateWorkspace(
      params.parse(req.params).id,
      workspaceInputSchema.parse(req.body),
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
};

export default nodesApi;
