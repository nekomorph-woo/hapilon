#!/bin/sh
# orca-pi.sh — 让 Orca（stablyai/orca）把 hapi 当 pi 用，hapi 本身不改
#
# 用法：
#   scripts/orca-pi.sh install [--hapi <hapi 或 hapilon 的 dist/cli.js>] [--dest <路径>]
#       认出 hapi、内核 pi 和数据目录，把自己装到 ~/.orca/orca-pi，然后跑一遍自检
#   ~/.orca/orca-pi --self-check
#       检查版本门、RPC 握手、托管扩展同步三项
#   Orca → 设置 → Agents → Pi → Command 填 ~/.orca/orca-pi 的绝对路径
#
# 为什么要这层壳：
#   1. Orca 每次启动前跑 `<Command> --version` 并要求 ≥ 0.84.0，hapi 报的是 hapilon 自己的
#      版本号（0.21.x），会被拒绝 → 这里转给内核 pi。
#   2. Orca 把状态/预填扩展装进它以为的 PI_CODING_AGENT_DIR/extensions，而 hapi 会把该目录改成
#      $HAPILON_HOME/agent → 启动前把 orca-*.ts 搬过去。
set -eu

usage() { sed -n '4,9p' "$0" | sed 's/^# \{0,1\}//'; }
die() { printf 'orca-pi: %s\n' "$*" >&2; exit 1; }
expand_home() {
  case $1 in
    "~") printf '%s\n' "$HOME" ;;
    "~/"*) printf '%s\n' "$HOME/${1#\~/}" ;;
    *) printf '%s\n' "$1" ;;
  esac
}
# 逐级跟完符号链接（macOS 旧版本的 readlink 没有 -f）
resolve_link() {
  p=$1
  while [ -L "$p" ]; do
    t=$(readlink "$p")
    case $t in /*) p=$t ;; *) p=$(dirname "$p")/$t ;; esac
  done
  printf '%s\n' "$p"
}
absolute() {
  case $1 in
    /*) resolve_link "$1" ;;
    *) resolve_link "$PWD/$1" ;;
  esac
}
# 全局安装时内核 pi 可能被 npm 提到 hapilon 的上一层，所以向上找；与 hapi 的 findPiCli 同一逻辑
find_pi_root() {
  d=$1
  while :; do
    if [ -f "$d/node_modules/@earendil-works/pi-coding-agent/package.json" ]; then
      printf '%s\n' "$d/node_modules/@earendil-works/pi-coding-agent"
      return 0
    fi
    [ "$d" = "/" ] && return 1
    d=$(dirname "$d")
  done
}

load_conf() {
  self=$(absolute "$0")
  conf=$(dirname "$self")/orca-pi.conf
  # shellcheck disable=SC1090
  [ -f "$conf" ] || die "找不到配置 ${conf}，先运行：${self} install"
  . "$conf"
}

install() {
  self=$(absolute "$0")
  hapi_cmd=${HAPI_BIN:-$(command -v hapi 2>/dev/null || true)}
  dest=$HOME/.orca/orca-pi
  while [ $# -gt 0 ]; do
    case $1 in
      --hapi) hapi_cmd=$2; shift 2 ;;
      --dest) dest=$2; shift 2 ;;
      *) die "未知参数 $1" ;;
    esac
  done
  [ -n "$hapi_cmd" ] || die "PATH 里找不到 hapi，用 --hapi 指向 hapi 或 hapilon 的 dist/cli.js"
  real=$(resolve_link "$hapi_cmd")
  [ -f "$real" ] || die "不是文件：$real"

  node_bin=${NODE_BIN:-$(command -v node 2>/dev/null || true)}
  hapi_home=${HAPILON_HOME:-}
  if head -n 1 "$real" | grep -q node; then
    # npm bin 直链到 dist/cli.js
    hapi_cli=$real
  else
    # 壳脚本（setup-herdr 生成的启动器就是这种）：入口、数据目录、node 都写在里面
    hapi_cli=$(sed -n 's/.*"\([^"]*\/dist\/cli\.js\)".*/\1/p' "$real" | head -n 1)
    [ -n "$hapi_home" ] || hapi_home=$(sed -n 's/.*HAPILON_HOME="\([^"]*\)".*/\1/p' "$real" | head -n 1)
    wrapper_node=$(sed -n 's/.*exec "\([^"]*\/node\)".*/\1/p' "$real" | head -n 1)
    [ -z "$wrapper_node" ] || node_bin=$wrapper_node
  fi
  [ -n "$hapi_cli" ] || die "从 $real 认不出 hapilon 入口，用 --hapi 指向 hapilon 的 dist/cli.js"
  [ -f "$hapi_cli" ] || die "hapilon 入口不存在：$hapi_cli"
  [ -n "$hapi_home" ] || hapi_home=$HOME/.hapilon
  hapi_home=$(expand_home "$hapi_home")
  [ -x "$node_bin" ] || die "找不到可执行的 node，用 NODE_BIN=<路径> 指定"
  pi_root=$(find_pi_root "$(dirname "$(dirname "$hapi_cli")")") \
    || die "在 hapilon 包根附近找不到 @earendil-works/pi-coding-agent"
  # 入口以内核 pi 自己的 package.json 为准（dist/bundle/cli.js 与 dist/cli.js 各版本不同）
  pi_cli="$pi_root/$("$node_bin" -e '
    const p = JSON.parse(require("fs").readFileSync(process.argv[1] + "/package.json", "utf8"));
    console.log(typeof p.bin === "string" ? p.bin : (p.bin.pi || Object.values(p.bin)[0]));
  ' "$pi_root")"
  [ -f "$pi_cli" ] || die "内核 pi 入口不存在：$pi_cli"

  for v in "$node_bin" "$hapi_cli" "$hapi_home" "$pi_cli"; do
    case $v in *"'"*) die "路径含单引号，无法写入配置：$v" ;; esac
  done
  mkdir -p "$(dirname "$dest")"
  cp -f "$self" "$dest"
  chmod +x "$dest"
  {
    printf "NODE='%s'\n" "$node_bin"
    printf "HAPILON_CLI='%s'\n" "$hapi_cli"
    printf "HAPILON_HOME='%s'\n" "$hapi_home"
    printf "PI_CLI='%s'\n" "$pi_cli"
  } >"$(dirname "$dest")/orca-pi.conf"
  printf '已安装 %s（配置 %s）\n' "$dest" "$(dirname "$dest")/orca-pi.conf"
  "$dest" --self-check
}

