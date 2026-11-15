#!/usr/bin/env bash
# zone-guard — phân loại file thay đổi theo zones.toml và chặn model giá rẻ sửa Zone A.
# Xem docs/vi/DEV-WORKFLOW.md §2, §6.3.
#
# Dùng:
#   bash scripts/ci/zone-guard.sh <base-ref> [head-branch]
#   head-branch mặc định = branch hiện tại. Branch "ai/oc/*" chạm Zone A -> exit 1.
#   Nếu có $GITHUB_OUTPUT: ghi zone_a=true|false, zone_b=true|false.
#   ZONES_FILE (env) để trỏ file zones khác (dùng khi test).
set -euo pipefail

BASE_REF="${1:-origin/main}"
HEAD_BRANCH="${2:-$(git rev-parse --abbrev-ref HEAD)}"
ZONES_FILE="${ZONES_FILE:-zones.toml}"

[[ -f "$ZONES_FILE" ]] || { echo "zone-guard: không tìm thấy $ZONES_FILE" >&2; exit 2; }

# Đọc các pattern trong mảng paths của một section [name].
read_zone() {
  awk -v sec="[$1]" '
    /^[[:space:]]*\[/ { insec = ($1 == sec) }
    insec && /"/ {
      line = $0
      sub(/#.*/, "", line)
      while (match(line, /"[^"]*"/)) {
        print substr(line, RSTART + 1, RLENGTH - 2)
        line = substr(line, RSTART + RLENGTH)
      }
    }
  ' "$ZONES_FILE"
}

mapfile -t ZONE_A < <(read_zone zone_a)
mapfile -t ZONE_B < <(read_zone zone_b)

# File thay đổi so với merge-base (bao gồm file bị xoá/đổi tên).
# --no-renames: rename = xoá + thêm -> path NGUỒN cũng được phân loại (git mv một file
# Zone A sang path Zone C không lọt).
# --raw -z: path THÔ (không C-quote: ", \, TAB, ký tự điều khiển phân loại như mọi ký tự khác)
# kèm mode cũ/mới (symlink 120000 / gitlink 160000 -> luôn Zone A).
# Ghi ra file tạm: git lỗi (base-ref sai...) -> set -e dừng script (fail closed), không còn
# "0 file thay đổi".
RAW_FILE="$(mktemp)"
trap 'rm -f "$RAW_FILE"' EXIT
git diff --no-renames --raw -z --no-abbrev --ignore-submodules=none "$BASE_REF"...HEAD > "$RAW_FILE"
mapfile -d '' -t RAW < "$RAW_FILE"

CHANGED=(); SPECIAL=()
for (( i = 0; i < ${#RAW[@]}; i += 2 )); do
  meta="${RAW[i]}"
  if [[ "$meta" != :* ]] || (( i + 1 >= ${#RAW[@]} )); then
    echo "zone-guard: không parse được output git diff --raw -z (record $i)" >&2
    exit 2
  fi
  read -r old_mode new_mode _ <<< "${meta#:}"
  f="${RAW[i + 1]}"
  CHANGED+=("$f")
  case "$old_mode $new_mode" in
    *120000*|*160000*) SPECIAL+=("$f") ;;
  esac
done

is_special() {
  local s
  for s in "${SPECIAL[@]}"; do [[ "$s" == "$1" ]] && return 0; done
  return 1
}

# So khớp KHÔNG phân biệt hoa/thường (Windows/macOS: .CARGO/ == .cargo/,
# TAURI.WINDOWS.CONF.JSON == tauri.windows.conf.json).
match_any() {
  local f="${1,,}"; shift
  local pat
  for pat in "$@"; do
    pat="${pat,,}"
    # shellcheck disable=SC2053  # cố ý không quote $pat để glob hoạt động
    [[ "$f" == $pat ]] && return 0
  done
  return 1
}

# Zone A khi: symlink/gitlink (bất kỳ đâu), hoặc path khớp glob Zone A, hoặc "path/" khớp
# (symlink/file tên trùng thư mục Zone A, vd `.cargo` -> `.cargo/*`).
hit_a=(); hit_b=()
for f in "${CHANGED[@]}"; do
  [[ -z "$f" ]] && continue
  if is_special "$f" || match_any "$f" "${ZONE_A[@]}" || match_any "$f/" "${ZONE_A[@]}"; then
    hit_a+=("$f")
  elif match_any "$f" "${ZONE_B[@]}" || match_any "$f/" "${ZONE_B[@]}"; then
    hit_b+=("$f")
  fi
done

za=false; zb=false
(( ${#hit_a[@]} )) && za=true
(( ${#hit_b[@]} )) && zb=true

echo "zone-guard: branch=$HEAD_BRANCH base=$BASE_REF changed=${#CHANGED[@]} zoneA=${#hit_a[@]} zoneB=${#hit_b[@]}"
# In ra log: escape xuống dòng (\n, \r) để tên file không tạo dòng log mới (vd "::error::"
# của GitHub Actions). Phân loại vẫn dùng giá trị thô.
show() { local s="${1//$'\n'/\\n}"; printf '%s' "${s//$'\r'/\\r}"; }

for f in "${hit_a[@]}"; do echo "  [A] $(show "$f")"; done
for f in "${hit_b[@]}"; do echo "  [B] $(show "$f")"; done

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  { echo "zone_a=$za"; echo "zone_b=$zb"; } >> "$GITHUB_OUTPUT"
fi

if [[ "${HEAD_BRANCH,,}" == ai/oc/* && "$za" == true ]]; then
  echo "::error::Branch $HEAD_BRANCH (implementer model giá rẻ) không được sửa Zone A. Chuyển task cho Claude/người (DEV-WORKFLOW §2)." >&2
  exit 1
fi
