import type {
  Settings,
  EndpointGroup,
  Policy,
  Filter,
  UISettings,
  UIEndpointGroup,
  UIPolicy,
  UIFilter,
  UIHostEntry,
  HostEntry,
  EndpointItem,
} from "@/types/config";
import { normalizeHostDomain } from "./derived";
import { formatNodesText, parseNodesText } from "./extractor";

let uidCounter = 0;
export function generateUid(prefix = "ui"): string {
  return `${prefix}_${Date.now()}_${++uidCounter}`;
}

/**
 * 将服务端配置转换为前端编辑状态
 */
export function fromBackendSettings(raw: Settings): UISettings {
  const endpoints: UIEndpointGroup[] = (raw.endpoints || []).map((group) => {
    const legacyParent =
      group.kind === "custom"
        ? String((group as { parent?: string }).parent || "").trim()
        : "";
    const items: EndpointItem[] = Array.isArray(group.items)
      ? group.items.map((item) => {
          const copy: EndpointItem = { ...item };
          if (legacyParent && !copy["dialer-proxy"]) {
            copy["dialer-proxy"] = legacyParent;
          }
          return copy;
        })
      : [];

    return {
      _uid: generateUid("endpoint"),
      name: group.name || "",
      kind: group.kind || "edge",
      rawText: formatNodesText(items, group.kind),
      items,
      isExpanded: false,
    };
  });

  const policies: UIPolicy[] = (raw.policies || []).map((policy) => ({
    _uid: generateUid("policy"),
    name: policy.name || "",
    mode: policy.mode || "manual",
    order: Array.isArray(policy.order) ? [...policy.order] : [],
    testUrl: policy.testUrl,
    interval: policy.interval,
    tolerance: policy.tolerance,
    strategy: policy.strategy,
    isExpanded: false, // 全部默认折叠
  }));

  const filters: UIFilter[] = (raw.filters || []).map((filter) => ({
    _uid: generateUid("filter"),
    name: filter.name || "",
    kind: filter.kind || "remote",
    behavior: filter.behavior || "domain",
    target: filter.target || "DIRECT",
    enabled: typeof filter.enabled === "boolean" ? filter.enabled : true,
    url: filter.url,
    interval: typeof filter.interval === "number" && filter.interval >= 1 ? filter.interval : 86400,
    items: Array.isArray(filter.items) ? [...filter.items] : [],
    isExpanded: false, // 全部默认折叠
    viewMode: "list",
  }));

  const hosts: UIHostEntry[] = (raw.hosts || []).map((host) => ({
    _uid: generateUid("host"),
    name: host.name || "",
    host: host.host || "",
    secret: host.secret || "",
    enabled: typeof host.enabled === "boolean" ? host.enabled : true,
    endpoints: Array.isArray(host.endpoints) ? [...host.endpoints] : [],
  }));

  return {
    defaultTarget: raw.defaultTarget || "DIRECT",
    hosts,
    endpoints,
    policies,
    filters,
  };
}

/**
 * 将前端状态序列化为标准 Settings 格式
 */
export function toBackendSettings(ui: UISettings): Settings {
  const endpoints: EndpointGroup[] = ui.endpoints.map((group) => {
    const parsed = parseNodesText(group.rawText || "", group.kind, group.name);
    const items: EndpointItem[] =
      group.kind === "custom"
        ? parsed
        : parsed.map((item) => ({
            name: item.name ? String(item.name).trim() : group.name,
            host: item.host ? String(item.host).trim() : "",
            port: item.port ? Number(item.port) : 443,
          }));

    const base: EndpointGroup = {
      name: group.name.trim(),
      kind: group.kind,
      items,
    };

    return base;
  });

  const policies: Policy[] = ui.policies.map((p) => {
    const base: Policy = {
      name: p.name.trim(),
      mode: p.mode,
      order: (p.order || []).filter(Boolean),
    };

    if (p.mode === "probe" || p.mode === "failover") {
      base.testUrl = p.testUrl?.trim() || "http://www.gstatic.com/generate_204";
      base.interval = typeof p.interval === "number" && p.interval >= 1 ? p.interval : 300;
      base.tolerance = typeof p.tolerance === "number" && p.tolerance >= 0 ? p.tolerance : 50;
    } else if (p.mode === "balance") {
      base.testUrl = p.testUrl?.trim() || "http://www.gstatic.com/generate_204";
      base.interval = typeof p.interval === "number" && p.interval >= 1 ? p.interval : 300;
      base.strategy =
        p.strategy === "consistent-hashing" ? "consistent-hashing" : "round-robin";
    }

    return base;
  });

  const filters: Filter[] = ui.filters.map((f) => {
    const interval = typeof f.interval === "number" && f.interval >= 1 ? f.interval : 86400;

    if (f.kind === "inline") {
      return {
        name: f.name.trim(),
        kind: "inline",
        behavior: f.behavior,
        target: f.target.trim() || "DIRECT",
        enabled: Boolean(f.enabled),
        items: (f.items || []).map((line) => line.trim()).filter(Boolean),
        interval,
      };
    } else {
      return {
        name: f.name.trim(),
        kind: "remote",
        behavior: f.behavior,
        target: f.target.trim() || "DIRECT",
        enabled: Boolean(f.enabled),
        url: f.url?.trim() || "",
        interval,
      };
    }
  });

  const hosts: HostEntry[] = ui.hosts.map((host) => ({
    name: host.name.trim(),
    host: normalizeHostDomain(host.host || ""),
    secret: (host.secret || "").trim(),
    enabled: Boolean(host.enabled),
    endpoints: Array.from(
      new Set((host.endpoints || []).map((ep) => ep.trim()).filter(Boolean)),
    ),
  }));

  const result: Settings = {
    defaultTarget: ui.defaultTarget.trim() || "DIRECT",
    hosts,
    endpoints,
    policies,
    filters,
  };

  return result;
}
