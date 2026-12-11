import type { UIEndpointGroup, UIHostEntry } from "@/types/config";
import { parseNodesText } from "./extractor";

export interface EndpointOption {
  name: string;
  count: number;
  isDerived: boolean;
  sourceGroup?: string;
  hostName?: string;
  enabled?: boolean;
}

export function deriveHostGroupName(
  groupName: string,
  hostName: string,
): string {
  return `${groupName}-${hostName}`;
}

export function deriveHostNodeName(
  nodeName: string,
  hostName: string,
): string {
  return `${nodeName}-${hostName}`;
}

export function normalizeHostDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "");
}

/**
 * 统一计算当前可供策略引用的全部节点组（custom 组 + hosts 按需派生的 edge 组）。
 * edge 组本身是纯模板池，不直接进入策略候选列表。
 * 策略列表展示、全选、本地校验与联动清理均消费同一份清单。
 */
export function getAllEndpointOptions(
  endpoints: UIEndpointGroup[],
  hosts: UIHostEntry[],
): EndpointOption[] {
  const options: EndpointOption[] = [];
  const edgeCounts = new Map<string, number>();

  for (const group of endpoints) {
    const name = group.name.trim();
    if (!name) continue;
    const count = parseNodesText(group.rawText || "", group.kind, name).length;
    if (group.kind === "edge") {
      edgeCounts.set(name, count);
      continue;
    }
    options.push({
      name,
      count,
      isDerived: false,
    });
  }

  for (const host of hosts) {
    const hostName = host.name.trim();
    if (!hostName) continue;
    for (const rawEp of host.endpoints || []) {
      const epName = rawEp.trim();
      if (!epName || !edgeCounts.has(epName)) continue;
      options.push({
        name: deriveHostGroupName(epName, hostName),
        count: host.enabled ? (edgeCounts.get(epName) ?? 0) : 0,
        isDerived: true,
        sourceGroup: epName,
        hostName,
        enabled: host.enabled,
      });
    }
  }

  return options;
}
