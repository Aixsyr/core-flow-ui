import type { EndpointItem, EndpointKind } from "@/types/config";

/**
 * 解析单行纯文本节点（edge / gateway）
 * 1. 分号切分（首选标准格式）："名称;host;port"
 * 2. 兼容历史空格切分
 */
export function parseNodeLine(
  line: string,
  _kind: EndpointKind = "edge",
  defaultNamePrefix = "node",
): EndpointItem | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return null;
  }

  // 1. 优先按分号切分
  if (trimmed.includes(";")) {
    const parts = trimmed.split(";").map((p) => p.trim());

    if (parts.length >= 2) {
      let name = parts[0];
      let host = parts[1];
      let port = 443;

      if (parts.length >= 3) {
        port = Number.parseInt(parts[2], 10) || 443;
      } else {
        const hp = host.match(/^\[?([^\]]+)\]?:(\d+)$/);
        if (hp) {
          host = hp[1];
          port = Number.parseInt(hp[2], 10) || 443;
        }
      }

      return {
        name: name || defaultNamePrefix,
        host,
        port,
      };
    }
  }

  // 2. 兼容历史空格/冒号切分
  let match = trimmed.match(/^(\S+)\s+([a-zA-Z0-9._-]+):(\d+)$/);
  if (match) {
    return {
      name: match[1],
      host: match[2],
      port: Number.parseInt(match[3], 10),
    };
  }

  match = trimmed.match(/^(\S+)\s+([a-zA-Z0-9._-]+)\s+(\d+)$/);
  if (match) {
    return {
      name: match[1],
      host: match[2],
      port: Number.parseInt(match[3], 10),
    };
  }

  match = trimmed.match(/^([a-zA-Z0-9._-]+):(\d+)$/);
  if (match) {
    return {
      name: defaultNamePrefix ? `${defaultNamePrefix}-${match[1]}` : match[1],
      host: match[1],
      port: Number.parseInt(match[2], 10),
    };
  }

  match = trimmed.match(/^([a-zA-Z0-9._-]+)\s+(\d+)$/);
  if (match) {
    return {
      name: defaultNamePrefix ? `${defaultNamePrefix}-${match[1]}` : match[1],
      host: match[1],
      port: Number.parseInt(match[2], 10),
    };
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const secondLast = parts[parts.length - 2];
    if (/^\d+$/.test(last)) {
      const name =
        parts.slice(0, parts.length - 2).join(" ") ||
        (defaultNamePrefix ? `${defaultNamePrefix}-${secondLast}` : secondLast);
      return {
        name,
        host: secondLast,
        port: Number.parseInt(last, 10),
      };
    }
  }

  return null;
}

function setByDotPath(
  target: Record<string, unknown>,
  dotPath: string,
  value: unknown,
): void {
  const segments = dotPath
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return;

  let curr = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const next = curr[seg];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      curr[seg] = {};
    }
    curr = curr[seg] as Record<string, unknown>;
  }
  curr[segments[segments.length - 1]] = value;
}

const NUMERIC_FIELDS = new Set([
  "port",
  "alterId",
  "mtu",
  "up",
  "down",
  "idle-session-check-interval",
  "idle-session-timeout",
  "min-idle-session",
  "max-early-data",
  "heartbeat-interval",
  "hop-interval",
  "cwnd",
]);

function flattenObject(
  obj: Record<string, unknown>,
  prefix = "",
  out = new Map<string, string>(),
): Map<string, string> {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value)) {
      out.set(
        fullKey,
        value.length > 0 ? `[${value.map((v) => String(v)).join(",")}]` : "",
      );
    } else if (typeof value === "object") {
      flattenObject(value as Record<string, unknown>, fullKey, out);
    } else if (typeof value === "boolean" || typeof value === "number") {
      out.set(fullKey, String(value));
    } else {
      out.set(fullKey, String(value).replace(/\r?\n/g, "\\n"));
    }
  }
  return out;
}

function coerceArrayEntry(raw: string): string | number | boolean {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  return trimmed;
}

function coerceCustomCell(
  fieldPath: string,
  raw: string,
): string | number | boolean | Array<string | number | boolean> {
  const val = raw.replace(/\\n/g, "\n");
  if (val === "true") return true;
  if (val === "false") return false;
  if (val.startsWith("[") && val.endsWith("]")) {
    const inner = val.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(",")
      .map(coerceArrayEntry)
      .filter((v) => v !== "");
  }
  const leaf = fieldPath.split(".").pop()?.trim() || "";
  if (NUMERIC_FIELDS.has(leaf) && /^\d+$/.test(val)) {
    return Number.parseInt(val, 10);
  }
  return val;
}

