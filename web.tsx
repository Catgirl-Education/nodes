import { MapPin } from 'lucide-react';
import type { WebPlugin } from '../web';
import { manifest } from './manifest';
import { NodesPage } from './Page';

export const nodesWeb: WebPlugin = {
  manifest,
  id: manifest.id,
  label: manifest.name,
  icon: MapPin,
  home: '/nodes',
  pages: [{ path: '/nodes', title: manifest.name, Page: NodesPage }],
  sidebar: [{ path: '/nodes', label: manifest.name, icon: MapPin }],
};

export default nodesWeb;
