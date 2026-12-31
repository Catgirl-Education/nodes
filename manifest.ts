import type { PluginManifest } from '../types.js';

export const manifest: PluginManifest = {
  id: 'nodes',
  name: '节点管理',
  version: '1.2.0',
  description: '工作区与方块节点管理，支持节点登记、容器绑定及跨插件查询。',
  author: 'nanoite',
  scope: 'platform',
  dependencies: [],
  defaultEnabled: false,
};