function parseCustomNodesText(lines: string[]): EndpointItem[] {
  const activeLines = lines
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("//"));
  if (activeLines.length < 2) return [];

  const headers = activeLines[0].split(";").map((h) => h.trim());
  const items: EndpointItem[] = [];

  for (let i = 1; i < activeLines.length; i++) {
    const cells = activeLines[i].split(";").map((c) => c.trim());
    const item: Record<string, unknown> = {};
    for (let col = 0; col < headers.length; col++) {
      const header = headers[col];
      if (!header) continue;
      setByDotPath(item, header, coerceCustomCell(header, cells[col] ?? ""));
    }
    items.push(item as EndpointItem);
  }
  return items;
}

/**
 * 将整段多行文本解析为 EndpointItem 数组（只裁切头尾空行，保留中间所有行）
 */
export function parseNodesText(
  rawText: string,
  kind: EndpointKind = "edge",
  defaultNamePrefix = "node",
): EndpointItem[] {
  if (!rawText) return [];

  const lines = rawText.split("\n");
  if (kind === "custom") {
    return parseCustomNodesText(lines);
  }

  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim()) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }

  if (firstIdx === -1) return [];

  const items: EndpointItem[] = [];
  for (let i = firstIdx; i <= lastIdx; i++) {
    const node = parseNodeLine(lines[i], kind, defaultNamePrefix);
    if (node) {
      items.push(node);
    }
  }
  return items;
}

/**
 * 将单个节点格式化为分号纯文本行（edge / gateway）
 */
export function formatNodeLine(
  node: EndpointItem,
  _kind: EndpointKind = "edge",
): string {
  const host = String(node.host || "").trim();
  if (!host) return "";
  const name = String(node.name || "").trim();
  const port = node.port || 443;

  return `${name};${host};${port}`;
}

/**
 * 将节点数组格式化为纯文本字符串（custom 按表头 + 数据行输出，其余按分号行输出）
 */
export function formatNodesText(
  nodes: EndpointItem[],
  kind: EndpointKind = "edge",
): string {
  if (!Array.isArray(nodes) || nodes.length === 0) return "";

  if (kind === "custom") {
    const flats = nodes.map((n) =>
      flattenObject(n as Record<string, unknown>),
    );
    const headerSet = new Set<string>();
    for (const flat of flats) {
      for (const key of flat.keys()) {
        headerSet.add(key);
      }
    }
    if (headerSet.size === 0) return "";
    const headers = Array.from(headerSet);
    const nameIdx = headers.indexOf("name");
    if (nameIdx > 0) {
      headers.splice(nameIdx, 1);
      headers.unshift("name");
    }

    const lines = [headers.join(";")];
    for (const flat of flats) {
      lines.push(headers.map((h) => flat.get(h) ?? "").join(";"));
    }
    return lines.join("\n");
  }

  return nodes.map((n) => formatNodeLine(n, kind)).filter(Boolean).join("\n");
}

// =============================================================================
// 分流规则行编解码器
// =============================================================================

export const RULE_TYPES = [
  { label: "域名后缀 (DOMAIN-SUFFIX)", value: "DOMAIN-SUFFIX" },
  { label: "域名关键字 (DOMAIN-KEYWORD)", value: "DOMAIN-KEYWORD" },
  { label: "完整域名 (DOMAIN)", value: "DOMAIN" },
  { label: "IPv4网段 (IP-CIDR)", value: "IP-CIDR" },
  { label: "IPv6网段 (IP-CIDR6)", value: "IP-CIDR6" },
  { label: "国家代号 (GEOIP)", value: "GEOIP" },
  { label: "源IP网段 (SRC-IP-CIDR)", value: "SRC-IP-CIDR" },
  { label: "目标端口 (DST-PORT)", value: "DST-PORT" },
  { label: "全匹配 (MATCH)", value: "MATCH" },
] as const;

export function parseRuleLine(line: string): { type: string; value: string } {
  const trimmed = (line || "").trim();
  if (!trimmed) return { type: "DOMAIN-KEYWORD", value: "" };
  const firstComma = trimmed.indexOf(",");
  if (firstComma === -1) {
    return { type: "DOMAIN-KEYWORD", value: trimmed };
  }
  const type = trimmed.slice(0, firstComma).trim() || "DOMAIN-KEYWORD";
  const val = trimmed.slice(firstComma + 1).trim();
  return { type, value: val };
}

export function formatRuleLine(type: string, value: string): string {
  return `${type.trim()},${value.trim()}`;
}
