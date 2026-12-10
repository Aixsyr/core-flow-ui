import type { UISettings } from "@/types/config";
import { getAllEndpointOptions, normalizeHostDomain } from "./derived";
import { parseNodesText } from "./extractor";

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
  const customGroupNames = new Set<string>();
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
    } else {
      customGroupNames.add(name);
    }

    if (group.kind === "custom") {
      const activeLines = (group.rawText || "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#") && !l.startsWith("//"));

      if (activeLines.length === 1) {
        errors.push(`自定义节点组【${name}】仅有表头，缺少节点数据行`);
      } else if (activeLines.length >= 2) {
        const expectedColons = (activeLines[0].match(/;/g) || []).length;
        for (let r = 1; r < activeLines.length; r++) {
          const count = (activeLines[r].match(/;/g) || []).length;
          if (count !== expectedColons) {
            errors.push(
              `自定义节点组【${name}】第 ${r + 1} 条数据列数与表头不一致`,
            );
            break;
          }
        }
        const items = parseNodesText(group.rawText || "", "custom", name);
        items.forEach((item, idx) => {
          const itemLabel = `自定义节点组【${name}】第 ${idx + 1} 个节点`;
          if (Object.hasOwn(item, "dialer-proxy")) {
            errors.push(`${itemLabel} 禁止手写 dialer-proxy，请使用前置策略`);
          }
          if (!String(item.name || "").trim()) {
            errors.push(`${itemLabel} 缺少必填字段 name`);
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

  // parent 自指检测
  for (const group of ui.endpoints) {
    if (group.parent) {
      const parentPolicy = ui.policies.find((p) => p.name === group.parent);
      if (
        parentPolicy &&
        parentPolicy.order?.includes(`endpoint:${group.name}`)
      ) {
        errors.push(
          `前置策略【${group.parent}】不能包含自身节点组【${group.name}】`,
        );
      }
    }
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
