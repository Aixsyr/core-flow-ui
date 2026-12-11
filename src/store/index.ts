import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type {
  UISettings,
  UIEndpointGroup,
  UIPolicy,
  UIFilter,
  UIHostEntry,
  EndpointKind,
  FilterKind,
} from "@/types/config";
import { deriveIdentity } from "@/utils/crypto";
import { CoreClient } from "@/api/client";
import {
  fromBackendSettings,
  toBackendSettings,
  generateUid,
} from "@/utils/serializer";
import {
  deriveHostGroupName,
  getAllEndpointOptions,
  normalizeHostDomain,
} from "@/utils/derived";
import { formatNodesText, parseCustomYaml } from "@/utils/extractor";
import { validateSettings } from "@/utils/validator";

export const useStore = defineStore("core", () => {
  // 连接参数
  const workerBase = ref(localStorage.getItem("core_base") || "");
  const adminSecret = ref(localStorage.getItem("core_secret") || "");

  const slug = ref("");
  const userId = ref("");
  const isConnected = ref(false);
  const isLoading = ref(false);
  const errorMessage = ref("");

  // 主工作区当前激活的 Tab: hosts | endpoints | policies | filters | preview
  const activeTab = ref<
    "hosts" | "endpoints" | "policies" | "filters" | "preview"
  >("endpoints");

  // 前端状态树（hosts 固化为合法结构，彻底杜绝局部重复防御判空）
  const uiConfig = ref<UISettings>({
    defaultTarget: "DIRECT",
    hosts: [],
    endpoints: [],
    policies: [],
    filters: [],
  });

  // 全局可供策略引用的节点组清单（custom 组 + hosts 按需派生的 edge 组）
  const allEndpointOptions = computed(() =>
    getAllEndpointOptions(uiConfig.value.endpoints, uiConfig.value.hosts),
  );

  // 全局可用出站目标 (DIRECT, REJECT 及所有策略组名称)
  const availableTargets = computed(() => {
    const builtins = ["DIRECT", "REJECT"];
    const policies = uiConfig.value.policies.map((p) => p.name).filter(Boolean);
    return Array.from(new Set([...builtins, ...policies]));
  });

  // 配置文件链接
  const profileUrl = computed(() => {
    if (!isConnected.value || !workerBase.value || !slug.value) return "";
    const base = workerBase.value.replace(/\/+$/, "");
    return `${base}/${slug.value}/profile`;
  });

  // 全局 Toast
  const toastMessage = ref("");
  const toastType = ref<"success" | "error" | "info" | "warning">("success");
  let toastTimer: any = null;

  function showToast(
    msg: string,
    type: "success" | "error" | "info" | "warning" = "success",
  ) {
    toastMessage.value = msg;
    toastType.value = type;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMessage.value = "";
    }, 3200);
  }

  // 未保存改动追踪
  const hasUnsavedChanges = ref(false);
  function markDirty() {
    hasUnsavedChanges.value = true;
  }

  let client: CoreClient | null = null;

  async function initCredentials() {
    if (!workerBase.value.trim() || !adminSecret.value.trim()) {
      isConnected.value = false;
      slug.value = "";
      userId.value = "";
      client = null;
      return;
    }

    isLoading.value = true;
    errorMessage.value = "";
    try {
      const derived = await deriveIdentity(adminSecret.value.trim());
      slug.value = derived.slug;
      userId.value = derived.userId;
      client = new CoreClient(workerBase.value.trim(), slug.value);

      localStorage.setItem("core_base", workerBase.value.trim());
      localStorage.setItem("core_secret", adminSecret.value.trim());

      await refreshConfig();
      isConnected.value = true;
    } catch (err: any) {
      isConnected.value = false;
      slug.value = "";
      userId.value = "";
      client = null;
      errorMessage.value = err.message || "连接后端失败";
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  async function refreshConfig() {
    if (!client) throw new Error("请先完成连接配置");
    isLoading.value = true;
    errorMessage.value = "";
    try {
      const remote = await client.getSettings();
      uiConfig.value = fromBackendSettings(remote);
      isConnected.value = true;
      hasUnsavedChanges.value = false;
    } catch (err: any) {
      errorMessage.value = err.message || "读取配置失败";
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  const isRefreshing = ref(false);

  async function refreshNodes() {
    if (!client || !isConnected.value) {
      showToast("请先完成连接配置", "warning");
      return;
    }

    if (hasUnsavedChanges.value) {
      if (!confirm("当前有未保存的本地改动，刷新节点将覆盖未保存的配置，确定继续吗？")) {
        return;
      }
    }

    isRefreshing.value = true;
    errorMessage.value = "";
    try {
      await client.refreshNodes();
      await refreshConfig();
      showToast("节点已刷新并同步最新配置", "success");
    } catch (err: any) {
      const msg = err.message || "刷新节点失败";
      errorMessage.value = msg;
      showToast(msg, "error");
    } finally {
      isRefreshing.value = false;
    }
  }

  async function saveConfig(): Promise<boolean> {
    if (!client || !isConnected.value) {
      throw new Error("未连接至 Worker，无法保存配置");
    }

    // 保存前本地预检
    const validation = validateSettings(uiConfig.value);
    if (!validation.valid) {
      const firstError = validation.errors[0];
      showToast(firstError, "error");
      throw new Error(firstError);
    }

    isLoading.value = true;
    errorMessage.value = "";
    try {
      const payload = toBackendSettings(uiConfig.value);
      await client.saveSettings(payload);
      hasUnsavedChanges.value = false;
      showToast("全部配置已成功保存至 Worker", "success");
      return true;
    } catch (err: any) {
      errorMessage.value = err.message || "保存配置失败";
      showToast(errorMessage.value, "error");
      throw err;
    } finally {
      isLoading.value = false;
    }
  }

  async function previewProfile(): Promise<string> {
    if (!client || !isConnected.value) {
      throw new Error("未连接 Worker，无法生成配置预览");
    }
    return await client.getProfile();
  }

  async function updateConnection(newBase: string, newSecret: string) {
    workerBase.value = newBase.trim();
    adminSecret.value = newSecret.trim();
    await initCredentials();
  }

  // ===========================================================================
  // 折叠操作快捷方法（通用单逻辑驱动）
  // ===========================================================================

  function toggleListExpand(
    list: { isExpanded: boolean }[],
    forceExpand?: boolean,
  ) {
    const target =
      forceExpand !== undefined
        ? forceExpand
        : !list.every((e) => e.isExpanded);
    list.forEach((e) => (e.isExpanded = target));
  }

  function toggleAllEndpoints(forceExpand?: boolean) {
    toggleListExpand(uiConfig.value.endpoints, forceExpand);
  }

  function toggleAllPolicies(forceExpand?: boolean) {
    toggleListExpand(uiConfig.value.policies, forceExpand);
  }

  function toggleAllFilters(forceExpand?: boolean) {
    toggleListExpand(uiConfig.value.filters, forceExpand);
  }

  // ===========================================================================
  // 名称联动与防悬空引用更新
  // ===========================================================================

  function pruneStaleEndpointRefs() {
    const validKeys = new Set(
      allEndpointOptions.value.map((opt) => `endpoint:${opt.name}`),
    );
    for (const p of uiConfig.value.policies) {
      if (Array.isArray(p.order)) {
        p.order = p.order.filter(
          (key) => !key.startsWith("endpoint:") || validKeys.has(key),
        );
      }
    }
  }

  function renameEndpointGroup(group: UIEndpointGroup, newName: string) {
    const oldName = group.name;
    const clean = newName.trim();
    if (!clean || clean === oldName) return;

    group.name = clean;
    const renameMap = new Map<string, string>();
    if (group.kind === "edge") {
      for (const host of uiConfig.value.hosts) {
        if (!host.endpoints.includes(oldName)) continue;
        host.endpoints = host.endpoints.map((ep) =>
          ep === oldName ? clean : ep,
        );
        const hName = host.name.trim();
        if (!hName) continue;
        renameMap.set(
          `endpoint:${deriveHostGroupName(oldName, hName)}`,
          `endpoint:${deriveHostGroupName(clean, hName)}`,
        );
      }
    } else {
      renameMap.set(`endpoint:${oldName}`, `endpoint:${clean}`);
    }
    for (const p of uiConfig.value.policies) {
      if (Array.isArray(p.order)) {
        p.order = p.order.map((key) => renameMap.get(key) ?? key);
      }
    }
    markDirty();
  }

  function changeEndpointKind(group: UIEndpointGroup, kind: EndpointKind) {
    group.kind = kind;
    if (kind !== "edge") {
      for (const host of uiConfig.value.hosts) {
        host.endpoints = host.endpoints.filter((ep) => ep !== group.name);
      }
    }
    pruneStaleEndpointRefs();
    markDirty();
  }

  function renameHost(host: UIHostEntry, newName: string) {
    const oldName = host.name.trim();
    const clean = newName.trim();
    if (!clean || clean === oldName) return;

    host.name = clean;
    if (oldName) {
      const renameMap = new Map<string, string>();
      for (const epName of host.endpoints) {
        if (!epName.trim()) continue;
        renameMap.set(
          `endpoint:${deriveHostGroupName(epName, oldName)}`,
          `endpoint:${deriveHostGroupName(epName, clean)}`,
        );
      }
      for (const p of uiConfig.value.policies) {
        if (Array.isArray(p.order)) {
          p.order = p.order.map((key) => renameMap.get(key) ?? key);
        }
      }
    }
    markDirty();
  }

  function toggleHostEndpoint(host: UIHostEntry, edgeName: string) {
    const idx = host.endpoints.indexOf(edgeName);
    if (idx >= 0) {
      host.endpoints.splice(idx, 1);
      pruneStaleEndpointRefs();
    } else {
      host.endpoints.push(edgeName);
    }
    markDirty();
  }

  function addHost(preset?: { name?: string; host?: string; secret?: string }) {
    const base = preset?.name?.trim() || "host";
    let name = base;
    let counter = uiConfig.value.hosts.length + 1;
    while (uiConfig.value.hosts.some((h) => h.name === name)) {
      name = `${base}${counter++}`;
    }
    uiConfig.value.hosts.push({
      _uid: generateUid("host"),
      name,
      host: preset?.host ? normalizeHostDomain(preset.host) : "",
      secret: preset?.secret?.trim() || "",
      enabled: true,
      endpoints: [],
    });
    markDirty();
    showToast(`已添加主机【${name}】`, "success");
  }

  function importCurrentWorkerHost() {
    const domain = normalizeHostDomain(workerBase.value || "");
    const secret = (adminSecret.value || "").trim();
    if (!domain || !secret) {
      showToast("请先完成 Worker 连接配置", "warning");
      return;
    }
    if (
      uiConfig.value.hosts.some(
        (h) => normalizeHostDomain(h.host) === domain,
      )
    ) {
      showToast(`主机域名 ${domain} 已在列表中`, "info");
      return;
    }
    addHost({ name: "main", host: domain, secret });
  }

  function removeHost(index: number) {
    const target = uiConfig.value.hosts[index];
    if (!target) return;
    if (confirm(`确定要移除主机【${target.name || "未命名"}】吗？`)) {
      uiConfig.value.hosts.splice(index, 1);
      pruneStaleEndpointRefs();
      markDirty();
      showToast(`已移除主机【${target.name || "未命名"}】`, "info");
    }
  }

  function renamePolicy(policy: UIPolicy, newName: string) {
    const oldName = policy.name;
    const clean = newName.trim();
    if (!clean || clean === oldName) return;

    policy.name = clean;
    // 1. 联动策略组 order 中的 policy:<oldName>
    for (const p of uiConfig.value.policies) {
      if (Array.isArray(p.order)) {
        p.order = p.order.map((key) =>
          key === `policy:${oldName}` ? `policy:${clean}` : key,
        );
      }
    }
    // 2. 联动节点组的 parent
    for (const ep of uiConfig.value.endpoints) {
      if (ep.kind !== "custom") continue;
      const parsed = parseCustomYaml(ep.rawText || "");
      if (parsed.error || parsed.items.length === 0) continue;
      let changed = false;
      for (const item of parsed.items) {
        if (item["dialer-proxy"] === oldName) {
          item["dialer-proxy"] = clean;
          changed = true;
        }
      }
      if (changed) {
        ep.rawText = formatNodesText(parsed.items, "custom");
      }
    }
    // 3. 联动过滤规则 target
    for (const f of uiConfig.value.filters) {
      if (f.target === oldName) f.target = clean;
    }
    // 4. 联动 defaultTarget
    if (uiConfig.value.defaultTarget === oldName) {
      uiConfig.value.defaultTarget = clean;
    }
    markDirty();
  }

  // ===========================================================================
  // 实体快速增删
  // ===========================================================================

  function addEndpointGroup(kind: EndpointKind = "edge") {
    const baseName = kind === "edge" ? "外层池" : "自定义组";
    let name = baseName;
    let counter = uiConfig.value.endpoints.length + 1;
    while (uiConfig.value.endpoints.some((e) => e.name === name)) {
      name = `${baseName}-${counter++}`;
    }

    const newGroup: UIEndpointGroup = {
      _uid: generateUid("endpoint"),
      name,
      kind,
      rawText: "",
      items: [],
      isExpanded: true,
    };

    uiConfig.value.endpoints.push(newGroup);
    markDirty();
    showToast(`已创建【${name}】`, "success");
  }

  function removeEndpointGroup(index: number) {
    const target = uiConfig.value.endpoints[index];
    if (!target) return;
    if (confirm(`确定要彻底删除节点组【${target.name}】吗？`)) {
      uiConfig.value.endpoints.splice(index, 1);
      if (target.kind === "edge") {
        for (const host of uiConfig.value.hosts) {
          host.endpoints = host.endpoints.filter((ep) => ep !== target.name);
        }
      }
      pruneStaleEndpointRefs();
      markDirty();
      showToast(`已删除节点组【${target.name}】`, "info");
    }
  }

  function addPolicy() {
    let name = `策略-${uiConfig.value.policies.length + 1}`;
    let counter = uiConfig.value.policies.length + 1;
    while (uiConfig.value.policies.some((p) => p.name === name)) {
      name = `策略-${counter++}`;
    }

    const newPolicy: UIPolicy = {
      _uid: generateUid("policy"),
      name,
      mode: "manual",
      order: ["direct"],
      testUrl: "http://www.gstatic.com/generate_204",
      interval: 300,
      tolerance: 50,
      strategy: "round-robin",
      isExpanded: true, // 新增时展开
    };

    uiConfig.value.policies.push(newPolicy);
    markDirty();
    showToast(`已创建策略组【${name}】`, "success");
  }

  function removePolicy(index: number) {
    const target = uiConfig.value.policies[index];
    if (!target) return;
    if (confirm(`确定要彻底删除策略组【${target.name}】吗？`)) {
      uiConfig.value.policies.splice(index, 1);
      for (const p of uiConfig.value.policies) {
        if (Array.isArray(p.order)) {
          p.order = p.order.filter((k) => k !== `policy:${target.name}`);
        }
      }
      for (const ep of uiConfig.value.endpoints) {
        if (ep.kind !== "custom") continue;
        const parsed = parseCustomYaml(ep.rawText || "");
        if (parsed.error || parsed.items.length === 0) continue;
        let changed = false;
        for (const item of parsed.items) {
          if (item["dialer-proxy"] === target.name) {
            delete item["dialer-proxy"];
            changed = true;
          }
        }
        if (changed) {
          ep.rawText = formatNodesText(parsed.items, "custom");
        }
      }
      for (const f of uiConfig.value.filters) {
        if (f.target === target.name) f.target = "DIRECT";
      }
      if (uiConfig.value.defaultTarget === target.name) {
        uiConfig.value.defaultTarget = "DIRECT";
      }
      markDirty();
      showToast(`已删除策略组【${target.name}】`, "info");
    }
  }

  function addFilter(kind: FilterKind = "remote") {
    let base = kind === "inline" ? "内置规则" : "远程规则";
    let name = `${base}-${uiConfig.value.filters.length + 1}`;
    let counter = uiConfig.value.filters.length + 1;
    while (uiConfig.value.filters.some((f) => f.name === name)) {
      name = `${base}-${counter++}`;
    }

    const newFilter: UIFilter = {
      _uid: generateUid("filter"),
      name,
      kind,
      behavior: kind === "inline" ? "mixed" : "domain",
      target: "DIRECT",
      enabled: true,
      url: kind === "remote" ? "" : undefined,
      interval: 86400,
      items: kind === "inline" ? ["DOMAIN-KEYWORD,example"] : undefined,
      isExpanded: true,
      viewMode: "list",
    };

    uiConfig.value.filters.push(newFilter);
    markDirty();
    showToast(`已创建规则集【${name}】`, "success");
  }

  function removeFilter(index: number) {
    const target = uiConfig.value.filters[index];
    if (!target) return;
    if (confirm(`确定要删除规则集【${target.name}】吗？`)) {
      uiConfig.value.filters.splice(index, 1);
      markDirty();
      showToast(`已删除【${target.name}】`, "info");
    }
  }

  return {
    workerBase,
    adminSecret,
    slug,
    userId,
    isConnected,
    isLoading,
    isRefreshing,
    errorMessage,
    activeTab,
    uiConfig,
    allEndpointOptions,
    availableTargets,
    profileUrl,
    toastMessage,
    toastType,
    showToast,
    hasUnsavedChanges,
    markDirty,
    initCredentials,
    refreshConfig,
    refreshNodes,
    saveConfig,
    previewProfile,
    updateConnection,
    toggleAllEndpoints,
    toggleAllPolicies,
    toggleAllFilters,
    renameEndpointGroup,
    changeEndpointKind,
    renameHost,
    toggleHostEndpoint,
    addHost,
    importCurrentWorkerHost,
    removeHost,
    renamePolicy,
    addEndpointGroup,
    removeEndpointGroup,
    addPolicy,
    removePolicy,
    addFilter,
    removeFilter,
  };
});
