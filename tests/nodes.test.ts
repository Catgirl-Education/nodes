import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { database, migrate } from '../../../apps/api/src/db.js';
import { buildApp } from '../../../apps/api/src/app.js';
import { hashPassword } from '../../../apps/api/src/password.js';
import { config } from '../../../packages/shared/src/config.js';
import { apiPlugins, type ApiPluginModule } from '../../api.js';
import { nodeInputSchema, nodeQuerySchema, type Workspace, type Node } from '../model.js';
import { createNodeService, migrateNodes, type NodeQueryService } from '../service.js';

test('container contracts, item IDs and query bounds are validated', () => {
  const input = { alias: '瓶子箱', x: 0, y: 64, z: -2 };
  assert.equal(nodeInputSchema.safeParse({ ...input, containerMode: 'dedicated' }).success, false);
  assert.equal(nodeInputSchema.safeParse({ ...input, boundItem: 'glass_bottle' }).success, false);
  const value = nodeInputSchema.parse({
    ...input,
    containerMode: 'dedicated',
    boundItem: 'glass_bottle',
    roles: ['brew:ingredient', 'brew:ingredient'],
  });
  assert.equal(value.boundItem, 'minecraft:glass_bottle');
  assert.deepEqual(value.roles, ['brew:ingredient']);
  assert.equal(nodeInputSchema.safeParse({ ...input, ownerId: randomUUID() }).success, false);
  assert.equal(nodeInputSchema.safeParse({ ...input, x: 0.5 }).success, false);
  assert.equal(nodeInputSchema.safeParse({ ...input, roles: ['invalid role'] }).success, false);
  assert.equal(nodeQuerySchema.safeParse({ limit: 201 }).success, false);
  assert.equal(nodeQuerySchema.safeParse({ offset: -1 }).success, false);
});

