# 节点管理（nodes）

同时启用 Actions 和 Warp 后，可在「节点管理 → 编辑工作区」或新建工作区时设置「到达途径」。选择当前账号可见的传送点，和工作区一并保存。只读查询会返回可选的 `warpPointId`。更新时省略它会保留原值，传入 `null` 则清除。每只 Bot 仍可单独配置到达方式。

`nodes` 为 YAYAMB 插件提供共享的工作区和方块节点登记。仓储、酿造及其他自动化功能可以按位置、用途或绑定物品查询容器和设施。

平台作用域插件，无须给 Bot 单独启用。管理员在「插件管理」启用后，用户从侧栏「节点管理」维护自己的工作区与节点。游戏内快捷登记由指定的自有 Bot 核验，普通方块可通过 Actions 或 Brew 核验，酒庄设施与原料由 Brew 核验，远距离召集使用 Warp。

在 YAYAMB 主仓库根目录将本仓库克隆到 `plugins/nodes/`，运行 `pnpm plugins:generate`，再启动或重新构建 API 和网页。生成器读取 `plugin.json`，并注册 API 和 Web 的默认导出。主仓库的 `plugins/registry.json` 收录本仓库后，可以通过 `pnpm plugins:sync` 同步。

## 数据和约束

- `plugin_nodes_workspaces` 保存 ID、用户、名称、服务器／世界标识、维度、到达途径、工作区类型、创建和更新时间。同一用户的工作区名称唯一。既有工作区默认普通，标为酒庄只影响后续快捷登记。
- `plugin_nodes_nodes` 保存稳定 ID、工作区外键、别名、X/Y/Z、方块 ID、用途列表、容器模式、绑定物品、可选的原料索引键及创建和更新时间。
- 同工作区内别名、坐标分别唯一。不同工作区允许登记同一物理位置。
- 在工作区卡片中点「管理」可以查找、登记和修改节点，点「编辑」可以修改工作区。已有节点时仅可修改名称。编辑窗口底部的「删除工作区」需要输入当前工作区全名，确认后会同时删除其中的节点登记。
- 用途是可扩展的小写标识，如 `brew:ingredient`、`brew:fermenter`。物品和方块 ID 未写命名空间时补 `minecraft:`。
- 专用容器必须绑定物品；混合容器和非容器不可绑定物品。绑定表示用途约定，不是实时库存或对玩家操作的限制。
- 所有数据按工作区所有者隔离。管理员不通过普通接口读取或修改别人的节点。

## HTTP 接口

接口均需平台登录，插件停用时返回 404。

- `GET /api/plugins/nodes/workspaces`：当前用户工作区列表（含节点数）。
- `POST /api/plugins/nodes/workspaces`：创建，正文 `{ name, worldKey, dimension }`。
- `GET /api/plugins/nodes/workspaces/:id`：工作区详情。
- `PUT /api/plugins/nodes/workspaces/:id`：完整更新名称、世界和维度。
- `DELETE /api/plugins/nodes/workspaces/:id` 的 JSON 正文须包含 `{ "confirmName": "当前工作区名称" }`。服务端逐字匹配，名称不符返回 409。删除成功时级联清除节点并返回 204。
- `POST /api/plugins/nodes/workspaces/:id/nodes`：创建节点。
- `GET /api/plugins/nodes/nodes/:id`：节点详情。
- `PUT /api/plugins/nodes/nodes/:id`：完整更新节点；不改变工作区或 ID。
- `DELETE /api/plugins/nodes/nodes/:id`：删除，返回 204。
- `GET /api/plugins/nodes/nodes`：查询，返回 `{ items, total }`。支持 `workspaceId`、`worldKey`、`dimension`、`alias`（精确）、`role`（精确）、`blockName`、`containerMode`、`boundItem`、`search`（别名或工作区名称的字面子串）、`limit`（1–200，默认 100）、`offset`。

节点正文：`{ alias, x, y, z, blockName?, roles?, containerMode?, boundItem? }`。未指定的类型、容器约定和绑定物品为空，roles 默认为空数组。PUT 是完整替换，调用者应明确保留需要的字段。

## 供其他插件调用

```ts
import type { NodeQueryService } from '../nodes/service.js';

const service = api.getPluginService<NodeQueryService>('nodes');
if (!service) throw new Error('节点管理服务未安装');

// 在 API 路由中使用已认证的用户 ID。
const nodes = service.forUser(req.user!.id);
const workspace = await nodes.getWorkspace(workspaceId);
const page = await nodes.queryNodes({
  workspaceId: workspace.id,
  role: 'brew:ingredient',
  containerMode: 'dedicated',
  boundItem: 'glass_bottle',
});
const node = await nodes.getNode(nodeId);
```

`forUser` 提供 `listWorkspaces`、`getWorkspace`、`getNode` 和 `queryNodes` 四个只读方法。查询时检查 nodes 平台开关、用户状态和管理员限定，并且只返回该用户自己的数据。越权资源返回 404。后台任务应使用创建任务时保存的操作人 ID。批量查询需处理分页。稳定 ID 可用于任务、配方和后续库存快照的关联，别名允许修改。

调用方在 `manifest.ts` 中声明 `dependencies: ['nodes']`，以获得 API 注册顺序和启停校验。`nodes` 只提供 API 服务。当前生成器会把 `plugin.json` 的依赖直接传给 Runner，因此带 Runner 的调用方在该文件中只列出实际需要的 Bot 运行端依赖，无此类依赖时显式使用 `[]`。后端查询后，将游戏动作所需的位置与参数随任务传给 Runner。

## 验证

在 yayamb 根目录安装锁定依赖后运行：

```sh
pnpm plugins:generate
pnpm typecheck
pnpm exec tsx --test plugins/nodes/tests/*.test.ts
pnpm build
```

完整集成测试需要 `NODES_TEST_DATABASE_URL` 指向测试 PostgreSQL。测试使用随机临时 schema 并在结束后删除；未配置时只运行输入校验测试。覆盖真实 API 登录、平台开关、无 Bot 使用、跨用户隔离、约束、分页、改名和级联删除。
