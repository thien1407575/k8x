#!/usr/bin/env bash
# test-integrity — phát hiện thay đổi "làm cho CI xanh bằng cách gian lận" hoặc cần người xác nhận.
# Xem docs/vi/DEV-WORKFLOW.md §3.3, §6.3.
#
# Dùng: bash scripts/ci/test-integrity.sh <base-ref>
#   Có finding -> exit 1, trừ khi INTEGRITY_ACK=true (PR có label "integrity-ack" do người gắn).
set -euo pipefail

BASE_REF="${1:-origin/main}"
ACK="${INTEGRITY_ACK:-false}"
findings=()

add() { findings+=("$1"); }

# Mọi git diff dùng --no-renames (rename = xoá + thêm: đổi tên file test đi chỗ khác = xoá test).
# Danh sách path đọc bằng -z (path thô, không C-quote). Phân loại PATH không phân biệt
# hoa/thường (Windows/macOS); regex nội dung dòng (mục 2) vẫn phân biệt hoa/thường.
# Output git ghi ra file tạm: git lỗi (base-ref sai...) -> set -e dừng script (fail closed).
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
gdiff() { git -c core.quotePath=false diff --no-renames "$@"; }

# 1) File test bị xoá
gdiff --ignore-submodules=none --name-only -z --diff-filter=D "$BASE_REF"...HEAD > "$TMP_DIR/deleted"
while IFS= read -r -d '' f; do
  [[ -z "$f" ]] && continue
  case "${f,,}" in
    */tests/*|tests/*|*_test.rs|*.test.ts|*.test.tsx|*.spec.ts|*.spec.tsx)
      add "test bị xoá: $f" ;;
  esac
done < "$TMP_DIR/deleted"

# 2) Dòng thêm mới đáng ngờ (chỉ dòng '+', bỏ header '+++')
# Diff luôn ở dạng text thô, bất kể cấu hình/attribute:
#   --text            .gitattributes -diff/binary, byte NUL không biến file thành "binary"
#   --no-textconv     driver textconv (diff.<x>.textconv) không viết lại nội dung
#   --no-ext-diff     GIT_EXTERNAL_DIFF / diff.external không thay output
#   --src/dst-prefix  diff.noprefix / diff.mnemonicPrefix không đổi tiền tố a/ b/
# Dòng bắt đầu module test (#[cfg(test)]) trong bản HEAD của file .rs; 0 = không có.
# Quy ước Rust: unit test đặt cuối file -> mọi dòng từ đó trở đi là code test.
cfg_test_line() {
  git show "HEAD:$1" 2>/dev/null | grep -anE '^[[:space:]]*#\[cfg\(test\)\]' | head -n1 | cut -d: -f1 || true
}

gdiff --text --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ -U0 \
  "$BASE_REF"...HEAD -- ':(icase)*.rs' ':(icase)*.ts' ':(icase)*.tsx' > "$TMP_DIR/patch"

current=""; newline=0; test_start=0; in_header=false
while IFS= read -r line; do
  # Header của một file: từ "diff --git" tới hunk "@@" đầu tiên. Chỉ trong khối này
  # "+++ " mới là header (dòng code thêm vào bắt đầu bằng "++ " không bị hiểu nhầm).
  if [[ "$line" == "diff --git "* ]]; then
    in_header=true; current=""; test_start=0
    continue
  fi
  if [[ "$in_header" == true ]]; then
    if [[ "$line" == "+++ "* ]]; then
      hdr="${line#+++ }"
      hdr="${hdr%$'\t'}"   # git thêm TAB cuối khi tên file có dấu cách
      if [[ "$hdr" == /dev/null ]]; then
        current=""
      elif [[ "$hdr" == b/* ]]; then
        current="${hdr#b/}"
      else
        # Path bị C-quote ("b/...") hoặc dạng lạ: không đoán, báo (fail closed).
        add "diff header không parse được (fail closed): $hdr"
        current=""
      fi
      test_start=0
      if [[ "${current,,}" == crates/*/src/*.rs ]]; then
        test_start="$(cfg_test_line "$current")"; test_start="${test_start:-0}"
      fi
      continue
    fi
    [[ "$line" == @@* ]] || continue
    in_header=false
  fi
  # Hunk header: @@ -a[,b] +c[,d] @@ -> dòng '+' kế tiếp có số dòng mới = c
  if [[ "$line" =~ ^@@\ -[0-9]+(,[0-9]+)?\ \+([0-9]+) ]]; then
    newline="${BASH_REMATCH[2]}"
    continue
  fi
  [[ "$line" == +* ]] || continue
  added="${line:1}"
  lineno="$newline"; newline=$((newline + 1))

  case "${current,,}" in
    *.rs)
      [[ "$added" =~ \#\[ignore ]] && add "$current: thêm #[ignore] -> $added"
      [[ "$added" =~ \#!?\[allow\( ]] && add "$current: thêm #[allow(...)] -> $added"
      [[ "$added" =~ (^|[^_[:alnum:]])unsafe([^_[:alnum:]]|$) ]] && add "$current: thêm unsafe -> $added"
      # unwrap/expect chỉ tính ở code production (src/), không tính tests/benches/examples
      # và không tính phần sau #[cfg(test)] (module unit test cuối file).
      in_test_mod=false
      (( test_start > 0 && lineno >= test_start )) && in_test_mod=true
      if [[ "${current,,}" == crates/*/src/* && "${current,,}" != */tests/* && "$in_test_mod" == false ]]; then
        if [[ "$added" =~ \.unwrap\(\) || "$added" =~ \.expect\( ]]; then
          add "$current: thêm unwrap/expect ở production path -> $added"
        fi
      fi
      ;;
    *.ts|*.tsx)
      if [[ "$added" =~ (it|test|describe)\.skip\( || "$added" =~ (^|[^[:alnum:]])x(it|describe)\( ]]; then
        add "$current: thêm test skip -> $added"
      fi
      [[ "$added" =~ eslint-disable ]] && add "$current: thêm eslint-disable -> $added"
      [[ "$added" =~ dangerouslySetInnerHTML ]] && add "$current: thêm dangerouslySetInnerHTML -> $added"
      ;;
  esac
done < "$TMP_DIR/patch"

# 3) Thay đổi manifest dependency (cần người duyệt — chống hallucinated/typosquat dependency)
gdiff --ignore-submodules=none --name-only -z --diff-filter=AM "$BASE_REF"...HEAD > "$TMP_DIR/manifests"
while IFS= read -r -d '' f; do
  [[ -z "$f" ]] && continue
  case "${f,,}" in
    cargo.toml|*/cargo.toml|package.json|*/package.json)
      add "manifest dependency thay đổi: $f (cần người duyệt dependency mới)" ;;
  esac
done < "$TMP_DIR/manifests"

if (( ${#findings[@]} == 0 )); then
  echo "test-integrity: OK"
  exit 0
fi

echo "test-integrity: ${#findings[@]} finding(s):"
# In ra log: escape xuống dòng (\n, \r) để tên file không tạo dòng log mới (vd "::error::"
# của GitHub Actions). Phân loại vẫn dùng giá trị thô.
show() { local s="${1//$'\n'/\\n}"; printf '%s' "${s//$'\r'/\\r}"; }

for f in "${findings[@]}"; do echo "  - $(show "$f")"; done

if [[ "$ACK" == "true" ]]; then
  echo "test-integrity: đã có label integrity-ack -> cho qua."
  exit 0
fi
echo "::error::test-integrity có finding. Người review kiểm tra rồi gắn label 'integrity-ack' nếu hợp lệ." >&2
exit 1
