# Pin context cho terminal (CS-10) — yêu cầu bắt buộc

Nguồn: DECISIONS #35 (sửa sau security review 2026-11-13). Reviewer đã kiểm chứng hành vi bằng kubectl v1.37.2 trên fixture tạm. Planner CS-10 phải biến **mọi mục dưới đây** thành frozen interface + acceptance test. Module ghi/xoá overlay nằm ở `crates/k8x-kube/src/kubeconfig/` (Zone A, Claude); bắt buộc chạy security-reviewer trước khi merge.

## Hành vi kubectl đã kiểm (overlay A đứng trước, file user B, `KUBECONFIG="A;B"`)

| Lệnh trong terminal | Ghi vào |
|---|---|
| Đọc `current-context` / `view --minify` | Lấy từ overlay: pin có hiệu lực. Context cùng tên trong overlay **thay cả entry** của B |
| `use-context <x>` | Chỉ overlay |
| `set-credentials <user mới>` | Overlay (credential rơi vào overlay) |
| `set-context <context định nghĩa trong B>`, `set-credentials <user trong B>`, `rename-context` | **File B của user** (B còn bị format lại) |
| `unset current-context` | Pin mất, rơi về context global của B |
| Overlay bị xoá khi shell còn sống | Pin mất; `use-context` sau đó **ghi vào B** |
| `view --raw` | Credential đã merge từ B, giống như khi không có overlay |

⇒ **Pin chỉ là best-effort.** Không bao giờ được hứa trên UI hay trong doc rằng terminal "cô lập" file kubeconfig của user.

## MUST cho spec + test CS-10

1. **Overlay là struct riêng** `{apiVersion, kind, current-context, contexts:[1]}`, serialize bằng `serde_json` (kubeconfig chấp nhận JSON), không bao giờ ghép chuỗi. Type không có field clusters/users/credential.
   - Test: bytes không chứa `clusters`, `users`, `token`, `client-key`, `client-certificate`, `exec`, `auth-provider`, `password`.
2. **Cluster/user/extensions copy nguyên văn** từ context cùng tên trong config gốc đã merge, resolve ở backend. IPC chỉ mang `contextName` + `namespace`; chỉ namespace được khác.
   - Test: context không tồn tại bị từ chối; không có đường nào để đổi cluster hay user.
3. **Validate tên.** Namespace phải là DNS-1123 label ≤ 63 ký tự. Context name chứa ký tự điều khiển hay xuống dòng, hoặc không có trong config, bị từ chối.
   - Test chuỗi injection: `"a\nusers:"`, `"x: y"`, newline unicode.
4. **Thư mục lưu overlay:**
   - Dùng thư mục local per-user của app (Windows: `%LOCALAPPDATA%`, không Roaming; Linux: ưu tiên `XDG_RUNTIME_DIR`; không dùng `/tmp` dùng chung).
   - Quyền 0700, kiểm owner, kiểm bằng `symlink_metadata` (không phải symlink).
   - File tạo bằng `create_new(true)`, mode 0600 đặt ngay lúc open (không chmod sau), tên theo session id, ghi qua handle đó, không mở lại theo path để ghi.
   - Windows: dựa vào ACL kế thừa của profile `%LOCALAPPDATA%` (owner/SYSTEM/Administrators) **và có test kiểm ACL** (DECISIONS #35). Không dùng `unsafe`, không thêm dependency.
5. **Dọn dẹp:**
   - Thư mục con per-instance có lock "còn sống". Sweep lúc khởi động chỉ xoá thư mục của instance đã chết: file thường và `*.lock` (client-go tạo `<file>.lock`), không theo symlink, không đệ quy.
   - Khi session kết thúc, chỉ xoá overlay sau khi cây process của pty đã thoát.
   - Test: file sót lại sau crash bị xoá; overlay của instance khác đang sống vẫn còn.
6. **Biến môi trường `KUBECONFIG`:**
   - Giá trị = `<overlay><sep><danh sách KUBECONFIG của user, hoặc đường dẫn mặc định resolve giống kubeconfig/mod.rs>`. Bỏ trùng, bỏ phần tử rỗng, giữ thứ tự; separator `;` trên Windows, `:` trên Unix; không đặt quote.
   - Chỉ đặt trên env của `CommandBuilder` (pty); **không bao giờ** dùng `std::env::set_var`.
   - Path chứa ký tự separator ⇒ fail closed.
   - Test: env của chính app không đổi; khi user không đặt KUBECONFIG thì có thêm đường dẫn mặc định.
7. **Đọc lại overlay (để phản ánh `use-context` lên UI)** là input không tin cậy: có trần kích thước, chỉ lấy `current-context` + namespace, không log, không đưa users/clusters ra UI/MCP/agent. Thay đổi trong terminal không bao giờ thành state của app hay window, và không đổi pin của agent (#29, #34).
8. **Phát hiện mất pin và hiện lên UI:** overlay bị xoá hoặc bị sửa, `current-context` rỗng, shell WSL ⇒ hiện "pin lost / not applied" (hoặc từ chối mở WSL).
   - Integration test trên kind:
     - `kubectl config current-context` và `view --minify` trong terminal phải bằng pin;
     - `use-context` để file kubeconfig fixture của user **giữ nguyên từng byte**;
     - xoá overlay ⇒ phát hiện được.
9. **Log:** không bao giờ log nội dung overlay; path chỉ ở mức debug; nội dung không vào audit.
10. **Ghi rõ trong spec và UX:**
   - Lệnh `kubectl config` nào vẫn sửa file của user (bảng trên).
   - Tool đã kiểm: kubectl. Tool dự kiến hoạt động: helm, k9s (client-go).
   - Tool chưa kiểm: Python client và các tool khác. kubectx (Go) được cho là từ chối KUBECONFIG nhiều file, tức là fail closed.

## Ngoài phạm vi overlay

- **CS-11 port-forward** gọi kubectl với `--context` / `--namespace`, không dùng overlay. Overlay chỉ dành cho shell tương tác.
- **Backup:** nếu user tự gõ `set-credentials`, credential nằm trong overlay cho tới khi session kết thúc và có thể bị Time Machine/OneDrive chụp lại. Ghi chú điều này trong doc cho user.