self_check() {
  load_conf
  self=$(absolute "$0")
  fail=0
  ok() { printf '  ✔ %s\n' "$1"; }
  bad() { printf '  ✘ %s\n' "$1"; fail=1; }

  printf '配置：\n    node       %s\n    hapi 入口  %s\n    内核 pi    %s\n    数据目录   %s\n' \
    "$NODE" "$HAPILON_CLI" "$PI_CLI" "$HAPILON_HOME"
  for p in "$NODE" "$HAPILON_CLI" "$PI_CLI"; do
    if [ -e "$p" ]; then ok "存在 $p"; else bad "缺失 $p"; fi
  done

  # Orca 的版本门：rpc-launch-resolution.ts PI_RPC_MINIMUM_VERSIONS = 0.84.0，只读模式另要 1.0.4
  ver=$("$self" --version 2>/dev/null | tr -d '[:space:]' || true)
  case $ver in
    [0-9]*.[0-9]*.[0-9]*) ok "版本门：--version 报 pi $ver" ;;
    *) bad "版本门：--version 没报出 pi 的版本号（得到：${ver}）" ;;
  esac
  if awk -v a="$ver" 'BEGIN { split(a, x, "."); split("1.0.4", y, ".")
      for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 1; if (x[i] + 0 > y[i] + 0) exit 0 } exit 0 }'; then
    ok "只读查看模式（Orca 要求 ≥ 1.0.4）可用"
  else
    printf '  ⚠ pi %s 低于 1.0.4，Orca 的只读查看模式会被拒绝\n' "$ver"
  fi

  # 模拟 Orca：账户目录里放一个 orca-*.ts，经壳启动一次 RPC，验证它被搬进 hapi 的 agent 目录并被 pi 加载
  tmp=$(mktemp -d)
  dest=$HAPILON_HOME/agent/extensions
  mkdir -p "$tmp/extensions"
  printf '%s\n' 'export default function (pi) {' \
    '  pi.on("session_start", async (_event, ctx) => { ctx.ui.notify("orca-pi-self-check-extension-loaded", "info") })' \
    '}' >"$tmp/extensions/orca-selfcheck.ts"
  err=$tmp/stderr
  out=$(printf '%s\n' '{"type":"get_state","id":"orca-pi-self-check"}' \
    | PI_CODING_AGENT_DIR="$tmp" perl -e 'alarm shift; exec @ARGV' 90 "$self" --mode rpc --no-session 2>"$err" || true)
  case $out in
    *'"command":"get_state"'*) ok "RPC 握手：hapi --mode rpc 按 pi 协议回答了 get_state" ;;
    *) bad "RPC 握手失败，stderr：$(head -n 5 "$err" | tr '\n' ' ')" ;;
  esac
  if [ -f "$dest/orca-selfcheck.ts" ]; then
    case $out in
      *orca-pi-self-check-extension-loaded*) ok "托管扩展同步：orca-*.ts 已搬进 $dest 并被 pi 加载" ;;
      *) bad "扩展已搬进 $dest 但 pi 没加载，stderr：$(head -n 5 "$err" | tr '\n' ' ')" ;;
    esac
  else
    bad "托管扩展没有同步到 $dest"
  fi
  rm -f "$dest/orca-selfcheck.ts"
  rmdir "$dest" 2>/dev/null || true
  rm -rf "$tmp"

  if [ "$fail" -eq 0 ]; then
    printf '自检通过。Orca → 设置 → Agents → Pi → Command 填：%s\n' "$self"
  else
    printf '自检未通过。\n' >&2
    exit 1
  fi
}

case "${1:-}" in
  install) shift; install "$@" ;;
  --self-check) self_check ;;
  -h|--help) usage ;;
  *)
    load_conf
    for a in "$@"; do
      if [ "$a" = "--version" ]; then exec "$NODE" "$PI_CLI" --version; fi
    done
    src=${PI_CODING_AGENT_DIR:-}
    if [ -n "$src" ] && [ -d "$src/extensions" ]; then
      dest=$HAPILON_HOME/agent/extensions
      mkdir -p "$dest"
      for f in "$src"/extensions/orca-*.ts; do
        if [ -f "$f" ]; then cp -f "$f" "$dest/"; fi
      done
    fi
    export HAPILON_HOME
    exec "$NODE" "$HAPILON_CLI" "$@"
    ;;
esac
