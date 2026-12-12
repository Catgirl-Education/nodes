import { useEffect, useState, type FormEvent } from 'react';
import { MapPin, Plus, Search } from 'lucide-react';
import type { WebContext } from '../web';
import type { Node, NodeInput, Workspace, WorkspaceInput } from './model';
import './nodes.css';

const root = '/api/plugins/nodes';
const dimensions = { overworld: '主世界', the_nether: '下界', the_end: '末地' };

async function request<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(root + path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const value = await response.json();
  if (!response.ok) throw new Error(value.message || '请求失败');
  return value;
}

function WorkspaceForm({
  workspace,
  server,
  busy,
  save,
  cancel,
}: {
  workspace?: Workspace;
  server: string;
  busy: boolean;
  save: (value: WorkspaceInput) => void;
  cancel: () => void;
}) {
  const [name, setName] = useState(workspace?.name ?? '');
  const [worldKey, setWorldKey] = useState(workspace?.worldKey ?? server);
  const [dimension, setDimension] = useState<WorkspaceInput['dimension']>(
    workspace?.dimension ?? 'overworld',
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    save({ name, worldKey, dimension });
  }
  return (
    <form className="panel nodes-form" onSubmit={submit}>
      <h2>{workspace ? '编辑工作区' : '新建工作区'}</h2>
      <fieldset disabled={busy}>
        <div className="nodes-fields">
          <label>
            工作区名称
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            服务器／世界标识
            <input
              required
              maxLength={160}
              value={worldKey}
              disabled={!!workspace?.nodeCount}
              onChange={(e) => setWorldKey(e.target.value)}
              placeholder="例如 zenoxs:main"
            />
          </label>
          <label>
            维度
            <select
              value={dimension}
              disabled={!!workspace?.nodeCount}
              onChange={(e) => setDimension(e.target.value as WorkspaceInput['dimension'])}
            >
              {Object.entries(dimensions).map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="nodes-hint">
          同一工作区内的节点共用世界和维度。已有节点时，仅可修改工作区名称。
        </p>
        <div className="nodes-actions">
          <button className="button" type="submit">
            保存工作区
          </button>
          <button className="button secondary" type="button" onClick={cancel}>
            取消
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function NodeForm({
  node,
  busy,
  save,
  cancel,
}: {
  node?: Node;
  busy: boolean;
  save: (value: NodeInput) => void;
  cancel: () => void;
}) {
  const [alias, setAlias] = useState(node?.alias ?? '');
  const [position, setPosition] = useState({
    x: String(node?.x ?? ''),
    y: String(node?.y ?? ''),
    z: String(node?.z ?? ''),
  });
  const [blockName, setBlockName] = useState(node?.blockName ?? '');
  const [roles, setRoles] = useState(node?.roles.join(', ') ?? '');
  const [mode, setMode] = useState(node?.containerMode ?? '');
  const [boundItem, setBoundItem] = useState(node?.boundItem ?? '');
  function submit(event: FormEvent) {
    event.preventDefault();
    save({
      alias,
      x: Number(position.x),
      y: Number(position.y),
      z: Number(position.z),
      blockName: blockName.trim() || null,
      roles: roles.split(/[\s,，]+/).filter(Boolean),
      containerMode: mode === 'mixed' || mode === 'dedicated' ? mode : null,
      boundItem: mode === 'dedicated' ? boundItem.trim() || null : null,
    });
  }
  return (
    <form className="panel nodes-form" onSubmit={submit}>
      <h2>{node ? '编辑节点' : '登记节点'}</h2>
      <fieldset disabled={busy}>
        <div className="nodes-fields">
          <label>
            节点别名
            <input
              required
              maxLength={80}
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="玻璃瓶箱"
            />
          </label>
          <label>
            方块类型
            <input
              maxLength={160}
              value={blockName}
              onChange={(e) => setBlockName(e.target.value)}
              placeholder="minecraft:chest（可留空）"
            />
          </label>
          <div className="nodes-coordinates">
            {(['x', 'y', 'z'] as const).map((axis) => (
              <label key={axis}>
                {axis.toUpperCase()}
                <input
                  type="number"
                  required
                  step={1}
                  min={axis === 'y' ? -2048 : -30000000}
                  max={axis === 'y' ? 2048 : 30000000}
                  value={position[axis]}
                  onChange={(e) => setPosition({ ...position, [axis]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            用途
            <input
              value={roles}
              maxLength={2000}
              onChange={(e) => setRoles(e.target.value)}
              placeholder="brew:ingredient, storage:source"
            />
          </label>
          <label>
            容器约定
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="">未指定／非容器</option>
              <option value="mixed">混合容器</option>
              <option value="dedicated">专用容器</option>
            </select>
          </label>
          <label>
            绑定物品
            <input
              maxLength={160}
              required={mode === 'dedicated'}
              disabled={mode !== 'dedicated'}
              value={mode === 'dedicated' ? boundItem : ''}
              onChange={(e) => setBoundItem(e.target.value)}
              placeholder="minecraft:glass_bottle"
            />
          </label>
        </div>
        <p className="nodes-hint">用途用逗号分隔。登记保留配置，不会自动检查游戏方块或读取库存。</p>
        <div className="nodes-actions">
          <button className="button" type="submit">
            保存节点
          </button>
          <button className="button secondary" type="button" onClick={cancel}>
            取消
          </button>
        </div>
      </fieldset>
    </form>
  );
}

type Editor = { kind: 'workspace'; value?: Workspace } | { kind: 'node'; value?: Node };
type Deletion = { kind: 'workspace' | 'node'; id: string; name: string; count?: number };

export function NodesPage({ system }: WebContext) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [items, setItems] = useState<Node[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [criteria, setCriteria] = useState({ search: '', role: '' });
  const [offset, setOffset] = useState(0);
  const [generation, setGeneration] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [deletion, setDeletion] = useState<Deletion>();
  const [loading, setLoading] = useState(true);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const selected = workspaces.find((w) => w.id === workspaceId);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setCriteria({ search: search.trim(), role: role.trim() });
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, role]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    request<{ items: Workspace[] }>('/workspaces', 'GET', undefined, controller.signal)
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setWorkspaces(items);
        setWorkspaceId((id) => (items.some((w) => w.id === id) ? id : (items[0]?.id ?? '')));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [generation]);

  useEffect(() => {
    if (!workspaceId) {
      setItems([]);
      setTotal(0);
      return;
    }
    const controller = new AbortController();
    setNodesLoading(true);
    const query = new URLSearchParams({
      workspaceId,
      limit: String(limit),
      offset: String(offset),
      ...(criteria.search ? { search: criteria.search } : {}),
      ...(criteria.role ? { role: criteria.role } : {}),
    });
    request<{ items: Node[]; total: number }>(
      `/nodes?${query}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((value) => {
        if (controller.signal.aborted) return;
        if (offset > 0 && offset >= value.total) {
          setOffset(Math.max(0, Math.ceil(value.total / limit) - 1) * limit);
          return;
        }
        setItems(value.items);
        setTotal(value.total);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setItems([]);
          setTotal(0);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setNodesLoading(false);
      });
    return () => controller.abort();
  }, [workspaceId, criteria, offset, generation]);

  async function mutate(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setEditor(undefined);
      setDeletion(undefined);
      setNotice(message);
      setGeneration((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function choose(id: string) {
    setWorkspaceId(id);
    setOffset(0);
    setEditor(undefined);
    setDeletion(undefined);
    setError('');
    setNotice('');
  }

  return (
    <div className="nodes-page">
      <div className="page-heading">
        <div>
          <h1>节点管理</h1>
          <p>登记工作区中的容器与设施，按名称和用途查找。</p>
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={() => {
            setEditor({ kind: 'workspace' });
            setDeletion(undefined);
          }}
        >
          <Plus size={16} />
          新建工作区
        </button>
      </div>
      {error && (
        <p className="nodes-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="nodes-notice">
          {notice}
        </p>
      )}
      {deletion && (
        <section className="panel nodes-confirm" aria-label="删除确认">
          <h2>
            删除{deletion.kind === 'workspace' ? '工作区' : '节点'}「{deletion.name}」？
          </h2>
          <p>
            {deletion.kind === 'workspace'
              ? `将同时删除其中 ${deletion.count ?? 0} 个节点的登记记录。`
              : '将删除此节点的登记记录。'}
            游戏中的方块不会被操作。
          </p>
          <div className="nodes-actions">
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void mutate(
                  () =>
                    request(
                      `/${deletion.kind === 'workspace' ? 'workspaces' : 'nodes'}/${deletion.id}`,
                      'DELETE',
                    ),
                  '登记记录已删除',
                )
              }
            >
              确认删除
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setDeletion(undefined)}
            >
              取消
            </button>
          </div>
        </section>
      )}
      {editor?.kind === 'workspace' && (
        <WorkspaceForm
          key={editor.value?.id ?? 'new-workspace'}
          workspace={editor.value}
          server={system?.server ?? ''}
          busy={busy}
          cancel={() => setEditor(undefined)}
          save={(value) =>
            void mutate(async () => {
              const saved = await request<Workspace>(
                editor.value ? `/workspaces/${editor.value.id}` : '/workspaces',
                editor.value ? 'PUT' : 'POST',
                value,
              );
              setWorkspaceId(saved.id);
              setOffset(0);
            }, '工作区已保存')
          }
        />
      )}
      <div className="nodes-layout">
        <aside className="panel nodes-workspaces" aria-label="工作区列表">
          <h2>
            工作区 <small>{workspaces.length}</small>
          </h2>
          {loading && !workspaces.length ? (
            <p>正在读取工作区…</p>
          ) : !workspaces.length ? (
            <p>尚无工作区，先登记服务器、维度和名称。</p>
          ) : (
            workspaces.map((w) => (
              <button
                key={w.id}
                className={`nodes-workspace ${w.id === workspaceId ? 'selected' : ''}`}
                disabled={busy}
                aria-pressed={w.id === workspaceId}
                onClick={() => choose(w.id)}
              >
                <strong>{w.name}</strong>
                <span>
                  {w.worldKey} · {dimensions[w.dimension]}
                </span>
                <small>{w.nodeCount} 个节点</small>
              </button>
            ))
          )}
        </aside>
        <div className="nodes-content">
          {selected && (
            <>
              <section className="panel nodes-workspace-heading">
                <div>
                  <h2>{selected.name}</h2>
                  <p>
                    {selected.worldKey} · {dimensions[selected.dimension]}
                  </p>
                </div>
                <div className="nodes-actions">
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      setEditor({ kind: 'workspace', value: selected });
                      setDeletion(undefined);
                    }}
                  >
                    编辑工作区
                  </button>
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      setDeletion({
                        kind: 'workspace',
                        id: selected.id,
                        name: selected.name,
                        count: selected.nodeCount,
                      });
                      setEditor(undefined);
                    }}
                  >
                    删除工作区
                  </button>
                </div>
              </section>
              {editor?.kind === 'node' && (
                <NodeForm
                  key={editor.value?.id ?? `${workspaceId}-new-node`}
                  node={editor.value}
                  busy={busy}
                  cancel={() => setEditor(undefined)}
                  save={(value) =>
                    void mutate(
                      () =>
                        request(
                          editor.value
                            ? `/nodes/${editor.value.id}`
                            : `/workspaces/${workspaceId}/nodes`,
                          editor.value ? 'PUT' : 'POST',
                          value,
                        ),
                      '节点已保存',
                    )
                  }
                />
              )}
              <section className="panel">
                <div className="nodes-toolbar">
                  <label>
                    <span>
                      <Search size={14} /> 搜索别名
                    </span>
                    <input
                      type="search"
                      value={search}
                      maxLength={160}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="玻璃瓶箱"
                    />
                  </label>
                  <label>
                    筛选用途
                    <input
                      value={role}
                      maxLength={64}
                      onChange={(e) => setRole(e.target.value)}
                      placeholder="例如 brew:ingredient"
                    />
                  </label>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      setEditor({ kind: 'node' });
                      setDeletion(undefined);
                    }}
                  >
                    <Plus size={16} />
                    登记节点
                  </button>
                </div>
                <div className="nodes-results" aria-busy={nodesLoading}>
                  {nodesLoading ? (
                    <p>正在查询节点…</p>
                  ) : !items.length ? (
                    <p>
                      {selected.nodeCount
                        ? '没有匹配的节点。'
                        : '尚未登记节点，可以从一个容器或设施开始。'}
                    </p>
                  ) : (
                    items.map((node) => (
                      <article className="nodes-record" key={node.id}>
                        <div className="nodes-record-title">
                          <h3>
                            <MapPin size={16} />
                            {node.alias}
                          </h3>
                          <div className="nodes-actions">
                            <button
                              className="button secondary"
                              disabled={busy}
                              onClick={() => {
                                setEditor({ kind: 'node', value: node });
                                setDeletion(undefined);
                              }}
                            >
                              编辑
                            </button>
                            <button
                              className="button secondary"
                              disabled={busy}
                              onClick={() => {
                                setDeletion({ kind: 'node', id: node.id, name: node.alias });
                                setEditor(undefined);
                              }}
                            >
                              删除
                            </button>
                          </div>
                        </div>
                        <p className="nodes-position">
                          {node.x} / {node.y} / {node.z}
                          <span>{node.blockName ?? '未指定方块类型'}</span>
                        </p>
                        {!!node.roles.length && (
                          <div className="nodes-roles">
                            {node.roles.map((value) => (
                              <span key={value}>{value}</span>
                            ))}
                          </div>
                        )}
                        <small>
                          {node.containerMode === 'dedicated'
                            ? `专用容器 · ${node.boundItem}`
                            : node.containerMode === 'mixed'
                              ? '混合容器'
                              : '未指定容器约定'}
                        </small>
                      </article>
                    ))
                  )}
                </div>
                <div className="nodes-pagination">
                  <span>
                    共 {total} 个节点
                    {total > 0 && ` · ${offset + 1}–${Math.min(total, offset + limit)}`}
                  </span>
                  <div className="nodes-actions">
                    <button
                      className="button secondary"
                      disabled={offset === 0 || nodesLoading || busy}
                      onClick={() => setOffset(offset - limit)}
                    >
                      上一页
                    </button>
                    <button
                      className="button secondary"
                      disabled={offset + limit >= total || nodesLoading || busy}
                      onClick={() => setOffset(offset + limit)}
                    >
                      下一页
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
