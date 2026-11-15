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

# Mọi git diff dùng --no-renames (rename = xoá + thêm: đổi tên file test đi chỗ khác = xoá test)
# và core.quotePath=false (path non-ASCII không bị quote). Phân loại PATH không phân biệt
# hoa/thường (Windows/macOS); regex nội dung dòng (mục 2) vẫn phân biệt hoa/thường.
gdiff() { git -c core.quotePath=false diff --no-renames "$@"; }

# 1) File test bị xoá
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "${f,,}" in
    */tests/*|tests/*|*_test.rs|*.test.ts|*.test.tsx|*.spec.ts|*.spec.tsx)
      add "test bị xoá: $f" ;;
  esac
done < <(gdiff --name-only --diff-filter=D "$BASE_REF"...HEAD)

# 2) Dòng thêm mới đáng ngờ (chỉ dòng '+', bỏ header '+++')
# Dòng bắt đầu module test (#[cfg(test)]) trong bản HEAD của file .rs; 0 = không có.
# Quy ước Rust: unit test đặt cuối file -> mọi dòng từ đó trở đi là code test.
cfg_test_line() {
  git show "HEAD:$1" 2>/dev/null | grep -nE '^[[:space:]]*#\[cfg\(test\)\]' | head -n1 | cut -d: -f1 || true
}

current=""; newline=0; test_start=0
while IFS= read -r line; do
  if [[ "$line" == "+++ "* ]]; then
    current="${line#+++ b/}"
    test_start=0
    if [[ "$current" == crates/*/src/*.rs ]]; then
      test_start="$(cfg_test_line "$current")"; test_start="${test_start:-0}"
    fi
    continue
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
      if [[ "$current" == crates/*/src/* && "$current" != */tests/* && "$in_test_mod" == false ]]; then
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
done < <(gdiff -U0 "$BASE_REF"...HEAD -- ':(icase)*.rs' ':(icase)*.ts' ':(icase)*.tsx')

# 3) Thay đổi manifest dependency (cần người duyệt — chống hallucinated/typosquat dependency)
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "${f,,}" in
    cargo.toml|*/cargo.toml|package.json|*/package.json)
      add "manifest dependency thay đổi: $f (cần người duyệt dependency mới)" ;;
  esac
done < <(gdiff --name-only --diff-filter=AM "$BASE_REF"...HEAD)

if (( ${#findings[@]} == 0 )); then
  echo "test-integrity: OK"
  exit 0
fi

echo "test-integrity: ${#findings[@]} finding(s):"
for f in "${findings[@]}"; do echo "  - $f"; done

if [[ "$ACK" == "true" ]]; then
  echo "test-integrity: đã có label integrity-ack -> cho qua."
  exit 0
fi
echo "::error::test-integrity có finding. Người review kiểm tra rồi gắn label 'integrity-ack' nếu hợp lệ." >&2
exit 1
