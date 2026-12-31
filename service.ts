import { randomInt, randomUUID } from 'node:crypto';
import type { Database } from '../../apps/api/src/db.js';
import {
  workspaceInputSchema,
  nodeInputSchema,
  nodeQuerySchema,
  uuidSchema,
  type WorkspaceInput,
  type NodeInput,
  type NodeQuery,
  type Workspace,
  type Node,
} from './model.js';

export function nodesError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

export async function migrateNodes(db: Database) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(727018)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS plugin_nodes_workspaces (
        id uuid PRIMARY KEY,
        owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
        world_key text NOT NULL CHECK (length(world_key) BETWEEN 1 AND 160),
        dimension text NOT NULL CHECK (dimension IN ('overworld','the_nether','the_end')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(owner_id, name)
      );
      ALTER TABLE plugin_nodes_workspaces ADD COLUMN IF NOT EXISTS warp_point_id text;
      ALTER TABLE plugin_nodes_workspaces ADD COLUMN IF NOT EXISTS workspace_kind text NOT NULL DEFAULT 'normal';
      CREATE TABLE IF NOT EXISTS plugin_nodes_nodes (
        id uuid PRIMARY KEY,
        workspace_id uuid NOT NULL REFERENCES plugin_nodes_workspaces(id) ON DELETE CASCADE,
        alias text NOT NULL CHECK (length(alias) BETWEEN 1 AND 80),
        x integer NOT NULL CHECK (x BETWEEN -30000000 AND 30000000),
        y integer NOT NULL CHECK (y BETWEEN -2048 AND 2048),
        z integer NOT NULL CHECK (z BETWEEN -30000000 AND 30000000),
        block_name text,
        roles text[] NOT NULL DEFAULT '{}',
        container_mode text CHECK (container_mode IN ('mixed','dedicated')),
        bound_item text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(workspace_id, alias),
        UNIQUE(workspace_id, x, y, z),
        CHECK (CASE WHEN container_mode = 'dedicated' THEN bound_item IS NOT NULL
          ELSE bound_item IS NULL END)
      );
      CREATE INDEX IF NOT EXISTS plugin_nodes_roles ON plugin_nodes_nodes USING gin(roles);
      ALTER TABLE plugin_nodes_nodes ADD COLUMN IF NOT EXISTS binding_key text;
      CREATE UNIQUE INDEX IF NOT EXISTS plugin_nodes_effective_alias ON plugin_nodes_nodes(workspace_id,COALESCE(binding_key,alias));
      CREATE INDEX IF NOT EXISTS plugin_nodes_bound_item ON plugin_nodes_nodes(bound_item);
    `);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const workspaceFields = `w.id, w.owner_id AS "ownerId", w.name, w.world_key AS "worldKey",
  w.dimension, w.workspace_kind AS kind, w.warp_point_id AS "warpPointId", w.created_at AS "createdAt", w.updated_at AS "updatedAt",
  (SELECT count(*)::int FROM plugin_nodes_nodes n WHERE n.workspace_id=w.id) AS "nodeCount"`;
const nodeFields = `n.id, n.workspace_id AS "workspaceId", n.alias, n.x, n.y, n.z,
  n.block_name AS "blockName", n.binding_key AS "bindingKey", n.roles, n.container_mode AS "containerMode", n.bound_item AS "boundItem",
  n.created_at AS "createdAt", n.updated_at AS "updatedAt", w.name AS "workspaceName",
  w.world_key AS "worldKey", w.dimension`;

/** User-scoped repository. Callers must pass the authenticated user's ID, never a request ownerId. */
export function createNodeService(db: Database, userId: string) {
  const owner = uuidSchema.parse(userId);
  async function ensureAccess() {
    const { rows } = await db.query<{
      enabled: boolean;
      access_mode: string;
      user_active: boolean | null;
      is_admin: boolean | null;
    }>(
      `SELECT p.enabled, p.access_mode, NOT u.disabled AS user_active, u.is_admin
       FROM plugin_settings p LEFT JOIN users u ON u.id=$1
       WHERE p.plugin_id='nodes'`,
      [owner],
    );
    const access = rows[0];
    if (!access?.enabled) throw nodesError('节点管理插件未启用', 404);
    if (!access.user_active) throw nodesError('用户不存在或已停用', 403);
    if (access.access_mode === 'admin_only' && !access.is_admin)
      throw nodesError('节点管理插件仅限管理员使用', 403);
  }
  function dates<T>(row: T): T {
    const value = row as T & { createdAt: string | Date; updatedAt: string | Date };
    return {
      ...row,
      createdAt: new Date(value.createdAt).toISOString(),
      updatedAt: new Date(value.updatedAt).toISOString(),
    };
  }
  async function mutation<T>(action: () => Promise<T>): Promise<T> {
    await ensureAccess();
    try {
      return await action();
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw nodesError('名称、节点别名或坐标已被使用', 409);
      throw error;
    }
  }
  async function getWorkspace(id: string): Promise<Workspace> {
    await ensureAccess();
    const result = await db.query(
      `SELECT ${workspaceFields} FROM plugin_nodes_workspaces w
      WHERE w.id=$1 AND w.owner_id=$2`,
      [uuidSchema.parse(id), owner],
    );
    if (!result.rowCount) throw nodesError('工作区不存在', 404);
    return dates(result.rows[0]);
  }
  async function getNode(id: string): Promise<Node> {
    await ensureAccess();
    const result = await db.query(
      `SELECT ${nodeFields} FROM plugin_nodes_nodes n
      JOIN plugin_nodes_workspaces w ON w.id=n.workspace_id WHERE n.id=$1 AND w.owner_id=$2`,
      [uuidSchema.parse(id), owner],
    );
    if (!result.rowCount) throw nodesError('节点不存在', 404);
    return dates(result.rows[0]);
  }
  return {
    getWorkspace,
    getNode,
    async listWorkspaces(): Promise<Workspace[]> {
      await ensureAccess();
      return (
        await db.query(
          `SELECT ${workspaceFields} FROM plugin_nodes_workspaces w
        WHERE w.owner_id=$1 ORDER BY w.name, w.id`,
          [owner],
        )
      ).rows.map(dates);
    },
    async setKind(id: string, kind: 'normal' | 'brew') {
      return mutation(async () => {
        const result = await db.query(
          'UPDATE plugin_nodes_workspaces SET workspace_kind=$3,updated_at=now() WHERE id=$1 AND owner_id=$2',
          [uuidSchema.parse(id), owner, kind],
        );
        if (!result.rowCount) throw nodesError('工作区不存在', 404);
        return getWorkspace(id);
      });
    },
    async createWorkspace(
      input: WorkspaceInput,
      kind: 'normal' | 'brew' = 'normal',
    ): Promise<Workspace> {
      const value = workspaceInputSchema.parse(input),
        id = randomUUID();
      return mutation(async () => {
        await db.query(
          `INSERT INTO plugin_nodes_workspaces(id, owner_id, name, world_key, dimension, warp_point_id,workspace_kind)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [id, owner, value.name, value.worldKey, value.dimension, value.warpPointId ?? null, kind],
        );
        return getWorkspace(id);
      });
    },
    async updateWorkspace(id: string, input: WorkspaceInput): Promise<Workspace> {
      uuidSchema.parse(id);
      const value = workspaceInputSchema.parse(input);
      return mutation(async () => {
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const res = await client.query(
            `SELECT world_key, dimension FROM plugin_nodes_workspaces
            WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
            [id, owner],
          );
          if (!res.rowCount) throw nodesError('工作区不存在', 404);
          const previous = res.rows[0];
          if (previous.world_key !== value.worldKey || previous.dimension !== value.dimension) {
            const count = await client.query(
              'SELECT 1 FROM plugin_nodes_nodes WHERE workspace_id=$1 LIMIT 1',
              [id],
            );
            if (count.rowCount) throw nodesError('工作区已有节点，不能直接更换世界或维度', 409);
          }
          await client.query(
            `UPDATE plugin_nodes_workspaces SET name=$3,world_key=$4,dimension=$5,
              warp_point_id=CASE WHEN $6::boolean THEN $7 ELSE warp_point_id END, updated_at=now()
            WHERE id=$1 AND owner_id=$2`,
            [
              id,
              owner,
              value.name,
              value.worldKey,
              value.dimension,
              value.warpPointId !== undefined,
              value.warpPointId ?? null,
            ],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
        return getWorkspace(id);
      });
    },
    async setArrival(id: string, point: string | null) {
      return mutation(async () => {
        const result = await db.query(
          'UPDATE plugin_nodes_workspaces SET warp_point_id=$3, updated_at=now() WHERE id=$1 AND owner_id=$2',
          [uuidSchema.parse(id), owner, point],
        );
        if (!result.rowCount) throw nodesError('工作区不存在', 404);
        return getWorkspace(id);
      });
    },
    async deleteWorkspace(id: string, confirmName: string): Promise<void> {
      await ensureAccess();
      // Match the name in the delete itself so a concurrent rename invalidates confirmation.
      const result = await db.query(
        'DELETE FROM plugin_nodes_workspaces WHERE id=$1 AND owner_id=$2 AND name=$3',
        [uuidSchema.parse(id), owner, confirmName],
      );
      if (!result.rowCount) {
        await getWorkspace(id);
        throw nodesError('工作区名称不匹配，请重新核对', 409);
      }
    },
    async queryNodes(query: NodeQuery = {}): Promise<{ items: Node[]; total: number }> {
      await ensureAccess();
      const filter = nodeQuerySchema.parse(query);
      if (filter.workspaceId) await getWorkspace(filter.workspaceId);
      const args: unknown[] = [owner];
      const conditions = ['w.owner_id=$1'];
      const eq = (column: string, value: unknown) => {
        if (value !== undefined) {
          args.push(value);
          conditions.push(`${column}=$${args.length}`);
        }
      };
      eq('n.workspace_id', filter.workspaceId);
      eq('w.world_key', filter.worldKey);
      eq('w.dimension', filter.dimension);
      eq('n.alias', filter.alias);
      eq('n.block_name', filter.blockName);
      eq('n.container_mode', filter.containerMode);
      eq('n.bound_item', filter.boundItem);
      if (filter.role) {
        args.push(filter.role);
        conditions.push(`n.roles @> ARRAY[$${args.length}]::text[]`);
      }
      if (filter.search) {
        args.push(filter.search);
        conditions.push(
          `(strpos(lower(n.alias),lower($${args.length}))>0 OR strpos(lower(w.name),lower($${args.length}))>0)`,
        );
      }
      const from = `FROM plugin_nodes_nodes n JOIN plugin_nodes_workspaces w ON w.id=n.workspace_id
        WHERE ${conditions.join(' AND ')}`;
      // A single statement keeps the count and page consistent, including an empty page.
      const result = await db.query(
        `WITH matched AS (SELECT ${nodeFields} ${from}),
        page AS (SELECT * FROM matched ORDER BY "workspaceName",alias,id LIMIT $${args.length + 1} OFFSET $${args.length + 2})
        SELECT (SELECT count(*)::int FROM matched) AS total,
          COALESCE((SELECT jsonb_agg(p ORDER BY p."workspaceName",p.alias,p.id) FROM page p),'[]'::jsonb) AS items`,
        [...args, filter.limit, filter.offset],
      );
      return result.rows[0];
    },
    async createNode(
      workspaceId: string,
      input: NodeInput,
      registration?: { workspace: Workspace; bindingKey?: string; numbered: boolean },
    ): Promise<Node> {
      uuidSchema.parse(workspaceId);
      const value = nodeInputSchema.parse(input),
        id = randomUUID();
      return mutation(async () => {
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const workspace = await client.query(
            'SELECT id,dimension,world_key,workspace_kind FROM plugin_nodes_workspaces WHERE id=$1 AND owner_id=$2 FOR UPDATE',
            [workspaceId, owner],
          );
          if (!workspace.rowCount) throw nodesError('工作区不存在', 404);
          const w = workspace.rows[0];
          const key = registration?.bindingKey;
          if (registration) {
            const expected = registration.workspace;
            if (
              w.dimension !== expected.dimension ||
              w.world_key !== expected.worldKey ||
              w.workspace_kind !== expected.kind
            )
              throw nodesError('工作区已变化，请重新登记', 409);
            const used = new Set(
              (
                await client.query('SELECT alias FROM plugin_nodes_nodes WHERE workspace_id=$1', [
                  workspaceId,
                ])
              ).rows.map((r) => r.alias),
            );
            if (key) {
              if (used.has(key)) throw nodesError('该原料已绑定，请在酒庄设置中检查', 409);
            } else {
              const prefix = value.alias.slice(0, 64);
              let i = 1;
              do {
                value.alias =
                  prefix +
                  '#' +
                  (registration.numbered
                    ? i++
                    : randomInt(36 ** 4)
                        .toString(36)
                        .padStart(4, '0'));
              } while (used.has(value.alias));
            }
          }
          await client.query(
            `INSERT INTO plugin_nodes_nodes(id,workspace_id,alias,x,y,z,block_name,roles,container_mode,bound_item,binding_key)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              id,
              workspaceId,
              value.alias,
              value.x,
              value.y,
              value.z,
              value.blockName,
              value.roles,
              value.containerMode,
              value.boundItem,
              key ?? null,
            ],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
        return getNode(id);
      });
    },
    async updateNode(id: string, input: NodeInput): Promise<Node> {
      uuidSchema.parse(id);
      const value = nodeInputSchema.parse(input);
      return mutation(async () => {
        const result = await db.query(
          `UPDATE plugin_nodes_nodes n SET alias=$3,x=$4,y=$5,z=$6,
          block_name=$7,roles=$8,container_mode=$9,bound_item=$10,
          binding_key=CASE WHEN $9='dedicated' AND n.bound_item=$10 AND 'brew:ingredient'=ANY($8::text[]) THEN n.binding_key END,updated_at=now()
          FROM plugin_nodes_workspaces w WHERE n.id=$1 AND n.workspace_id=w.id AND w.owner_id=$2`,
          [
            id,
            owner,
            value.alias,
            value.x,
            value.y,
            value.z,
            value.blockName,
            value.roles,
            value.containerMode,
            value.boundItem,
          ],
        );
        if (!result.rowCount) throw nodesError('节点不存在', 404);
        return getNode(id);
      });
    },
    async deleteNode(id: string): Promise<void> {
      await ensureAccess();
      const result = await db.query(
        `DELETE FROM plugin_nodes_nodes n USING plugin_nodes_workspaces w
        WHERE n.id=$1 AND n.workspace_id=w.id AND w.owner_id=$2`,
        [uuidSchema.parse(id), owner],
      );
      if (!result.rowCount) throw nodesError('节点不存在', 404);
    },
  };
}

export type NodeService = ReturnType<typeof createNodeService>;

export type NodeQueryService = {
  /** Use the authenticated actor's ID, or the saved actor ID of an authorized job. */
  forUser(
    userId: string,
  ): Pick<NodeService, 'listWorkspaces' | 'getWorkspace' | 'getNode' | 'queryNodes'>;
};

export function createNodeQueryService(db: Database): NodeQueryService {
  return {
    forUser(userId) {
      const { listWorkspaces, getWorkspace, getNode, queryNodes } = createNodeService(db, userId);
      return { listWorkspaces, getWorkspace, getNode, queryNodes };
    },
  };
}
