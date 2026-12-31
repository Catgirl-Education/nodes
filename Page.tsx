import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { MapPin, Plus, Search, X, Pencil, Settings2, Trash2 } from 'lucide-react';
import type { WebContext } from '../web';
import type { Node, NodeInput, Workspace, WorkspaceInput, WarpOption } from './model';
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
  points,
  server,
  busy,
  save,
  cancel,
}: {
  workspace?: Workspace;
  points?: WarpOption[];
  server: string;
  busy: boolean;
  save: (value: WorkspaceInput) => void;
  cancel: () => void;
}) {
  const [name, setName] = useState(workspace?.name ?? '');
  const previousPoint = workspace?.warpPointId ?? '';
  const [arrival, setArrival] = useState(previousPoint);
  const [worldKey, setWorldKey] = useState(workspace?.worldKey ?? server);
  const [dimension, setDimension] = useState<WorkspaceInput['dimension']>(
    workspace?.dimension ?? 'overworld',
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    save({
      name,
      worldKey,
      dimension,
      ...(arrival !== previousPoint && { warpPointId: arrival || null }),
    });
  }
  return (
    <form className="nodes-form" onSubmit={submit}>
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
          {(points || previousPoint) && (
            <label>
              到达途径
              <select value={arrival} onChange={(e) => setArrival(e.target.value)}>
                <option value="">未设置</option>
                {arrival && !points?.some((p) => p.id === arrival) && (
                  <option value={arrival} disabled>
                    原传送点暂不可用
                  </option>
                )}
                {points?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.group && ' · ' + p.group}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="nodes-hint">
          同一工作区内的节点共用世界和维度。已有节点时，世界和维度不可修改。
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
    <form className="nodes-form" onSubmit={submit}>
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

function Modal({
  title,
  busy,
  close,
  children,
}: {
  title: string;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="nodes-modal"
      aria-labelledby="nodes-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="nodes-modal-head">
        <h2 id="nodes-title">{title}</h2>
        <button
          type="button"
          className="button secondary"
          aria-label="关闭窗口"
          onClick={close}
          disabled={busy}
        >
          <X size={18} />
        </button>
      </div>
      <div className="nodes-modal-body">{children}</div>
    </dialog>
  );
}

function DeleteWorkspace({
  workspace,
  busy,
  remove,
}: {
  workspace: Workspace;
  busy: boolean;
  remove: (name: string) => void;
}) {
  const [confirmation, setConfirmation] = useState<string>();
  return (
    <div className="nodes-danger">
      {confirmation === undefined ? (
        <button className="button secondary" disabled={busy} onClick={() => setConfirmation('')}>
          <Trash2 size={16} /> 删除工作区
        </button>
      ) : (
        <>
          <p>删除后将一并移除 {workspace.nodeCount} 个节点的登记记录，游戏中的方块不受影响。</p>
          <label>
            请输入工作区名称「<strong>{workspace.name}</strong>」确认删除
            <input
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={confirmation}
              disabled={busy}
              onChange={(e) => setConfirmation(e.target.value)}
            />
          </label>
          <div className="nodes-actions">
            <button
              className="button danger"
              disabled={busy || confirmation !== workspace.name}
              onClick={() => {
                if (confirmation === workspace.name) remove(confirmation);
              }}
            >
              确认删除
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              取消删除
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type View = { kind: 'edit'; workspace?: Workspace } | { kind: 'manage'; workspace: Workspace };

export function NodesPage({ system }: WebContext) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [points, setPoints] = useState<WarpOption[]>();
  const [view, setView] = useState<View>();
  const [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    request<{ items?: WarpOption[] }>('/arrivals', 'GET', undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setPoints(data.items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPoints(undefined);
      });
    request<{ items: Workspace[] }>('/workspaces', 'GET', undefined, controller.signal)
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setWorkspaces(items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [generation]);

  function open(next?: View) {
    setView(next);
    setError('');
    setNotice('');
  }
  async function mutate(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError('');
    try {
      await action();
      setView(undefined);
      setNotice(message);
      setGeneration((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const workspace = view?.workspace;
  const alert = error && (
    <p className="nodes-error" role="alert">
      {error}
    </p>
  );
  return (
    <div className="nodes-page" translate="no">
      <div className="page-heading">
        <h1>节点管理</h1>
        <button className="button" onClick={() => open({ kind: 'edit' })}>
          <Plus size={16} /> 新建工作区
        </button>
      </div>
      {!view && alert}
      {notice && (
        <p role="status" className="nodes-notice">
          {notice}
        </p>
      )}
      <section className="nodes-workspaces" aria-label="工作区列表">
        {!workspaces.length && (
          <p>{loading ? '正在读取工作区…' : '尚无工作区，请先新建一个工作区。'}</p>
        )}
        {workspaces.map((w) => (
          <article className="panel nodes-workspace" key={w.id}>
            <div className="nodes-record-title">
              <h2>
                <MapPin size={18} />
                {w.name}
              </h2>
              <small>{w.nodeCount} 个节点</small>
            </div>
            <span>
              {w.worldKey} · {dimensions[w.dimension]}
            </span>
            <div className="nodes-actions">
              <button className="button" onClick={() => open({ kind: 'manage', workspace: w })}>
                <Settings2 size={16} /> 管理
              </button>
              <button
                className="button secondary"
                onClick={() => open({ kind: 'edit', workspace: w })}
              >
                <Pencil size={16} /> 编辑
              </button>
            </div>
          </article>
        ))}
      </section>
      {view?.kind === 'edit' && (
        <Modal title={workspace ? '编辑工作区' : '新建工作区'} busy={busy} close={() => open()}>
          {alert}
          <WorkspaceForm
            workspace={workspace}
            points={points}
            server={system?.server ?? ''}
            busy={busy}
            cancel={() => open()}
            save={(value) =>
              void mutate(
                () =>
                  request(
                    workspace ? '/workspaces/' + workspace.id : '/workspaces',
                    workspace ? 'PUT' : 'POST',
                    value,
                  ),
                '工作区已保存',
              )
            }
          />
          {workspace && (
            <DeleteWorkspace
              workspace={workspace}
              busy={busy}
              remove={(confirmName) =>
                void mutate(
                  () => request('/workspaces/' + workspace.id, 'DELETE', { confirmName }),
                  '工作区已删除',
                )
              }
            />
          )}
        </Modal>
      )}
      {view?.kind === 'manage' && (
        <ManageNodes
          workspace={view.workspace}
          close={() => open()}
          changed={() => setGeneration((n) => n + 1)}
        />
      )}
    </div>
  );
}

function ManageNodes({
  workspace,
  close,
  changed,
}: {
  workspace: Workspace;
  close: () => void;
  changed: () => void;
}) {
  const workspaceId = workspace.id;
  const [editor, setEditor] = useState<{ value?: Node }>();
  const [deletion, setDeletion] = useState<Node>();
  const [items, setItems] = useState<Node[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [criteria, setCriteria] = useState({ search: '', role: '' });
  const [offset, setOffset] = useState(0);
  const [generation, setGeneration] = useState(0);
  const [nodesLoading, setNodesLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const limit = 50;

  useEffect(() => {
    if (search.trim() === criteria.search && role.trim() === criteria.role) return;
    const timer = setTimeout(() => {
      setCriteria({ search: search.trim(), role: role.trim() });
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, role, criteria]);

  useEffect(() => {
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
      changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function back() {
    setEditor(undefined);
    setDeletion(undefined);
    setNotice('');
    setError('');
  }
  return (
    <Modal title={'管理 · ' + workspace.name} busy={busy} close={close}>
      {error && (
        <p className="nodes-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="nodes-notice" role="status">
          {notice}
        </p>
      )}
      {deletion ? (
        <section aria-label="删除节点确认">
          <h3>删除节点「{deletion.alias}」？</h3>
          <p>将删除此节点的登记记录，游戏中的方块不受影响。</p>
          <div className="nodes-actions">
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void mutate(() => request('/nodes/' + deletion.id, 'DELETE'), '节点已删除')
              }
            >
              确认删除
            </button>
            <button className="button secondary" disabled={busy} onClick={back}>
              取消
            </button>
          </div>
        </section>
      ) : editor ? (
        <NodeForm
          key={editor.value?.id ?? `${workspaceId}-new-node`}
          node={editor.value}
          busy={busy}
          cancel={back}
          save={(value) =>
            void mutate(
              () =>
                request(
                  editor.value ? `/nodes/${editor.value.id}` : `/workspaces/${workspaceId}/nodes`,
                  editor.value ? 'PUT' : 'POST',
                  value,
                ),
              '节点已保存',
            )
          }
        />
      ) : (
        <>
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
                back();
                setEditor({});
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
                {criteria.search || criteria.role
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
                          back();
                          setEditor({ value: node });
                        }}
                      >
                        编辑
                      </button>
                      <button
                        className="button secondary"
                        disabled={busy}
                        onClick={() => {
                          back();
                          setDeletion(node);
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
        </>
      )}
    </Modal>
  );
}
