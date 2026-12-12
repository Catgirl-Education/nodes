import type { PluginManifest } from '../types.js';

export const manifest: PluginManifest = {
  id: 'nodes',
  name: '节点管理',
  version: '1.0.0',
  description: '工作区与方块节点管理，提供按用途和容器约定查询的共享接口',
  author: 'YAYAMB',
  scope: 'platform',
  dependencies: [],
  defaultEnabled: false,
};
