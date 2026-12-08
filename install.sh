#!/usr/bin/env bash
# SearchAgent 一键安装（开发态：pnpm link --global）。
# 前提：node>=24、corepack 可用。安装后任意目录可执行 `searchagent`。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> 检查 node"
if ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 node，请先安装 Node.js >= 24。" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "${NODE_MAJOR}" -lt 24 ]; then
  echo "错误：需要 Node.js >= 24，当前为 $(node -v)。" >&2
  exit 1
fi

echo "==> 检查 pnpm"
if ! command -v pnpm >/dev/null 2>&1; then
  if command -v corepack >/dev/null 2>&1; then
    echo "    未找到 pnpm，尝试用 corepack 提供……"
    corepack enable >/dev/null 2>&1 || true
    corepack prepare pnpm@12.26.0 --activate
  else
    echo "错误：未找到 pnpm 且无 corepack。请先安装 pnpm 或 Node 自带的 corepack。" >&2
    exit 1
  fi
fi

echo "==> 检查 PNPM_HOME / 全局 bin 目录"
# 确保 PNPM_HOME 与该目录下的 bin 同时在 PATH 中（pnpm 12 的全局 bin 是
# $PNPM_HOME/bin）。若 shell 是 Bash 且未在非交互下加载 .bashrc，需要把配置
# 同时写入 ~/.profile，才能在 `bash -lc`（SSH 验收常见形态）里生效。
export PNPM_HOME="${PNPM_HOME:-$HOME/.local/share/pnpm}"
case ":$PATH:" in
  *":$PNPM_HOME/bin:"*) ;;
  *) export PATH="$PNPM_HOME/bin:$PATH" ;;
esac
write_block() {
  local f="$1"
  [ -f "$f" ] || touch "$f"
  if ! grep -q 'SearchAgent PNPM_HOME' "$f"; then
    {
      printf '\n# SearchAgent PNPM_HOME\n'
      printf 'export PNPM_HOME="${PNPM_HOME:-$HOME/.local/share/pnpm}"\n'
      printf 'case ":$PATH:" in *":$PNPM_HOME/bin:"*) ;; *) export PATH="$PNPM_HOME/bin:$PATH" ;; esac\n'
    } >> "$f"
  fi
}
write_block "${HOME}/.bashrc"
write_block "${HOME}/.profile"
echo "    PNPM_HOME=$PNPM_HOME；全局 bin=$PNPM_HOME/bin（已确保在 PATH，且写入 .bashrc/.profile）"

echo "==> pnpm install（仓库根）"
( cd "${ROOT}" && pnpm install )

echo "==> 全局安装（pnpm add -g .）"
# pnpm 12 的 `pnpm link` 已无 --global/-g；等价且可用的全局链接是 `pnpm add -g .`
# （把本地包以 link: 方式装进全局）。偏差已在本轮申报中列明。
( cd "${ROOT}" && pnpm add -g . )

echo "==> 验证 searchagent 是否在 PATH"
if command -v searchagent >/dev/null 2>&1; then
  echo "✅ 安装成功：$(command -v searchagent)。任意目录运行：searchagent"
else
  echo "⚠ searchagent 不在当前 PATH。请把 ${PNPM_HOME}/bin 加入 PATH，例如在 ~/.bashrc 与 ~/.profile 添加：" >&2
  echo "    export PNPM_HOME=\"\${PNPM_HOME:-\$HOME/.local/share/pnpm}\"" >&2
  echo "    export PATH=\"\$PNPM_HOME/bin:\$PATH\"" >&2
  echo "  然后 source ~/.bashrc 或重开终端，再运行 searchagent。" >&2
  exit 1
fi
