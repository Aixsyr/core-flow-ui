<script setup lang="ts">
import { computed, ref } from "vue";
import { useStore } from "@/store";
import { deriveHostGroupName, normalizeHostDomain } from "@/utils/derived";
import PageContainer from "@/components/layout/PageContainer.vue";

const store = useStore();
const visibleSecrets = ref<Record<string, boolean>>({});

const edgeGroupNames = computed(() =>
  store.uiConfig.endpoints
    .filter((g) => g.kind === "edge" && g.name.trim())
    .map((g) => g.name.trim()),
);

function toggleSecretVisibility(uid: string) {
  visibleSecrets.value[uid] = !visibleSecrets.value[uid];
}

function derivedLabel(epName: string, hostName: string): string {
  const clean = hostName.trim();
  return clean ? deriveHostGroupName(epName, clean) : epName;
}
</script>

<template>
  <PageContainer
    title="主机组"
    subtitle="配置 Worker 主机（域名与密钥），并按需勾选要派生的外层节点池">
    <template #actions>
      <button
        v-if="store.isConnected && store.workerBase"
        type="button"
        @click="store.importCurrentWorkerHost()"
        class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-emerald-400 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1 shadow-2xs transition-colors">
        <span class="i-mdi-download-outline text-emerald-500"></span>
        <span>导入当前控制面</span>
      </button>

      <button
        type="button"
        @click="store.addHost()"
        class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-400 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1 shadow-2xs transition-colors">
        <span class="i-mdi-plus text-indigo-500"></span>
        <span>添加主机</span>
      </button>
    </template>

    <div class="space-y-3">
      <!-- 空状态 -->
      <div
        v-if="store.uiConfig.hosts.length === 0"
        class="text-center py-16 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-white/50 dark:bg-slate-900/50 text-slate-400 text-xs space-y-2">
        <span
          class="i-mdi-lan-connect text-3xl block mx-auto text-slate-300 dark:text-slate-600"></span>
        <p class="font-medium">暂无 Worker 主机</p>
        <p class="text-[11px] text-slate-400">
          控制面不再隐式充当默认代理主机；请在此添加需要转发流量的 Worker
          主机并勾选对应的外层节点池
        </p>
      </div>

      <!-- 主机列表 -->
      <div
        v-for="(host, index) in store.uiConfig.hosts"
        :key="host._uid"
        class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <!-- 头部：序号、别名、开关与删除 -->
        <div
          class="flex items-center justify-between gap-3 pb-3 border-b border-slate-150 dark:border-slate-800">
          <div class="flex items-center gap-2.5">
            <span
              class="w-5 h-5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono font-bold text-slate-500 flex items-center justify-center shrink-0">
              {{ index + 1 }}
            </span>

            <input
              :value="host.name"
              @change="
                store.renameHost(
                  host,
                  ($event.target as HTMLInputElement).value,
                )
              "
              placeholder="后缀别名（如 main / 80）"
              class="w-32 sm:w-40 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 h-7" />

            <span
              class="text-[11px] text-slate-400 hidden sm:inline font-mono">
              后缀标识
            </span>
          </div>

          <div class="flex items-center gap-3">
            <!-- 启用滑块开关 -->
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                :aria-checked="host.enabled"
                @click="
                  host.enabled = !host.enabled;
                  store.markDirty();
                "
                class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
                :class="
                  host.enabled
                    ? 'bg-indigo-600 dark:bg-indigo-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                "
                :title="host.enabled ? '已启用（点击停用）' : '已停用（点击启用）'">
                <span
                  class="pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out"
                  :class="host.enabled ? 'translate-x-4' : 'translate-x-0'" />
              </button>
              <span
                class="font-semibold text-[11px]"
                :class="
                  host.enabled
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-400'
                ">
                {{ host.enabled ? "启用" : "停用" }}
              </span>
            </div>

            <button
              type="button"
              @click="store.removeHost(index)"
              class="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              title="删除该主机">
              <span class="i-mdi-trash-can-outline text-base block"></span>
            </button>
          </div>
        </div>

        <!-- 主机域名与连接密钥 -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="space-y-1">
            <label
              class="block font-semibold text-slate-700 dark:text-slate-300">
              主机域名 (Host / SNI)
            </label>
            <input
              :value="host.host"
              @input="
                host.host = ($event.target as HTMLInputElement).value;
                store.markDirty();
              "
              @blur="host.host = normalizeHostDomain(host.host)"
              placeholder="例如: cf-test.example.space"
              class="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500" />
          </div>

          <div class="space-y-1">
            <label
              class="block font-semibold text-slate-700 dark:text-slate-300">
              连接密钥 (SIGN_KEY)
            </label>
            <div class="relative">
              <input
                :type="visibleSecrets[host._uid] ? 'text' : 'password'"
                :value="host.secret"
                @input="
                  host.secret = ($event.target as HTMLInputElement).value;
                  store.markDirty();
                "
                placeholder="填写 SIGN_KEY 或标准 UUID"
                class="w-full pl-3 pr-9 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500" />
              <button
                type="button"
                @click="toggleSecretVisibility(host._uid)"
                class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
                :title="visibleSecrets[host._uid] ? '隐藏密钥' : '显示密钥'">
                <span
                  :class="
                    visibleSecrets[host._uid]
                      ? 'i-mdi-eye-off-outline'
                      : 'i-mdi-eye-outline'
                  "
                  class="text-sm block"></span>
              </button>
            </div>
          </div>
        </div>

        <!-- 按需勾选要派生的外层节点池 -->
        <div class="pt-1 space-y-1.5 text-[11px]">
          <div
            class="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span class="font-semibold">
              绑定外层节点池（勾选后派生对应节点组）:
            </span>
            <span class="font-mono text-[10px]">
              已选 {{ host.endpoints.length }} / {{ edgeGroupNames.length }}
            </span>
          </div>
          <div v-if="edgeGroupNames.length === 0" class="text-slate-400 italic">
            暂无外层节点池，请先在「节点组」创建外层组
          </div>
          <div v-else class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="epName in edgeGroupNames"
              :key="epName"
              type="button"
              @click="store.toggleHostEndpoint(host, epName)"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono font-semibold transition-all cursor-pointer"
              :class="
                host.endpoints.includes(epName)
                  ? host.enabled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-700'
                    : 'bg-slate-100 text-slate-400 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 line-through'
                  : 'bg-slate-50/70 text-slate-500 border-slate-200 hover:border-indigo-300 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 dark:hover:border-indigo-700'
              ">
              <span
                class="text-xs"
                :class="
                  host.endpoints.includes(epName)
                    ? 'i-mdi-checkbox-marked text-emerald-600 dark:text-emerald-400'
                    : 'i-mdi-checkbox-blank-outline text-slate-400'
                "></span>
              <span>{{
                host.endpoints.includes(epName)
                  ? derivedLabel(epName, host.name)
                  : epName
              }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </PageContainer>
</template>
