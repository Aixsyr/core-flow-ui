import type { UISettings } from "@/types/config";
import {
  deriveHostNodeName,
  getAllEndpointOptions,
  normalizeHostDomain,
} from "./derived";
import { parseCustomYaml, parseNodesText } from "./extractor";

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * 本地配置合法性预检
 */
export function validateSettings(ui: UISettings): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. 节点组校验
  const groupNames = new Set<string>();
  const edgeGroupNames = new Set<string>();
  const edgeItemsByGroup = new Map<string, ReturnType<typeof parseNodesText>>();
  const customGroupNames = new Set<string>();
  const customItemsByGroup = new Map<string, ReturnType<typeof parseNodesText>>();
  const allNodeNames = new Set<string>();
  for (const group of ui.endpoints) {
    const name = group.name.trim();
    if (!name) {
      errors.push("存在未命名的节点组");
      continue;
    }
    if (groupNames.has(name)) {
      errors.push(`节点组名称重复: 【${name}】`);
    }
    groupNames.add(name);
    if (group.kind === "edge") {
      edgeGroupNames.add(name);
      edgeItemsByGroup.set(
        name,
        parseNodesText(group.rawText || "", "edge", name),
      );
    } else {
      customGroupNames.add(name);
    }

    if (group.kind === "custom") {
      const { items, error } = parseCustomYaml(group.rawText || "");
      if (error) {
        errors.push(`自定义节点组【${name}】YAML 解析失败: ${error}`);
      } else {
        customItemsByGroup.set(name, items);
        items.forEach((item, idx) => {
          const itemLabel = `自定义节点组【${name}】第 ${idx + 1} 个节点`;
          const nodeName = String(item.name || "").trim();
          if (!nodeName) {
            errors.push(`${itemLabel} 缺少必填字段 name`);
          } else {
            allNodeNames.add(nodeName);
          }
          if (!String(item.type || "").trim()) {
            errors.push(`${itemLabel} 缺少必填字段 type`);
          }
          if (!String(item.server || "").trim()) {
            errors.push(`${itemLabel} 缺少必填字段 server`);
          }
          const rawPort = item.port as unknown;
          if (rawPort !== undefined && rawPort !== "") {
            const port = Number(rawPort);
            if (!Number.isInteger(port) || port < 1 || port > 65535) {
              errors.push(`${itemLabel} 端口非法: ${String(rawPort)}`);
            }
          }
          const rawDp = item["dialer-proxy"];
          if (
            rawDp !== undefined &&
            rawDp !== "" &&
            typeof rawDp !== "string"
          ) {
            errors.push(`${itemLabel} 的 dialer-proxy 必须是字符串`);
          }
        });
      }
    }
  }

  // 2. 主机组 (hosts) 校验
  const hostNames = new Set<string>();
  for (const hostItem of ui.hosts) {
    const name = hostItem.name.trim();
    if (!name) {
      errors.push("存在未命名的主机");
      continue;
    }
    if (/[,;\r\n]/.test(name)) {
      errors.push(`主机别名不能包含逗号、分号或换行: 【${name}】`);
    }
    if (hostNames.has(name)) {
      errors.push(`主机别名重复: 【${name}】`);
    }
    hostNames.add(name);

    const hostDomain = normalizeHostDomain(hostItem.host || "");
    if (!hostDomain) {
      errors.push(`主机【${name}】域名不能为空`);
    } else if (/[,;\s/]/.test(hostDomain)) {
      errors.push(
        `主机【${name}】域名格式非法（仅填写域名，勿含路径）: ${hostDomain}`,
      );
    }
    if (!hostItem.secret?.trim()) {
      errors.push(`主机【${name}】连接密钥不能为空`);
    }

    const seenEp = new Set<string>();
    for (const rawEp of hostItem.endpoints || []) {
      const ep = rawEp.trim();
      if (!ep) continue;
      if (seenEp.has(ep)) {
        errors.push(`主机【${name}】重复勾选外层节点组: 【${ep}】`);
      } else if (!edgeGroupNames.has(ep)) {
        errors.push(`主机【${name}】勾选了未知的外层节点组: 【${ep}】`);
      } else {
        for (const item of edgeItemsByGroup.get(ep) || []) {
          const nodeName = String(item.name || "").trim();
          if (nodeName) {
            allNodeNames.add(deriveHostNodeName(nodeName, name));
          }
        }
      }
      seenEp.add(ep);
    }
  }

  // 可供策略引用的节点组集合（custom 组 + hosts 按需派生的 edge 组）
  const allEndpointNames = new Set<string>(customGroupNames);
  for (const opt of getAllEndpointOptions(ui.endpoints, ui.hosts)) {
    if (!opt.isDerived) continue;
    if (allEndpointNames.has(opt.name)) {
      errors.push(`派生节点组名称冲突: 【${opt.name}】`);
    }
    allEndpointNames.add(opt.name);
  }

  // 3. 策略组校验
  const policyNames = new Set<string>();
  const policyMap = new Map<string, string[]>();

  for (const policy of ui.policies) {
    const name = policy.name.trim();
    if (!name) {
      errors.push("存在未命名的策略组");
      continue;
    }
    if (policyNames.has(name)) {
      errors.push(`策略组名称重复: 【${name}】`);
    }
    if (allEndpointNames.has(name)) {
      errors.push(`策略组名称与节点组（或派生组）冲突: 【${name}】`);
    }
    policyNames.add(name);

    const subPolicies: string[] = [];
    for (const key of policy.order || []) {
      if (key.startsWith("policy:")) {
        subPolicies.push(key.slice("policy:".length));
      } else if (key.startsWith("endpoint:")) {
        const targetGroup = key.slice("endpoint:".length);
        if (!allEndpointNames.has(targetGroup)) {
          errors.push(`策略【${name}】引用了不存在的节点组: ${targetGroup}`);
        }
      }
    }
    policyMap.set(name, subPolicies);

    if (!policy.order || policy.order.length === 0) {
      warnings.push(`策略组【${name}】未选择任何候选出站项`);
    }
  }

  // 环路检测 (A -> B -> A)
  const visited = new Map<string, "visiting" | "done">();
  const checkCycle = (curr: string, trail: string[]) => {
    const state = visited.get(curr);
    if (state === "done") return;
    if (state === "visiting") {
      errors.push(`策略组引用成环: ${[...trail, curr].join(" → ")}`);
      return;
    }
    visited.set(curr, "visiting");
    for (const sub of policyMap.get(curr) || []) {
      if (policyNames.has(sub)) {
        checkCycle(sub, [...trail, curr]);
      }
    }
    visited.set(curr, "done");
  };

  for (const pName of policyNames) {
    checkCycle(pName, []);
  }

  // custom 节点 dialer-proxy 存在性与防自指检测
  for (const [groupName, items] of customItemsByGroup.entries()) {
    items.forEach((item, idx) => {
      const rawDp = item["dialer-proxy"];
      if (typeof rawDp !== "string" || !rawDp.trim()) return;
      const target = rawDp.trim();
      const nodeName = String(item.name || "").trim();
      const itemLabel = `自定义节点组【${groupName}】第 ${idx + 1} 个节点${nodeName ? `【${nodeName}】` : ""}`;
      if (nodeName && target === nodeName) {
        errors.push(`${itemLabel} 的 dialer-proxy 不能指向自身`);
        return;
      }
      const targetPolicy = ui.policies.find((p) => p.name === target);
      if (targetPolicy) {
        if (targetPolicy.order?.includes(`endpoint:${groupName}`)) {
          errors.push(
            `${itemLabel} 的 dialer-proxy 指向的策略【${target}】不能包含自身节点组【${groupName}】`,
          );
        }
        return;
      }
      if (!allNodeNames.has(target)) {
        errors.push(
          `${itemLabel} 的 dialer-proxy 指向未知策略或节点: 【${target}】`,
        );
      }
    });
  }

  // 3. 分流规则集校验
  const filterNames = new Set<string>();
  for (const filter of ui.filters) {
    const name = filter.name.trim();
    if (!name) {
      errors.push("存在未命名的分流规则集");
      continue;
    }
    if (filterNames.has(name)) {
      errors.push(`分流规则集名称重复: 【${name}】`);
    }
    filterNames.add(name);

    if (
      filter.target !== "DIRECT" &&
      filter.target !== "REJECT" &&
      !policyNames.has(filter.target)
    ) {
      errors.push(`规则集【${name}】导向的目标策略不存在: ${filter.target}`);
    }

    if (filter.kind === "remote" && !filter.url?.trim()) {
      errors.push(`远程规则集【${name}】缺少 URL`);
    }
  }

  // 4. 默认规则校验
  if (
    ui.defaultTarget !== "DIRECT" &&
    ui.defaultTarget !== "REJECT" &&
    !policyNames.has(ui.defaultTarget)
  ) {
    errors.push(
      `默认规则 (MATCH) 指向了未知的策略: 【${ui.defaultTarget}】`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
