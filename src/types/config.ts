// 边缘服务配置数据模型契约定义

export const CURRENT_SCHEMA_VERSION = 2;

export type EndpointKind = "edge" | "custom";

export interface EndpointItem {
  name?: string;
  host?: string;
  port?: number;
  [key: string]: unknown;
}

export interface EndpointGroup {
  name: string;
  kind: EndpointKind;
  items: EndpointItem[];
}

export type PolicyMode = "manual" | "probe" | "failover" | "balance";
export type BalanceStrategy = "round-robin" | "consistent-hashing";

export interface Policy {
  name: string;
  mode: PolicyMode;
  order: string[];
  testUrl?: string;
  interval?: number;
  tolerance?: number;
  strategy?: BalanceStrategy;
}

export type FilterKind = "inline" | "remote";
export type FilterBehavior = "mixed" | "domain" | "cidr";

export interface Filter {
  name: string;
  kind: FilterKind;
  behavior: FilterBehavior;
  target: string;
  enabled: boolean;
  interval: number;
  url?: string;
  items?: string[];
}

export interface HostEntry {
  name: string;
  host: string;
  secret: string;
  enabled: boolean;
  endpoints: string[];
}

export interface Settings {
  version: number;
  defaultTarget: string;
  hosts: HostEntry[];
  endpoints: EndpointGroup[];
  policies: Policy[];
  filters: Filter[];
}

// =============================================================================
// 前端 UI 草稿扩展状态（纯前端内存使用，序列化存盘时严格剔除 _uid 等脏字段）
// =============================================================================

export interface UIEndpointGroup {
  _uid: string;
  name: string;
  kind: EndpointKind;
  rawText: string;
  items: EndpointItem[];
  isExpanded: boolean;
}

export interface UIPolicy {
  _uid: string;
  name: string;
  mode: PolicyMode;
  order: string[];
  testUrl?: string;
  interval?: number;
  tolerance?: number;
  strategy?: BalanceStrategy;
  // 卡片是否展开（默认 false 折叠）
  isExpanded: boolean;
}

export interface UIFilter {
  _uid: string;
  name: string;
  kind: FilterKind;
  behavior: FilterBehavior;
  target: string;
  enabled: boolean;
  url?: string;
  interval?: number;
  items?: string[];
  // 卡片是否展开（默认 false 折叠）
  isExpanded: boolean;
  // 编辑模式：list（可视化列表）vs code（多行文本）
  viewMode?: "list" | "code";
}

export interface UIHostEntry {
  _uid: string;
  name: string;
  host: string;
  secret: string;
  enabled: boolean;
  endpoints: string[];
}

export interface UISettings {
  defaultTarget: string;
  hosts: UIHostEntry[];
  endpoints: UIEndpointGroup[];
  policies: UIPolicy[];
  filters: UIFilter[];
}