test(
  'nodes API and reusable service: CRUD, ownership, constraints, filters and platform switches',
  {
    skip: !process.env.NODES_TEST_DATABASE_URL,
  },
  async (t) => {
    const adminDb = database(process.env.NODES_TEST_DATABASE_URL!);
    const schema = `test_nodes_${randomUUID().replaceAll('-', '')}`;
    await adminDb.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.NODES_TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const db = database(url.toString());
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    // The dynamic host only loads static fallbacks with an installation directory.
    const fixtureId = 'nodes-test-' + randomUUID();
    const fixture = join(process.cwd(), 'plugins', fixtureId);
    await mkdir(fixture);
    const consumerRoute = '/api/plugins/' + fixtureId + '/query';
    const consumer: ApiPluginModule = {
      manifest: {
        id: fixtureId,
        name: 'Nodes service test consumer',
        version: '1.0.0',
        description: 'Exercises the published query service',
        author: 'Test',
        scope: 'platform',
        dependencies: ['nodes'],
        defaultEnabled: false,
      },
      register(api) {
        const nodes = api.getPluginService<NodeQueryService>('nodes');
        assert.ok(nodes, 'nodes must publish its service before dependent registration');
        api.app.get(consumerRoute, (req) => {
          const reader = nodes.forUser(req.user!.id);
          assert.equal('createNode' in reader, false);
          return reader.queryNodes(nodeQuerySchema.parse(req.query));
        });
      },
    };
    apiPlugins.push(consumer);
    try {
      await migrate(db);
      await migrateNodes(db);
      await migrateNodes(db);
      const owner = randomUUID(),
        other = randomUUID(),
        admin = randomUUID();
      const hash = await hashPassword('nodes-test-password-123');
      await db.query(
        `INSERT INTO users(id,username,password_hash,is_admin)
      VALUES($1,'nodes-owner',$4,false),($2,'nodes-other',$4,false),($3,'nodes-admin',$4,true)`,
        [owner, other, admin, hash],
      );
      app = await buildApp(
        {
          ...config(),
          databaseUrl: url.toString(),
          devBypass: false,
          production: false,
          logLevel: 'silent',
          runnerUrl: 'http://127.0.0.1:1',
          origin: 'http://localhost:5173',
        },
        db,
      );
      const login = async (username: string) => {
        const res = await app!.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { username, password: 'nodes-test-password-123' },
        });
        assert.equal(res.statusCode, 200, res.body);
        return { session: res.cookies[0].value };
      };
      const ownerCookies = await login('nodes-owner'),
        otherCookies = await login('nodes-other'),
        adminCookies = await login('nodes-admin');
      const root = '/api/plugins/nodes';
      const toggle = async (enabled: boolean) => {
        const res = await app!.inject({
          method: 'PATCH',
          url: '/api/admin/plugins/nodes',
          cookies: adminCookies,
          payload: { enabled },
        });
        assert.equal(res.statusCode, 200, res.body);
      };
      const service = createNodeService(db, owner),
        stranger = createNodeService(db, other);
      let workspace: Workspace, node: Node;

      await t.test(
        'platform plugin needs login and admin enablement, but needs no Bot',
        async () => {
          assert.equal((await app!.inject(`${root}/workspaces`)).statusCode, 401);
          assert.equal(
            (await app!.inject({ url: `${root}/workspaces`, cookies: ownerCookies })).statusCode,
            404,
          );
          assert.equal(
            (
              await app!.inject({
                method: 'PATCH',
                url: '/api/admin/plugins/nodes',
                cookies: ownerCookies,
                payload: { enabled: true },
              })
            ).statusCode,
            403,
          );
          await toggle(true);
          const list = await app!.inject({ url: `${root}/workspaces`, cookies: ownerCookies });
          assert.equal(list.statusCode, 200, list.body);
          assert.deepEqual(list.json().items, []);
          const created = await app!.inject({
            method: 'POST',
            url: `${root}/workspaces`,
            cookies: ownerCookies,
            payload: { name: '北区酒庄', worldKey: 'server:main', dimension: 'overworld' },
          });
          assert.equal(created.statusCode, 201, created.body);
          workspace = created.json();
          assert.equal(workspace.ownerId, owner);
          assert.equal(workspace.nodeCount, 0);
          assert.equal(workspace.warpPointId, null);
          const point = 'home:' + randomUUID();
          const saved = await service.setArrival(workspace.id, point);
          assert.equal(saved.warpPointId, point);
          assert.equal(saved.dimension, workspace.dimension);
          assert.equal(saved.worldKey, workspace.worldKey);
          await assert.rejects(stranger.setArrival(workspace.id, null), /不存在/);
          assert.equal((await service.listWorkspaces())[0].warpPointId, point);
          const fields = {
            name: workspace.name,
            worldKey: workspace.worldKey,
            dimension: workspace.dimension,
          };
          assert.equal((await service.updateWorkspace(workspace.id, fields)).warpPointId, point);
          const invalidEdit = await app!.inject({
            method: 'PUT',
            url: root + '/workspaces/' + workspace.id,
            cookies: ownerCookies,
            payload: { ...fields, name: '不应保存', warpPointId: 'home:' + randomUUID() },
          });
          assert.equal(invalidEdit.statusCode, 409);
          assert.equal((await service.getWorkspace(workspace.id)).name, workspace.name);
          assert.equal(
            (await service.updateWorkspace(workspace.id, { ...fields, warpPointId: null }))
              .warpPointId,
            null,
          );
          const forged = await app!.inject({
            method: 'PUT',
            url: root + '/workspaces/' + workspace.id + '/arrival',
            cookies: ownerCookies,
            payload: { warpPointId: point },
          });
          assert.equal(forged.statusCode, 409);
        },
      );
      await t.test(
        'dedicated node creation validates and normalizes the container contract',
        async () => {
          const path = `${root}/workspaces/${workspace.id}/nodes`;
          const value = {
            alias: '玻璃瓶箱',
            x: 10,
            y: 64,
            z: -8,
            blockName: 'barrel',
            roles: ['brew:ingredient'],
            containerMode: 'dedicated',
          };
          assert.equal(
            (
              await app!.inject({
                method: 'POST',
                url: path,
                cookies: ownerCookies,
                payload: value,
              })
            ).statusCode,
            400,
          );
          const res = await app!.inject({
            method: 'POST',
            url: path,
            cookies: ownerCookies,
            payload: { ...value, boundItem: 'glass_bottle' },
          });
          assert.equal(res.statusCode, 201, res.body);
          node = res.json();
          assert.equal(node.blockName, 'minecraft:barrel');
          assert.equal(node.boundItem, 'minecraft:glass_bottle');
          assert.equal((await service.getWorkspace(workspace.id)).nodeCount, 1);
        },
      );
      await t.test(
        'HTTP and service calls cannot access another user’s workspace or node',
        async () => {
          for (const path of [
            `/workspaces/${workspace.id}`,
            `/nodes/${node.id}`,
            `/nodes?workspaceId=${workspace.id}`,
          ])
            assert.equal(
              (await app!.inject({ url: root + path, cookies: otherCookies })).statusCode,
              404,
            );
          assert.deepEqual(
            (await app!.inject({ url: `${root}/nodes`, cookies: otherCookies })).json(),
            { items: [], total: 0 },
          );
          const value = { alias: '越权', x: 1, y: 2, z: 3 };
          assert.equal(
            (
              await app!.inject({
                method: 'POST',
                url: `${root}/workspaces/${workspace.id}/nodes`,
                cookies: otherCookies,
                payload: value,
              })
            ).statusCode,
            404,
          );
          assert.equal(
            (
              await app!.inject({
                method: 'PUT',
                url: `${root}/nodes/${node.id}`,
                cookies: otherCookies,
                payload: value,
              })
            ).statusCode,
            404,
          );
          assert.equal(
            (
              await app!.inject({
                method: 'DELETE',
                url: `${root}/workspaces/${workspace.id}`,
                cookies: otherCookies,
                payload: { confirmName: workspace.name },
              })
            ).statusCode,
            404,
          );
          await assert.rejects(stranger.getNode(node.id), { statusCode: 404 });
          await assert.rejects(stranger.deleteNode(node.id), { statusCode: 404 });
          assert.equal((await service.getNode(node.id)).alias, '玻璃瓶箱');
        },
      );
      await t.test(
        'duplicates conflict, a populated workspace cannot change world, and IDs survive renaming',
        async () => {
          await assert.rejects(
            service.createNode(workspace.id, { alias: node.alias, x: 100, y: 0, z: 0 }),
            { statusCode: 409 },
          );
          await assert.rejects(
            service.createNode(workspace.id, { alias: '同坐标', x: node.x, y: node.y, z: node.z }),
            { statusCode: 409 },
          );
          await assert.rejects(
            service.updateWorkspace(workspace.id, {
              name: '改名',
              worldKey: 'elsewhere',
              dimension: 'the_end',
            }),
            { statusCode: 409 },
          );
          const res = await app!.inject({
            method: 'PUT',
            url: `${root}/workspaces/${workspace.id}`,
            cookies: ownerCookies,
            payload: { name: '南区酒庄', worldKey: 'server:main', dimension: 'overworld' },
          });
          assert.equal(res.statusCode, 200, res.body);
          const update = await app!.inject({
            method: 'PUT',
            url: `${root}/nodes/${node.id}`,
            cookies: ownerCookies,
            payload: {
              alias: '空瓶箱',
              x: 11,
              y: 64,
              z: -8,
              containerMode: 'dedicated',
              boundItem: 'glass_bottle',
              roles: ['brew:ingredient'],
            },
          });
          assert.equal(update.statusCode, 200, update.body);
          assert.equal(update.json().id, node.id);
          assert.equal((await service.getNode(node.id)).workspaceName, '南区酒庄');
          assert.equal(typeof (await service.getNode(node.id)).createdAt, 'string');
        },
      );
      await t.test(
        'queries combine scope, role and item filters, count empty pages, and treat search literally',
        async () => {
          const second = await service.createNode(workspace.id, {
            alias: '工具箱',
            x: 0,
            y: 0,
            z: 0,
            containerMode: 'mixed',
            roles: ['brew:tools'],
          });
          const otherWorkspace = await service.createWorkspace({
            name: '另一酒庄',
            worldKey: 'elsewhere',
            dimension: 'the_nether',
          });
          await service.createNode(otherWorkspace.id, { alias: '空瓶箱', x: 0, y: 0, z: 0 });
          assert.equal(
            (
              await service.queryNodes({
                workspaceId: workspace.id,
                role: 'brew:ingredient',
                boundItem: 'glass_bottle',
                worldKey: 'server:main',
                dimension: 'overworld',
              })
            ).total,
            1,
          );
          const paged = await service.queryNodes({
            workspaceId: workspace.id,
            limit: 1,
            offset: 9,
          });
          assert.equal(paged.total, 2);
          assert.deepEqual(paged.items, []);
          assert.equal((await service.queryNodes({ search: "%' OR 1=1 --" })).total, 0);
          assert.equal((await service.queryNodes({ alias: '空瓶箱' })).total, 2);
          assert.equal(
            (await service.queryNodes({ containerMode: 'mixed' })).items[0].id,
            second.id,
          );
          const res = await app!.inject({
            url: `${root}/nodes?workspaceId=${workspace.id}&role=brew%3Aingredient&boundItem=glass_bottle`,
            cookies: ownerCookies,
          });
          assert.equal(res.statusCode, 200, res.body);
          assert.equal(res.json().items[0].id, node.id);
          await assert.rejects(
            db.query(
              `INSERT INTO plugin_nodes_nodes(id,workspace_id,alias,x,y,z,bound_item) VALUES($1,$2,'invalid',99,99,99,'stone')`,
              [randomUUID(), workspace.id],
            ),
            { code: '23514' },
          );
          await service.deleteWorkspace(otherWorkspace.id, otherWorkspace.name);
        },
      );
      await t.test(
        'another plugin can query registered data through the read-only service with current access checks',
        async () => {
          const setPlugin = (id: string, payload: { enabled?: boolean; accessMode?: string }) =>
            app!.inject({
              method: 'PATCH',
              url: `/api/admin/plugins/${id}`,
              cookies: adminCookies,
              payload,
            });
          const getNodes = (cookies: typeof ownerCookies, query = '') =>
            app!.inject({ url: `${consumerRoute}${query}`, cookies });
          assert.equal((await setPlugin(consumer.manifest.id, { enabled: true })).statusCode, 200);
          try {
            const query = `?workspaceId=${workspace.id}&role=brew%3Aingredient`;
            const own = await getNodes(ownerCookies, query);
            assert.equal(own.statusCode, 200, own.body);
            assert.deepEqual(
              own.json().items.map((item: Node) => item.id),
              [node.id],
            );
            assert.equal((await getNodes(otherCookies, query)).statusCode, 404);
            assert.equal((await setPlugin('nodes', { enabled: false })).statusCode, 400);
            assert.equal((await setPlugin('nodes', { accessMode: 'admin_only' })).statusCode, 200);
            assert.equal((await getNodes(ownerCookies, query)).statusCode, 403);
            assert.deepEqual((await getNodes(adminCookies)).json(), { items: [], total: 0 });
          } finally {
            await setPlugin('nodes', { accessMode: 'all' });
            await setPlugin(consumer.manifest.id, { enabled: false });
          }
        },
      );
      await t.test(
        'platform disable blocks routes and shared services while preserving data',
        async () => {
          await toggle(false);
          assert.equal(
            (await app!.inject({ url: `${root}/nodes`, cookies: ownerCookies })).statusCode,
            404,
          );
          await assert.rejects(service.getNode(node.id), { statusCode: 404 });
          await assert.rejects(
            service.createWorkspace({ name: '停用时', worldKey: 'main', dimension: 'overworld' }),
            { statusCode: 404 },
          );
          await toggle(true);
          assert.equal((await service.getNode(node.id)).id, node.id);
        },
      );
      await t.test('workspace deletion requires the exact current name', async () => {
        for (const confirmName of [undefined, '', '南区酒庄 ', '错误名称']) {
          const res = await app!.inject({
            method: 'DELETE',
            url: `${root}/workspaces/${workspace.id}`,
            cookies: ownerCookies,
            ...(confirmName !== undefined && { payload: { confirmName } }),
          });
          assert.equal(res.statusCode, confirmName ? 409 : 400, res.body);
          assert.equal((await service.getWorkspace(workspace.id)).name, '南区酒庄');
          assert.equal((await service.getNode(node.id)).workspaceId, workspace.id);
        }
      });
      await t.test(
        'deleting a node or workspace removes the intended records and cascades children',
        async () => {
          assert.equal(
            (
              await app!.inject({
                method: 'DELETE',
                url: `${root}/nodes/${node.id}`,
                cookies: ownerCookies,
              })
            ).statusCode,
            204,
          );
          await assert.rejects(service.getNode(node.id), { statusCode: 404 });
          assert.equal(
            (
              await app!.inject({
                method: 'DELETE',
                url: `${root}/workspaces/${workspace.id}`,
                cookies: ownerCookies,
                payload: { confirmName: '南区酒庄' },
              })
            ).statusCode,
            204,
          );
          assert.equal((await service.queryNodes()).total, 0);
          assert.equal(
            (await db.query('SELECT count(*)::int AS n FROM plugin_nodes_nodes')).rows[0].n,
            0,
          );
        },
      );
    } finally {
      apiPlugins.splice(apiPlugins.indexOf(consumer), 1);
      await rmdir(fixture);
      await app?.close();
      await db.end();
      await adminDb.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminDb.end();
    }
  },
);
