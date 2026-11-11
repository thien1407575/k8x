# Nghiên cứu: Thói quen sử dụng của người dùng mục tiêu (UX-R1)

> **Trạng thái:** Draft v0.1 — chờ Claude review · **Ngày:** 2026-11-11 · **Change:** `openspec/changes/ux-r1-user-habits-research/`
> **Phương pháp:** desk research, chỉ nguồn công khai (survey, issue tracker, forum, README/blog vendor). Agent **không** liên hệ người dùng thật. Phần "người dùng thật làm gì" cần kiểm chứng bằng bộ công cụ §6.
> **Phạm vi:** con người và thói quen làm việc. Framework/thư viện UI đã có ở [`ui-ux.md`](./ui-ux.md), doc này không nhắc lại.
> **Feed vào:** bản sửa [`ui-shell.md`](../design/ui-shell.md) (approval chờ UX-R1), demo v0.4 ([`k8x-ui-demo.html`](../design/k8x-ui-demo.html)), `ui-ux.md` per-change từ CS-05+.

**Quy ước trích dẫn**

- Mỗi khẳng định có link inline, hoặc nhãn **`assumption`** nếu là suy luận chưa có nguồn.
- Danh sách cuối doc gắn trạng thái cho từng nguồn:
  - **read**: đã đọc nội dung.
  - **meta**: chỉ có tiêu đề + số reaction/comment, lấy qua GitHub search API ngày 2026-11-11. Chỉ dùng làm *tín hiệu nhu cầu*, không gán nội dung cho nó.
  - **snippet**: chỉ có đoạn trích từ kết quả tìm kiếm.
- Số liệu từ survey của vendor (Komodor, Spectro Cloud) được ghi rõ là *vendor survey*.

---

## 1. Personas

Bốn persona này dựng từ PLAN §1.4 và các nguồn bên dưới. Những chỗ đánh dấu `assumption` là ước đoán, chưa có nguồn.

### P-SRE: DevOps/SRE trực on-call

- **Bối cảnh:** vận hành nhiều cluster prod/staging và trực incident.
  - Theo một vendor survey, hơn một nửa tổ chức chạy >20 cluster và 1/5 tổ chức vượt 100 cluster ([Spectro Cloud 2025 qua VMblog](https://vmblog.com/prediction/kubernetes-in-2026-ai-gravity-edge-sprawl-and-the-return-of-confident-scale/), snippet).
  - Komodor (vendor survey) ước tính doanh nghiệp mất khoảng 34 ngày công/năm cho troubleshooting, và 79% outage prod bắt nguồn từ thay đổi hệ thống ([Komodor 2025](https://komodor.com/resources/Komodor-Enterprise-Kubernetes-Survey-2025), snippet).
- **Môi trường:** macOS/Linux, terminal + tmux (`assumption` về OS). k9s mở cả ngày trong một terminal riêng hoặc tmux ([HN 23364208](https://news.ycombinator.com/item?id=23364208), [HN 36781077](https://news.ycombinator.com/item?id=36781077)).
- **Quyền:** cluster-admin hoặc gần tương đương trên prod.
- **Kỹ năng:** cao. Đã có muscle memory với kubectl alias và k9s; tự alias `k9s --readonly` "để bảo vệ khỏi chính mình" ([HN 23364208](https://news.ycombinator.com/item?id=23364208)).
- **Mục tiêu:**
  - Tìm ra pod hỏng nhanh, đọc logs/events, rollback/restart.
  - Không bao giờ thao tác nhầm cluster.

### P-PLAT: Platform engineer

- **Bối cảnh:** xây nền tảng nội bộ (CRD/operator, RBAC, Helm/GitOps, nâng version), quản lý nhiều cluster theo môi trường/region (`assumption`).
- **Thói quen:** đổi thay đổi chủ yếu qua GitOps/repo cấu hình chứ không sửa trực tiếp trên cluster. Ví dụ có người dùng muốn agent chỉ *đề xuất* config để commit vào repo ArgoCD ([kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628)).
- **Nhu cầu:**
  - Xem nhiều loại resource cùng lúc, kể cả CRD kèm status ([k9s#771](https://github.com/derailed/k9s/issues/771)).
  - So sánh các cluster với nhau ([Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/)).
- **Môi trường:** dùng kubectl + k9s + GitOps; GUI dùng chủ yếu để khám phá (`assumption`).

### P-DEV: Backend dev dùng K8s hằng ngày

- **Bối cảnh:** khoảng 30,1% professional developers dùng Kubernetes ([SO Survey 2025 – Technology](https://survey.stackoverflow.co/2025/technology/)).
  - Thường làm việc với 1–3 cluster dev/staging, quyền giới hạn theo namespace (`assumption`).
  - Thực tế có người dùng không được phép *list* namespaces ([kubectx#83](https://github.com/ahmetb/kubectx/issues/83), meta: 31 reactions).
- **Hành vi:**
  - Dùng GUI để khám phá cluster có hàng trăm pod "dễ hơn kubectl nhiều" ([HN 23364208](https://news.ycombinator.com/item?id=23364208)).
  - Gõ tên resource/label trên kubectl là "phiền" kể cả với người gõ nhanh ([HN 36781077](https://news.ycombinator.com/item?id=36781077)).
- **Môi trường:** tỉ lệ Windows cao hơn persona SRE (`assumption`; [Lens#179](https://github.com/lensapp/lens/issues/179) WSL terminal, meta: 67 reactions, là một tín hiệu).
- **Mục tiêu:** xem logs, exec, port-forward vào service đang dev, đọc event khi deploy fail.

### P-AGENT: Người cấp "đôi tay" cho AI agent

- **Bối cảnh:**
  - 30,9% developer dùng AI agent ở chỗ làm.
  - 75,8% *không định* dùng AI cho deployment & monitoring.
  - 45,7% không tin độ chính xác của output AI; 66% khó chịu với output "gần đúng nhưng không hẳn".
  - Nguồn cho cả 4 số: [SO Survey 2025 – AI](https://survey.stackoverflow.co/2025/ai).
- **Kỳ vọng an toàn:**
  - Chế độ "suggest-only", không để AI đụng vào cluster ([kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628)).
  - MCP server read-only + chặn Secret. Chính nhà cung cấp ghi rằng guardrail chỉ là "best-effort" và RBAC mới là kiểm soát thật ([kubernetes-mcp-server](https://github.com/containers/kubernetes-mcp-server)).
- **Môi trường:** Claude Desktop/Cursor/Zed + MCP; bên trong app dùng chat (P3).

---

## 2. Ma trận tần suất top task

> **Cảnh báo:** không nguồn công khai nào đo tần suất theo persona. **Mọi ô tần suất đều là `assumption`.**
> - Cột *Bằng chứng* chỉ nêu cái chứng minh task đó *quan trọng hoặc được yêu cầu nhiều*, không chứng minh tần suất.
> - Mỗi ô được kiểm chứng bằng câu hỏi ghi ở cột *Validate* (§6).
>
> **Ký hiệu:** **D** = hằng ngày · **W** = hằng tuần · **I** = chủ yếu khi incident · **R** = hiếm · — = không áp dụng.

| # | Task | SRE | PLAT | DEV | AGENT | Bằng chứng (tầm quan trọng) | Validate |
|---|---|---|---|---|---|---|---|
| T1 | Xem list pod/workload + lọc theo tên/label | D | D | D | D (qua tool) | flow `/myservice → l → /Exception` ([HN 23364208](https://news.ycombinator.com/item?id=23364208)); `/` filter, `-l` ([k9s README](https://github.com/derailed/k9s)) | Q3, S2 |
| T2 | Đọc logs 1 pod (follow, search) | D + I | W | D | D | [k9s#1228](https://github.com/derailed/k9s/issues/1228) (83 reactions); [Lens#6823](https://github.com/lensapp/lens/issues/6823) mất nút Logs/Shell (meta, 97 comments) | Q5, S2 |
| T3 | Logs gộp nhiều pod (workload/label) | I | W | W | W | [stern](https://github.com/stern/stern); [Freelens#687](https://github.com/freelensapp/freelens/issues/687); [k9s#827](https://github.com/derailed/k9s/issues/827) (meta, 62); [HN 43863418](https://news.ycombinator.com/item?id=43863418) | Q5, S3 |
| T4 | Describe + events | D + I | W | D | D | >60% thời gian quản lý cluster dành cho troubleshooting (vendor, [Komodor](https://komodor.com/resources/Komodor-Enterprise-Kubernetes-Survey-2025), snippet) | Q6 |
| T5 | Đổi cluster context | D | D | W | W | [kubectx#12](https://github.com/ahmetb/kubectx/issues/12) (125); [kubie](https://github.com/sbstp/kubie); [HN 23364208](https://news.ycombinator.com/item?id=23364208) | Q2, S4 |
| T6 | Đổi namespace | D | D | D | D | `:ns`, `w` ([k9s README](https://github.com/derailed/k9s)); [k9s#1679](https://github.com/derailed/k9s/issues/1679) (meta, 59) | Q2 |
| T7 | Exec shell vào pod | W + I | W | D | R | `s` shell ([k9s README](https://github.com/derailed/k9s)); [Headlamp#2353](https://github.com/kubernetes-sigs/headlamp/issues/2353) built-in terminal (meta, 24) | Q7 |
| T8 | Port-forward | W | W | D | R | "logs + port-forward vài phím" ([HN 23364208](https://news.ycombinator.com/item?id=23364208)) | Q7 |
| T9 | Xem/sửa/apply YAML | W | D (qua Git) | W | W (đề xuất) | sửa manifest trong k9s "không thẳng như mong muốn" ([HN 36781077](https://news.ycombinator.com/item?id=36781077)); GitOps ([kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628)) | Q8 |
| T10 | Restart/scale/rollback | I | W | W | — | `assumption` | Q6, S5 |
| T11 | Delete pod (kill để restart) | I | W | W | — | `ctrl-d` (confirm) / `ctrl-k` (không dialog) ([k9s README](https://github.com/derailed/k9s)) | Q9 |
| T12 | Xem/decode Secret, ConfigMap | W | W | W | — (nên chặn) | [k9s#1017](https://github.com/derailed/k9s/issues/1017) sửa secret không lo base64 (meta, 45) | Q10 |
| T13 | Duyệt CRD + status | W | D | R | W | [k9s#771](https://github.com/derailed/k9s/issues/771) (161) | Q3 |
| T14 | So sánh/xem nhiều cluster cùng lúc | W | W | R | R | [Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/); [stern#246](https://github.com/stern/stern/issues/246) (meta, 11); [Aptakube](https://github.com/aptakube/aptakube) (snippet) | Q4 |
| T15 | Copy file vào/ra pod | R | R | W | — | [Lens#1369](https://github.com/lensapp/lens/issues/1369) (meta, 98); [k9s#658](https://github.com/derailed/k9s/issues/658) (meta, 84) | S3 |
| T16 | Hỏi AI giải thích/chẩn đoán | W? | W? | W? | D | 47,1% dùng AI tools hằng ngày ([SO 2025 AI](https://survey.stackoverflow.co/2025/ai)), nhưng với vận hành thì thận trọng (75,8%) | Q11, S6 |

### 2.1 Xác nhận từ maintainer (2026-11-11) — dữ liệu thật, thay `assumption`

Maintainer (người dùng mục tiêu, nhóm SRE/PLAT) xác nhận:

| Mức | Task | Ánh xạ | Hệ quả |
|---|---|---|---|
| **Làm nhiều nhất** | Xem logs | T2 (+T3) | T2 = **D** đã xác nhận → CS-15 (logs viewer) lên **P1 sớm**, ngay sau CS-06 |
| **Làm nhiều nhất** | Kiểm tra trạng thái pod / resource | T1, T4 | T1/T4 = **D** đã xác nhận → bảng live (CS-06) + describe/events (CS-08) giữ ưu tiên đầu |
| **Làm nhiều nhất** | Filter, lọc và tìm kiếm resource | T1 | **D** đã xác nhận → UXR-4 (`/` filter) + tìm kiếm resource toàn cục là P0 |
| **Làm thường xuyên** | Exec vào pod | T7 | ≥ **W** đã xác nhận → CS-10 giữ P1 |
| **Làm thường xuyên** | Port-forward | T8 | ≥ **W** đã xác nhận → CS-11 giữ P1 |
| **Pain point** | Tìm resource **CRD** | T13 | Nâng T13 từ W/R lên **pain point đã xác nhận** → **UXR-26** (dưới) |

**UXR-26 (P0, mới):** *Tìm kiếm resource thống nhất, gồm cả CRD.* Một ô tìm (palette mặc định + `:`) tìm theo **kind/alias/short name/group** của mọi resource từ API discovery (built-in **và CRD**, kể cả CRD mới cài — refresh discovery), rồi theo **tên object** trong kind đã chọn. Kết quả hiện `kind · group/version · scope (ns/cluster)` và mở thẳng bảng của kind đó; **số object chỉ đếm lười** (khi hover/chọn, có cache) — không đếm trước cho mọi kind (xem UXR-28). CRD hiển thị printer columns (`additionalPrinterColumns`). Đích: `ui-shell.md` §5.1 (navigation) + §6 (palette) · CS-16 (search UI) · **phần discovery của CS-13 tách thành CS-13a và làm trước CS-16**. Nguồn: maintainer 2026-11-11; [k9s#771](https://github.com/derailed/k9s/issues/771).

**Pain point thứ hai (maintainer, 2026-11-11):** ở các IDE khác, truy cập 1 resource tốn nhiều thao tác vì phải đi qua nhiều cấp **cluster → namespace → group → type → object**.

**UXR-27 (P0, mới): Truy cập resource 1 bước — điều hướng phẳng, không bắt đi qua cây.**
1. **"Go to resource"** (palette mặc định, `Ctrl+P`/`Cmd+P`): gõ tên object (vd `nginx`) → kết quả trộn mọi kind/namespace của cluster đang mở, mỗi dòng `kind · namespace · name · status`; `Enter` mở thẳng inspector/bảng đã chọn sẵn dòng đó. Gõ kèm tiền tố để thu hẹp, không bắt buộc: `po nginx`, `deploy/api`, `-n prod api`.
2. **Đường dẫn dán được:** chấp nhận `ctx/ns/kind/name` và output kiểu `kubectl` (`pod/nginx-abc -n web`) → mở thẳng resource.
3. **Breadcrumb sửa được ở mọi cấp:** `cluster ▸ ns ▸ kind ▸ name` — bấm (hoặc phím) vào 1 cấp mở picker có fuzzy search của cấp đó; đổi 1 cấp giữ nguyên các cấp còn lại nếu hợp lệ.
4. **Gần đây + ghim (favorites):** danh sách resource/kind/namespace mở gần đây và đã ghim ngay trong palette khi chưa gõ gì (truy cập 0–1 phím).
5. **Nhớ vị trí theo cluster:** mở lại cluster → về đúng namespace + kind lần trước (không bắt chọn lại từng cấp).
6. **Không bắt chọn group:** group/version chỉ hiện để phân biệt khi trùng tên kind (vd 2 CRD cùng `Certificate`); danh sách kind phẳng, sắp theo tần suất dùng.

Giới hạn kỹ thuật (để chốt ở CS-16 design): index tên object lấy từ cache của các kind đang watch + list theo yêu cầu cho nhóm kind phổ biến (pods, deploy, sts, ds, svc, ing, cm, secret-name-only, job, cronjob) trong namespace hiện tại; tìm all-namespaces bị chặn bởi ngưỡng UXR-10 (cảnh báo + giới hạn kết quả). Secret chỉ index **tên**, không bao giờ index data. Đích: `ui-shell.md` §5.1 (navigation), §6 (palette, phím), titlebar breadcrumb · CS-16 (go-to + breadcrumb + recent/pin), CS-13a (danh sách kind phẳng), CS-07 (persist recent/pin/vị trí theo cluster). Nguồn: maintainer 2026-11-11.

**Pain point thứ ba (maintainer, 2026-11-11):** ở Freelens, CRD **hiển thị khá lag**, khó tìm và khó truy cập.

**UXR-28 (P0, mới): CRD nhanh và ngang hàng built-in.**
1. **Ngang hàng:** CRD nằm chung danh sách kind phẳng + search (UXR-26/27), không bị chôn trong cây "Custom Resources" theo group; ghim CRD hay dùng lên sidebar.
2. **Discovery rẻ:** dùng **aggregated discovery** (`/api`, `/apis` với `Accept: application/json;g=apidiscovery.k8s.io;v=v2`, 1–2 request thay vì 1 request/group), cache theo cluster + refresh nền khi CRD thay đổi (watch `customresourcedefinitions`) — fallback discovery cũ cho cluster không hỗ trợ.
3. **Không tải trước:** không list object, không đếm, không watch cho CRD nào cho tới khi user mở bảng của nó (demand-driven — ADR-003/R5).
4. **Bảng CRD qua server-side Table:** list với `Accept: application/json;as=Table;g=meta.k8s.io;v=v1` (apiserver trả sẵn `additionalPrinterColumns`, không tải full object), `limit`/`continue` + virtual scroll; full object chỉ tải khi mở inspector/YAML.
5. **Ngân sách hiệu năng (đo trong CI/benchmark của CS-13a):** search kind (≥ 300 kind gồm CRD) trả kết quả < 50 ms sau lần load đầu; mở bảng CRD hiện hàng đầu tiên < 1 s với 500 object; UI không block khi discovery đang chạy (skeleton + kết quả dần).
Đích: CS-13a (discovery + Table API + bảng generic), CS-16 (search), `ui-shell.md` §5.1/§5.3, `ipc-contract.md` (command `resource_list` generic trả rows dạng Table — additive, chốt ở CS-13a design). Nguồn: maintainer 2026-11-11.

**Yêu cầu thứ tư (maintainer, 2026-11-11):** filter resource phải **linh hoạt và thuận tiện như dùng kubectl**.

**UXR-29 (P0, mới — mở rộng UXR-4): Filter bar nói được ngôn ngữ kubectl.**
1. **Gõ y như kubectl, không cần học cú pháp mới** (cùng `CliParser`/grammar với palette `:` — UXR-15):
   - label selector đầy đủ: `-l app=web,tier!=db`, `env in (prod,stg)`, `env notin (dev)`, `canary`, `!canary`;
   - field selector: `--field-selector status.phase!=Running,spec.nodeName=node-1`, `metadata.name=x`;
   - phạm vi: `-n ns`, `-A` / `--all-namespaces` (chịu ngưỡng UXR-10);
   - sắp xếp: `--sort-by=.metadata.creationTimestamp`, `.status.containerStatuses[0].restartCount`;
   - cột: `-o wide` (thêm cột), `-L app,version` (label thành cột), `--show-labels`;
   - dán nguyên cả lệnh `kubectl get pods -n web -l app=api --field-selector …` → bóc phần filter, bỏ phần còn lại.
2. **Text tự do + regex** trên mọi cột hiển thị (như `/` của k9s): `nginx`, `/^api-.*-v2/`, đảo `!nginx`.
3. **Lọc theo cột tiện hơn kubectl (client-side, P1):** `status:CrashLoopBackOff`, `restarts>3`, `age<10m`, `ready!=n/n`, `node:worker-2` — vì đây là thứ kubectl phải ghép `grep`/`jq` mới làm được.
4. **Server-side vs client-side minh bạch:** `-l` và `--field-selector` đẩy xuống apiserver (giảm dữ liệu); text/regex/cột lọc trên dữ liệu đã tải — chip mỗi điều kiện ghi rõ `server`/`local`.
5. **Autocomplete:** key/value label, field path hợp lệ theo kind, namespace, tên cột — lấy từ cache đang có, không thêm request.
6. **Lỗi cú pháp hiện ngay dưới ô filter** (vị trí + gợi ý), không xoá bảng; selector sai từ server → hiện lỗi apiserver đã làm sạch (không echo body).
7. **Hai chiều với kubectl:** "Copy as kubectl" ra đúng lệnh `kubectl get … -l … --field-selector … --sort-by …` tương ứng filter hiện tại (C8); filter + sort lưu được thành **view có tên**, ghim được, và nằm trong URL nội bộ (`workloads?ns=&l=&fs=&sort=`) để mở lại/chia sẻ.
8. **Áp dụng cho mọi kind**, kể cả CRD (field selector chỉ những field CRD khai báo `selectableFields`; còn lại tự chuyển thành lọc local, có ghi chú).
Đích: CS-06 (pods: grammar + server/local + chips + lỗi), CS-13a (mọi kind/CRD), CS-16 (parser dùng chung, view có tên), CS-07 (persist view) · `ui-shell.md` §5.3 + §6.3 · `ipc-contract.md`: `fieldSelector`, `sortBy`, `limit/continue` là param **additive** cho `resource_list_pods` (CS-06) và `resource_list` (CS-13a). Nguồn: maintainer 2026-11-11; [kubectl get reference](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_get/); [k9s README](https://github.com/derailed/k9s).

**Yêu cầu thứ năm (maintainer, 2026-11-11):** hiển thị **resource (CPU/memory) của pod** phải rõ ràng và chính xác; Freelens trộn kube API (metrics-server) và Prometheus làm khó hiểu.

**UXR-30 (P0, mới): Resource của pod rõ nguồn, đúng số, không đoán.**
1. **Tách 3 loại số, không bao giờ trộn:** *khai báo* (requests/limits — từ pod spec, kube API), *sử dụng hiện tại* (metrics-server `metrics.k8s.io`), *lịch sử/throttling* (Prometheus). Mỗi con số có **nhãn nguồn** (`spec` / `metrics-server` / `prometheus`) + **thời điểm mẫu và cửa sổ** (vd "metrics-server · 30s window · 12s ago"; "prometheus · rate[5m]").
2. **Đơn vị và % nhất quán:** CPU hiển thị millicores (`250m`) hoặc cores (`1.5`) theo ngưỡng; memory nhị phân `MiB/GiB` (đúng quy ước K8s `Mi/Gi`). % luôn ghi rõ **so với gì**: `% of request` và `% of limit` là hai cột riêng; không có request/limit → "no limit", không tính %.
3. **Theo container và tổng pod:** bảng container (usage | request | limit | %req | %lim) + dòng tổng pod. **Không đếm trùng:** loại pause/`POD` container và series `container=""` (cgroup cấp pod) khi tổng hợp Prometheus; init container không cộng vào usage hiện tại; sidecar (native sidecar) tính và gắn nhãn.
4. **Memory đúng loại:** dùng **working set** (thứ OOM killer xét — `container_memory_working_set_bytes` / metrics-server) và gọi đúng tên "working set"; RSS/cache chỉ hiện ở chi tiết Prometheus, có nhãn.
5. **Không có dữ liệu ≠ 0:** thiếu metrics-server, 403 trên `metrics.k8s.io`, Prometheus không cấu hình/không truy vấn được, mẫu quá cũ → hiện **"—" + lý do + cách khắc phục** (D7), không bao giờ hiện `0`.
6. **Tín hiệu chính xác từ kube API luôn có (không cần metrics):** QoS class (`status.qosClass`), lần OOMKilled gần nhất (`lastState.terminated.reason/finishedAt`), restarts, requests/limits — đặt cạnh số usage.
7. **Prometheus minh bạch (P2):** chọn provider theo cluster (auto-detect hoặc URL cấu hình, không tự gửi credential ra ngoài); **hiện query PromQL đã dùng** (copy được); throttling CPU (`container_cpu_cfs_throttled_*`) chỉ từ Prometheus, ghi rõ. Khi cả hai nguồn cùng có: usage hiện tại lấy metrics-server, chart lấy Prometheus — không lẫn trong một con số.
8. **Bảng pods:** cột CPU/MEM (usage) là tuỳ chọn, mặc định hiện khi có metrics-server; header ghi nguồn; tooltip mỗi ô = usage · request · limit · thời điểm.
Đích: CS-08 (inspector: requests/limits/QoS/OOM — kube API, P1), **CS-17 mới** (metrics-server usage cho pod/container + cột bảng, P1), Prometheus history/throttling (P2, PLAN §6) · `ui-shell.md` §5.3 (cột) + ma trận trạng thái (`metrics-unavailable`) · `ipc-contract.md` (types metrics additive, chốt ở CS-17 design). Nguồn: maintainer 2026-11-11; [Resource metrics pipeline](https://kubernetes.io/docs/tasks/debug/debug-cluster/resource-metrics-pipeline/); [metrics-server](https://github.com/kubernetes-sigs/metrics-server).

---

## 3. Thói quen

### H1. Keyboard vs mouse

- **Keyboard-first là kỳ vọng của SRE/PLAT.**
  - k9s được khen vì "keystrokes for everything" và "pure speed" ([HN 23364208](https://news.ycombinator.com/item?id=23364208)).
  - Ngôn ngữ phím thực tế của k9s ([k9s README](https://github.com/derailed/k9s)):
    - `:` + alias: `:po`, `:pod /fred`, `:pod app=fred`, `:pod @ctx1`.
    - `/` filter: regex, `/!` đảo, `/-l` label, `/-f` fuzzy.
    - Phím 1 chữ trên dòng đang chọn: `l` logs, `s` shell, `Shift-F` port-forward, `ctrl-d` delete.
    - Lịch sử `-`, `[`, `]`; `esc` quay lại; `?` mở trợ giúp.
- **Mouse/GUI vẫn có người dùng.**
  - Có người phê k9s là "lazy" vì thiếu menu arrow/mouse ([HN 36781077](https://news.ycombinator.com/item?id=36781077)).
  - Có hẳn fork TUI clickable như k10s (snippet qua aggregator, không dùng làm bằng chứng chính).
  - Headlamp lần lượt thêm configurable keyboard shortcuts ([PR#4469](https://github.com/kubernetes-sigs/headlamp/pull/4469), meta), điều hướng bảng bằng ArrowUp/Down ([PR#5728](https://github.com/kubernetes-sigs/headlamp/pull/5728), meta), và "preserve namespace in navigation hotkeys" ([PR#7851](https://github.com/kubernetes-sigs/headlamp/pull/7851), meta). Đây là dấu hiệu GUI đang phải đuổi theo người dùng bàn phím.
- **Kết luận:** cần **parity**: mọi việc làm được bằng chuột cũng làm được bằng phím và ngược lại. Ngôn ngữ phím nên *gần k9s*, để không bắt SRE học lại từ đầu (`assumption` về chi phí chuyển đổi; kiểm chứng ở Q1).

### H2. Muscle memory kubectl/k9s

- Alias rất phổ biến: [kubectl-aliases](https://github.com/ahmetb/kubectl-aliases) có 3,7k sao, sinh ~500–800 alias kiểu `k`, `kgpo`, `klo`. DECISIONS #17 đã nhận diện alias `k`.
- Người học kubectl trước nói k9s/Lens khiến họ "less proficient" với kubectl ([HN 36781077](https://news.ycombinator.com/item?id=36781077)). Một bình luận khác khuyên học CLI trước, vì GUI để bạn lạc khi cần vượt ra ngoài nó ([HN 23364208](https://news.ycombinator.com/item?id=23364208)).
  - Điều này ủng hộ C8/`cliEquivalent` ("Copy as kubectl").
- Nhiều người vẫn dùng kubectl cho apply/delete và scripting, dùng k9s để khám phá ([HN 23364208](https://news.ycombinator.com/item?id=23364208), [HN 36781077](https://news.ycombinator.com/item?id=36781077)). Như vậy terminal tích hợp là bắt buộc chứ không phải phụ.

### H3. Đổi context và namespace

- **Context dùng chung toàn máy là nguồn tai nạn.**
  - kubectx ghi `current-context` vào kubeconfig chung, nên mọi shell đổi theo.
  - Issue có 125 reactions, có người dùng xoá pod prod sau khi đổi context ở tab khác ("just bangarang'd prod"). Issue đóng tháng 3/2026 bằng chế độ sub-shell `-s` ([kubectx#12](https://github.com/ahmetb/kubectx/issues/12)).
  - [kubie](https://github.com/sbstp/kubie) ra đời để "mỗi shell độc lập", có prompt hiện context/ns.
  - [kube-ps1](https://github.com/jonmosco/kube-ps1) (3,8k sao) đưa context/ns lên prompt.
- **Ghép terminal vào GUI cũng gặp lỗi tương tự:** terminal của Freelens không tự chuyển sang context của cluster đang chọn, phải switch tay, có rủi ro nhầm cluster ([Freelens#1032](https://github.com/freelensapp/freelens/issues/1032)).
- **Tab trộn nhiều cluster gây nhầm:** UI Lens mới bị phàn nàn vì mở nhầm tab pods của cluster khác, "mixed tabs" làm dễ apply nhầm cluster, và người dùng tiếc hotbar vốn tách cluster rõ ràng ([Lens#8101](https://github.com/lensapp/lens/issues/8101), 84 reactions).
- **Namespace:**
  - Lỗi phổ biến là đúng cluster nhưng sai namespace (`assumption`).
  - Người dùng muốn lọc nhiều namespace cùng lúc ([k9s#1679](https://github.com/derailed/k9s/issues/1679), meta: 59).
  - Có user không có quyền list namespaces nhưng vẫn cần đặt ns ([kubectx#83](https://github.com/ahmetb/kubectx/issues/83), meta).

### H4. Đọc logs

- **Thói quen hiện tại:**
  - `kubectl logs -f -l app=api --max-log-requests=50 | grep`.
  - "juggling a dozen kubectl logs windows".
  - Script `tail -f` + fzf ([HN 43863418](https://news.ycombinator.com/item?id=43863418)).
  - stern là mặc định của nhiều người, vì có màu theo pod, regex query, tự thêm pod mới, `--since`, include/exclude/highlight ([stern](https://github.com/stern/stern)).
- **Search là tính năng được xin nhiều nhất** sau khi Kubetail ra mắt.
  - Lý do: stack log trung tâm (Loki/ELK) "quá nặng" cho nhu cầu đơn giản, và có người muốn log nhạy cảm không rời máy ([HN 43863418](https://news.ycombinator.com/item?id=43863418)).
- **Cắt log âm thầm làm mất niềm tin:** k9s chỉ hiện "vài dòng cuối" so với kubectl (do `tail` max 5000, `buffer`, `sinceSeconds`). Người dùng quay về `kubectl logs | less`; issue bị stale-bot đóng dù vẫn được coi là "a pretty big usability issue" ([k9s#1228](https://github.com/derailed/k9s/issues/1228)).
- **Tín hiệu nhu cầu khác:**
  - JSON logs ([k9s#364](https://github.com/derailed/k9s/issues/364), meta: 147).
  - Wrap logs ([Lens#1077](https://github.com/lensapp/lens/issues/1077), meta: 73).
  - Combined logs nhiều container/pod ([k9s#827](https://github.com/derailed/k9s/issues/827), meta: 62).
  - Logs theo deployment/statefulset ([Freelens#687](https://github.com/freelensapp/freelens/issues/687), có người chọn giữa Lens và Freelens chỉ vì tính năng này). PR [#2418](https://github.com/freelensapp/freelens/pull/2418) gộp log theo thời gian, màu theo pod.

### H5. Luồng incident

- **Luồng điển hình suy từ nguồn** (`assumption` về thứ tự):
  1. Mở công cụ, chọn đúng cluster.
  2. Lọc tên service.
  3. Xem trạng thái/restart.
  4. Logs (search exception).
  5. Describe/events.
  6. Exec/port-forward để thử.
  7. Restart/rollback.
  8. Xác nhận.
- Bước 2→4 khớp đúng flow `/myservice → l → /Exception` ([HN 23364208](https://news.ycombinator.com/item?id=23364208)). Có người giữ k9s mở sẵn "trong outage" ([HN 36781077](https://news.ycombinator.com/item?id=36781077)).
- **Mất ngữ cảnh khi điều hướng là vấn đề.** Headlamp 2025 thêm task bar để logs/exec/details thành "activities" quay lại được, thay vì "one-off views you lose as soon as you click away" ([Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/)).
- **Thay đổi gây ra phần lớn outage** (79%, vendor survey [Komodor](https://komodor.com/resources/Komodor-Enterprise-Kubernetes-Survey-2025), snippet). Vì vậy "cái gì vừa đổi" (rollout history, events) nên đứng gần logs (`assumption` về thiết kế).

### H6. Dùng AI assistant

- **Mức dùng chung cao, niềm tin với vận hành thấp** ([SO 2025 AI](https://survey.stackoverflow.co/2025/ai)):
  - 84% dùng hoặc định dùng AI; 47,1% dùng hằng ngày.
  - Nhưng 75,8% không định dùng AI cho deployment/monitoring.
  - Người nhiều kinh nghiệm hoài nghi nhất (~20% "highly distrust").
- Khảo sát vendor ghi AI là cơ hội hàng đầu để tăng hiệu quả vận hành K8s, 51% chọn ([Spectro Cloud blog](https://www.spectrocloud.com/blog/what-k8s-users-really-think-about-ai-in-2025), snippet).
- **Mẫu được yêu cầu:**
  - suggest-only, không thực thi ([kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628)).
  - Prompt xác nhận từng action bị coi là "friction" nếu chỉ để từ chối.
  - Headlamp đưa AI vào UI với câu hỏi kiểu "Is my app healthy?", "Show logs for this deployment" ([Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/)).

---

## 4. Pain points & failure modes

| # | Failure mode | Biểu hiện / bằng chứng | Mức nguy hại |
|---|---|---|---|
| F1 | **Sai context/cluster** | context toàn cục đổi theo shell khác → xoá pod prod ([kubectx#12](https://github.com/ahmetb/kubectx/issues/12)); tab trộn cluster ([Lens#8101](https://github.com/lensapp/lens/issues/8101)); terminal không theo cluster đang chọn ([Freelens#1032](https://github.com/freelensapp/freelens/issues/1032)) | Rất cao |
| F2 | **Sai namespace** | `assumption` (thiếu nguồn đã đọc); multi-ns filter là nhu cầu ([k9s#1679](https://github.com/derailed/k9s/issues/1679), meta) | Cao |
| F3 | **Log không đầy đủ/âm thầm cắt** | [k9s#1228](https://github.com/derailed/k9s/issues/1228); dropped lines khi throughput cao ([k9s README](https://github.com/derailed/k9s)) | Cao (chẩn đoán sai) |
| F4 | **Danh sách lớn chậm/crash** | Map Headlamp crash ở ~2k–5k pod, đề xuất "không load gì tới khi chọn namespace" ([Headlamp#3813](https://github.com/kubernetes-sigs/headlamp/issues/3813)); k9s: cluster lớn có thể "no resources visible initially" ([k9s README](https://github.com/derailed/k9s)); Lens mới mở tab tới 10 giây ([Lens#8101](https://github.com/lensapp/lens/issues/8101)) | Cao |
| F5 | **Stale data không báo** | lỗi kết nối "giấu sau nút warning" ([Lens#8101](https://github.com/lensapp/lens/issues/8101)); xin nút Reload ([Headlamp#3139](https://github.com/kubernetes-sigs/headlamp/issues/3139), meta) | Trung bình–cao |
| F6 | **Mất session terminal/logs khi điều hướng** | "one-off views you lose" ([Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/)); multiple tabs ([k9s#1430](https://github.com/derailed/k9s/issues/1430), meta: 40); multiple windows ([Freelens#1852](https://github.com/freelensapp/freelens/issues/1852), meta) | Trung bình |
| F7 | **Lộ secret** | người dùng muốn sửa secret không lo base64 ([k9s#1017](https://github.com/derailed/k9s/issues/1017), meta), tức là họ *xem giá trị thật* thường xuyên; log nhạy cảm không muốn gửi offsite ([HN 43863418](https://news.ycombinator.com/item?id=43863418)); MCP: redaction "does not sanitize tool results" ([kubernetes-mcp-server](https://github.com/containers/kubernetes-mcp-server)) | Rất cao |
| F8 | **Bị khoá bởi tài khoản/online** | Lens bắt login: 923 reactions, 356 comments, người dùng chuyển sang k9s/Headlamp/Seabird/Freelens ([Lens#5444](https://github.com/lensapp/lens/issues/5444)) | Cao (mất người dùng) |
| F9 | **Auth exec/SSO/MFA vướng** | MFA aws-iam-authenticator ([Lens#208](https://github.com/lensapp/lens/issues/208), meta: 89); AWS SSO login ([Headlamp#358](https://github.com/kubernetes-sigs/headlamp/issues/358), meta: 16) | Trung bình |
| F10 | **Bảng không tuỳ chỉnh được** | custom columns ([k9s#755](https://github.com/derailed/k9s/issues/755), meta: **214**, issue nhiều reaction nhất k9s); cột theo label ([k9s#605](https://github.com/derailed/k9s/issues/605), meta: 147); resize cột ([Lens#601](https://github.com/lensapp/lens/issues/601), meta: 165; [Freelens#115](https://github.com/freelensapp/freelens/issues/115), meta: 27) | Trung bình (năng suất) |
| F11 | **Destructive không dialog** | k9s `ctrl-k` kill "immediately with no dialog" ([k9s README](https://github.com/derailed/k9s)): anti-pattern k8x không được sao chép | Cao |
| F12 | **AI thực thi ngoài ý muốn** | [kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628); tải binary không hỏi ([kubectl-ai#449](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/449), meta) | Rất cao |

---

## 5. Hệ quả cho k8x UI/UX: yêu cầu `UXR-n`

**Cách đọc bảng:**

- **Đích** gồm ba phần: mục `ui-shell.md`, màn demo (`scr-*`), và CS. "no CS → task-planner" nghĩa là chưa có CS nào phủ yêu cầu này.
- **P0** = phải có trong ui-shell/CS tương ứng trước khi duyệt; **P1** = trong P1; **P2** = sau.
- Những yêu cầu chạm DECISIONS/draft đã ratify được đánh dấu ⚠ và liệt kê lại ở §5.2. Doc này **không** tự sửa các mâu thuẫn đó.

### 5.1 Danh sách

| ID | Yêu cầu | Đích (ui-shell § · demo · CS) | Ưu tiên | Bằng chứng |
|---|---|---|---|---|
| **UXR-1** ⚠ | Mỗi activity **gắn cứng cluster context (+ namespace) lúc mở**. Activity model thêm trường `context`. Tab hiển thị context khi khác context hiện tại của window. Khi đổi cluster ở window P1, tab cũ phải theo một quy tắc ghi rõ: hoặc giữ context gốc kèm nhãn, hoặc chuyển `stale/closed`. **Không** được âm thầm đổi nghĩa sang cluster mới. | §3 Activity model, §4.1 · `scr-win`, `scr-workloads` · CS-05/06/08/10 | P0 | F1: [Lens#8101](https://github.com/lensapp/lens/issues/8101), [kubectx#12](https://github.com/ahmetb/kubectx/issues/12) |
| **UXR-2** ⚠ | k8x **không bao giờ ghi `current-context`** vào kubeconfig của user; chọn context là state của app. Mỗi terminal local **được pin vào context của window**, có nhãn context trên tab terminal. **Cơ chế để mở**, quyết ở design CS-10: kubie dùng KUBECONFIG tạm per-shell, nhưng cách đó chép credential ra đĩa, đụng xử lý kubeconfig (Zone A), nên cần security-reviewer duyệt **và sửa đổi DECISIONS #29 qua Zone A** (0600/ACL, thư mục riêng, xoá khi hết session/crash, không log) — câu hỏi spec chặn CS-10. Code hiện tại chỉ đọc kubeconfig (`crates/k8x-kube/src/kubeconfig/mod.rs`, `client.rs`); cần ghi thành quy tắc. | §4, §6.4 · `scr-term` · CS-05, CS-10 | P0 | [kubectx#12](https://github.com/ahmetb/kubectx/issues/12), [kubie](https://github.com/sbstp/kubie), [Freelens#1032](https://github.com/freelensapp/freelens/issues/1032) |
| **UXR-3** | **Context switcher và namespace switcher bằng bàn phím**: fuzzy search, mục gần đây/yêu thích, tối đa 2 thao tác; có binding mặc định. Namespace picker cho **gõ tay tên ns** khi không có quyền list. | §5.1, §6.3 · titlebar `scr-workloads` · CS-05 | P0 | `:ctx`/`:ns`/`w` ([k9s README](https://github.com/derailed/k9s)); [kubectx#83](https://github.com/ahmetb/kubectx/issues/83) |
| **UXR-4** | **`/` filter khi `tableFocus`**: substring/regex, `!` đảo, `-l` label (push-down server theo §5.3). Filter hiển thị dạng chip, xoá bằng `Esc`. | §5.3, §6.3 · `scr-workloads` · CS-06 | P0 | [k9s README](https://github.com/derailed/k9s); [HN 23364208](https://news.ycombinator.com/item?id=23364208) |
| **UXR-5** | **Phím 1 chữ trên dòng đang chọn** (`tableFocus`): `Enter` inspector, `l` logs, `s` shell, `y` YAML, `d` describe, `Shift+F` port-forward. **Destructive luôn qua dialog D5**, không có phím kiểu `ctrl-k` của k9s. Không trùng prefix chord `g`. | §6.3 · `scr-workloads` · CS-06/08/09/10/11/12 | P0 | [k9s README](https://github.com/derailed/k9s); F11 |
| **UXR-6** ⚠ | **Logs viewer là activity P1 có CS riêng**, gồm: follow + tự pause khi cuộn lên; search trong log (`/`, next/prev); wrap; timestamps; previous container; chọn container; điều khiển `since`/`tail`. Phải **luôn hiện "đang xem N dòng cuối / từ T"** và nút "load older", không cắt âm thầm. | §5.2 (dòng Logs), §11 câu 4 · `scr-win`/`scr-term` mới có tab logs nhúng; demo v0.4 cần trạng thái logs đầy đủ · **no CS → task-planner** | P0 | F3: [k9s#1228](https://github.com/derailed/k9s/issues/1228); [Lens#1077](https://github.com/lensapp/lens/issues/1077); [HN 43863418](https://news.ycombinator.com/item?id=43863418) |
| **UXR-7** | **Workload/label logs**: gộp log nhiều pod theo thời gian, màu + prefix theo pod; tự thêm pod mới khi rollout; filter container; include/exclude/highlight. | §5.2 · màn logs (v0.4) · no CS → task-planner | P1 | [stern](https://github.com/stern/stern); [Freelens#687](https://github.com/freelensapp/freelens/issues/687); [k9s#827](https://github.com/derailed/k9s/issues/827) |
| **UXR-8** | JSON log: nhận diện JSON line, pretty-print, lọc theo field. | màn logs · no CS | P2 | [k9s#364](https://github.com/derailed/k9s/issues/364) (meta: 147); [HN 43863418](https://news.ycombinator.com/item?id=43863418) |
| **UXR-9** | **Read-only profile per context** (`cluster.profiles.<ctx>.readOnly`, tương đương `k9s --readonly`): ẩn/disable mutate kèm tooltip (D6). Mặc định gợi ý bật cho `environment: prod` (`assumption`: cần validate Q9). | §4.1, §7 · `scr-settings` · CS-07, CS-12 | P1 | [HN 23364208](https://news.ycombinator.com/item?id=23364208); [k9s README](https://github.com/derailed/k9s) |
| **UXR-10** | **Mặc định an toàn cho cluster lớn**: mở theo `defaultNamespace`, không mặc định all-namespaces; khi chọn all-namespaces/topology mà số object > ngưỡng thì cảnh báo + giới hạn + "load more". Topology **không load toàn cluster** khi chưa chọn ns. | §5.1, §5.3 · `scr-workloads`, `scr-topology` · CS-05/06 (topology P2) | P0 | F4: [Headlamp#3813](https://github.com/kubernetes-sigs/headlamp/issues/3813) |
| **UXR-11** ⚠ | **Tuỳ chỉnh cột**: resize + ẩn/hiện (P1); cột từ label/JSONPath per resource (P2); lưu vào settings. CS-05 giữ cột frozen. | §5.3 · `scr-workloads` · CS-06 (resize/hide), CS-07 (persist) | P1 | F10: [k9s#755](https://github.com/derailed/k9s/issues/755), [Lens#601](https://github.com/lensapp/lens/issues/601), [k9s#605](https://github.com/derailed/k9s/issues/605) |
| **UXR-12** ⚠ | **Chọn nhiều namespace** (tập con), không chỉ "1 ns hoặc all". | §5.1 · titlebar ns picker · CS-06 | P1 | [k9s#1679](https://github.com/derailed/k9s/issues/1679) |
| **UXR-13** | **View nhiều loại resource**: nhóm "workloads" (deploy/sts/ds + pods), tuỳ chọn ẩn owned; CRD kèm printer columns. | §3/§11 câu 1 (kind) · `scr-workloads` · CS-06, CS-13 | P1 | [k9s#771](https://github.com/derailed/k9s/issues/771) |
| **UXR-14** | **Activity bền**: logs/exec/details là activity quay lại được sau khi điều hướng; có history back/forward (`Alt+←/→`, tương đương `[`/`]` của k9s); "Close all". | §3, §6.3 · `scr-win` · CS-08 (+ shell CS) | P0 | [Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/); [k9s README](https://github.com/derailed/k9s) |
| **UXR-15** ⚠ | **Nhảy resource kiểu `:po`, `:deploy`, `:ctx prod`, `:ns x` có ngay ở P1** qua palette `:` mode (cùng `CliParser`), kể cả khi CLI bar riêng vẫn ở P2. Parser hỗ trợ alias ngắn/số ít/số nhiều của k9s. | §5.1, §5.2 (CLI bar P2) · `scr-cli` · no CS (palette/registry) → task-planner | P0 | [k9s README](https://github.com/derailed/k9s); H2 |
| **UXR-16** | **"Copy as kubectl"** (đã có `cliEquivalent` C8) hiển thị trong menu dòng + inspector; nút copy-name. | §6.1, §5.3 · `scr-workloads` · CS-06/08 | P1 | [Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/); [HN 36781077](https://news.ycombinator.com/item?id=36781077) |
| **UXR-17** | **Không tài khoản, chạy offline hoàn toàn**: không login, không chặn tính năng vì mạng/telemetry. First-run đi thẳng tới ContextPicker. | §1/§7 (first-run) · — · CS-05, CS-14 | P0 (đã khớp PLAN §1.4; ghi tường minh) | F8: [Lens#5444](https://github.com/lensapp/lens/issues/5444) |
| **UXR-18** | **AI mặc định "suggest-only"** khi user bật AI (#18): đầu ra là diff/lệnh để user tự chạy; thực thi cần nâng chế độ có chủ đích. MCP server: read-only + deny Secret mặc định. Chat luôn hiện **context mà agent đang bám**. | §5.2 (AI row), §9 · `scr-ai` · P3 (no CS) | P0 cho thiết kế, P3 cho build | [SO 2025 AI](https://survey.stackoverflow.co/2025/ai); [kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628); [kubernetes-mcp-server](https://github.com/containers/kubernetes-mcp-server) |
| **UXR-19** | **Freshness hiển thị được**: "updated Xs ago"/live indicator trên bảng; phím refresh thủ công kể cả khi đang watch; lỗi kết nối phải ở banner, không giấu sau icon. | §4.2, §7, §6.3 · `scr-workloads` · CS-06 | P1 | F5: [Lens#8101](https://github.com/lensapp/lens/issues/8101), [Headlamp#3139](https://github.com/kubernetes-sigs/headlamp/issues/3139) |
| **UXR-20** | **Auth tương tác hiển thị rõ**: trạng thái `Connecting` có sub-state "đang chờ đăng nhập trình duyệt/MFA (exec plugin)", có nút huỷ, có timeout. | §4.2 · titlebar · CS-05 | P1 | F9: [Lens#208](https://github.com/lensapp/lens/issues/208), [Headlamp#358](https://github.com/kubernetes-sigs/headlamp/issues/358) |
| **UXR-21** | **Secret**: `reveal` có audit (đã chốt) sẽ *decode base64* sẵn; khi edit thì encode trong suốt; reveal tự che lại sau timeout (`assumption`). | §9.4 · `scr-editor` · CS-08/09 | P1 | [k9s#1017](https://github.com/derailed/k9s/issues/1017) |
| **UXR-22** | **`?` cheat-sheet theo ngữ cảnh** (binding hiệu lực theo `when`), mở được bằng bàn phím ở mọi focus trừ terminal. | §6.3 · mọi màn · shell CS | P1 | [k9s README](https://github.com/derailed/k9s) (`?`); [Headlamp PR#4469](https://github.com/kubernetes-sigs/headlamp/pull/4469) |
| **UXR-23** | **So sánh cluster / cùng resource trên nhiều context** (fleet read-only). | windowing P3 · `scr-win` · no CS | P2 | [Headlamp 2025](https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/); [stern#246](https://github.com/stern/stern/issues/246) |
| **UXR-24** | **Copy file vào/ra pod** (GUI cho `kubectl cp`). | — · no CS | P2 | [Lens#1369](https://github.com/lensapp/lens/issues/1369); [k9s#658](https://github.com/derailed/k9s/issues/658) |
| **UXR-25** ⚠ | **Idle timeout không cắt ngang thói quen "mở cả ngày"**: cảnh báo trước khi cắt; prod/non-prod cấu hình riêng; dev cluster mặc định timeout dài hoặc không có (validate Q7). | §6.4 · Sessions panel · CS-10 | P1 | [HN 23364208](https://news.ycombinator.com/item?id=23364208), [HN 36781077](https://news.ycombinator.com/item?id=36781077) (k9s mở liên tục) |

**Bàn giao cho foundation design review (sửa `ui-shell.md`):** UXR-1, 2, 3, 4, 5, 10, 14, 15, 17 (P0); UXR-9, 11, 12, 19, 22, 25 (P1 nhưng phải giữ chỗ trong ui-shell).

### 5.2 Mâu thuẫn với DECISIONS / draft hiện tại

> Liệt kê để Claude review chốt. Doc này **không** tự giải quyết.

1. **Logs UI không có CS.**
   - Draft: [`ui-shell.md`](../design/ui-shell.md) §5.2 ghi logs là P1 nhưng cột change là "—"; §11 câu 4 để mở; [`TASKS.md`](../TASKS.md) CS-05..14 không có logs viewer (CS-04 chỉ là CLI).
   - Bằng chứng: logs là task hằng ngày và lúc incident (T2/T3, F3).
   - Liên quan: UXR-6, UXR-7.
2. **CLI bar `:` ở P2 nhưng palette có `:` mode ở P1.**
   - Draft: §5.2 đặt CLI bar ở P2, còn §5.1 đặt palette `:` mode dùng chung `CliParser` ở P1. Như vậy parser thực chất phải có từ P1, nhưng phạm vi grammar ở P1 chưa ghi.
   - Bằng chứng: muscle memory `:po`/`:ctx` (H1/H2) cho thấy grammar tối thiểu nên có ở P1.
   - Liên quan: UXR-15.
3. **`terminal-ui-mapping.md` §8 Future "đồng bộ `kubectl config use-context` hai chiều".**
   - Xung đột: nếu "hai chiều" nghĩa là k8x ghi `current-context` vào kubeconfig chung, thì nó tái tạo đúng lỗi của [kubectx#12](https://github.com/ahmetb/kubectx/issues/12) cho các shell/k9s bên ngoài app.
   - Liên quan: UXR-2.
   - Ngoài ra §3 (chip đề nghị chuyển pill) cần ghi rõ: `use-context` trong local shell đã ghi file global, và k8x chỉ *phản ánh*, không ghi thêm.
4. **Activity model không có cluster context.**
   - Draft: model `{id, kind, target, zone, pinned, sessionId?}` (ui-shell §3, foundation-review §4) thiếu trường context.
   - Hệ quả: P1 chỉ có window `main` (window-per-cluster là P3, ADR-010/windowing §8), nên đổi cluster trong P1 sẽ trộn tab, đúng failure mode [Lens#8101](https://github.com/lensapp/lens/issues/8101).
   - Liên quan: UXR-1 (P0, cần chốt trước CS-06/CS-10).
5. **Cột Pods cố định.**
   - Draft: §5.3 + `PodRow` frozen (CS-05) cố định cột.
   - Bằng chứng: nhu cầu tuỳ chỉnh cột là lớn nhất trong issue tracker của k9s/Lens.
   - Đây là căng thẳng, không chặn CS-05. Cần ghi là CS-06/07 sẽ mở resize/hide (UXR-11).
6. **Mô hình namespace "1 ns hoặc all" (§5.1) so với multi-namespace** ([k9s#1679](https://github.com/derailed/k9s/issues/1679)). Liên quan: UXR-12.
7. **Bảng keybinding §6.3 thiếu `/` filter, thiếu phím hành động trên dòng, thiếu context/ns switcher.**
   - Nếu thêm `l`, `s`, `d`, `y` (UXR-5), phải kiểm tra không xung đột với chord `g …` và với type-ahead của bảng.
   - Lưu ý: `Ctrl+K` ở k8x là quick open, ở k9s là *kill pod*. Hướng lệch này an toàn (k8x không phá), nhưng cần ghi vào cheat-sheet migration.
   - Liên quan: UXR-3, 4, 5.
8. **Idle timeout cho pod exec (ui-shell §6.4, windowing W7)** đối lập với thói quen giữ phiên mở cả ngày. Không sai quyết định, nhưng cần tham số theo env và có cảnh báo (UXR-25).
9. **Persona P-AGENT chưa có CS nào trong P1.**
   - PLAN §1.2 đưa MCP server read-only vào MVP, nhưng CS-05..14 không có MCP.
   - AI chat là P3 (ui-shell §5.2).
   - Không mâu thuẫn quyết định, nhưng là khoảng trống so với PLAN §1.4. Cần task-planner xác nhận phase.
10. **Demo v0.3 chỉ có logs ở dạng tab/pane nhúng**, không có màn logs viewer riêng.
    - Hiện có: tab bottom "▤ Logs — x2k9p" và window pop-out "logs — payments-r9t2w" trong `scr-win`; stream `kubectl logs -f` trong `scr-term`; setting `logs.bufferLines` trong `scr-settings`.
    - Còn thiếu reference visual cho: logs gộp nhiều pod, search, trạng thái "đang xem N dòng cuối / load older", previous container.

**Bằng chứng ủng hộ quyết định hiện có (không phải mâu thuẫn):**

- D4 prod accent không tắt được: F1.
- DECISIONS #9 compact mặc định: người dùng k9s quen mật độ cao (`assumption` nhẹ).
- #16 mirror OFF + suggest, #18 AI opt-in, #19 không provider mặc định: [SO 2025 AI](https://survey.stackoverflow.co/2025/ai), [kubectl-ai#628](https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628).
- D5 dialog destructive: F11.
- Mask secret mặc định: F7.
- ADR-002 không phụ thuộc kubectl, PLAN §1.4 OSS không tài khoản: F8.
- ADR-010 session sống trong Rust: F6.

---

## 6. Bộ công cụ kiểm chứng (cho maintainer)

**Mục tiêu:** xác nhận hoặc bác bỏ các ô `assumption` của §2 và các UXR có `assumption`.

**Mẫu:** 5–8 người cho phỏng vấn (≥2 SRE, ≥1 platform, ≥2 backend dev, ≥1 người dùng agent) và 30+ phản hồi survey.

**Cách hỏi:** hỏi về **lần gần nhất** ("lần cuối bạn… kể lại từng bước"), không hỏi ý kiến chung chung. Không hỏi "bạn có muốn tính năng X không".

### 6.1 Hướng dẫn phỏng vấn (12 câu, ~40 phút)

| # | Câu hỏi | Kiểm chứng |
|---|---|---|
| Q1 | Kể lại một ngày làm việc gần nhất có đụng K8s: mở công cụ gì trước, theo thứ tự nào? (kubectl/alias, k9s, Lens/Freelens/Headlamp, IDE plugin, dashboard) | H1/H2, chi phí chuyển đổi |
| Q2 | Bạn có bao nhiêu context trong kubeconfig, bao nhiêu là prod? Đổi context/namespace bằng cách nào, bao nhiêu lần/ngày? | T5/T6, UXR-3/12 |
| Q3 | Lần gần nhất cần tìm 1 pod/resource: bạn gõ hay click? Lọc theo tên, label hay namespace? Có cần xem nhiều loại resource cùng lúc không? | T1/T13, UXR-4/13/15 |
| Q4 | Có lúc nào cần xem 2 cluster cùng lúc không (so sánh, migrate, incident đa region)? Làm thế nào? | T14, UXR-1/23 |
| Q5 | Kể lại lần đọc log gần nhất: 1 pod hay nhiều pod, follow hay tìm lịch sử, grep gì, có bị thiếu log không? | T2/T3, UXR-6/7/8 |
| Q6 | Kể lại incident gần nhất từ lúc nhận alert tới lúc xong: từng bước, công cụ nào, chỗ nào chậm hoặc mất ngữ cảnh? | H5, T4/T10, UXR-14 |
| Q7 | Exec/port-forward: bạn giữ phiên mở bao lâu? Từng bị mất phiên khi đổi tab/cluster chưa? Idle timeout có làm phiền không? | T7/T8, UXR-25 |
| Q8 | Bạn sửa resource trực tiếp (edit/apply) hay chỉ qua Git/GitOps? Trên prod thì sao? | T9, UXR-9 |
| Q9 | Bạn từng (hoặc suýt) chạy lệnh nhầm cluster/namespace chưa? Chuyện gì xảy ra, điều gì đã/có thể ngăn? Có dùng read-only mode không? | F1/F2, UXR-1/2/9 |
| Q10 | Bạn xem giá trị Secret thường xuyên không, để làm gì? Chia sẻ màn hình khi đó thì sao? | T12, F7, UXR-21 |
| Q11 | Bạn đã cho AI (chat/agent/MCP) đụng vào cluster chưa? Cho phép làm gì, cấm gì? Muốn nó đề xuất hay tự làm? | T16, UXR-18 |
| Q12 | Lý do lớn nhất khiến bạn bỏ một công cụ K8s (GUI/TUI) là gì? | F4/F8, ưu tiên tổng |

### 6.2 Survey ngắn (≤ 5 phút, 10 câu)

| # | Câu (loại) | Kiểm chứng |
|---|---|---|
| S1 | Vai trò chính: SRE/DevOps · Platform · Backend dev · Khác (chọn 1) | phân persona |
| S2 | Tần suất (Hằng ngày/Tuần/Tháng/Hiếm/Không) cho từng task: list+filter, logs 1 pod, logs nhiều pod, describe/events, đổi context, đổi ns, exec, port-forward, edit YAML, restart/scale, xem Secret, CRD, so sánh cluster, copy file | toàn bộ ma trận §2 |
| S3 | Công cụ chính hiện tại (nhiều lựa chọn): kubectl, k9s, Lens, Freelens, Headlamp, stern, IDE plugin, web console cloud, khác | H1/H2 |
| S4 | Số context trong kubeconfig: 1 · 2–5 · 6–20 · >20; trong đó prod: 0 · 1 · 2–5 · >5 | T5, UXR-1/3 |
| S5 | Bạn đã từng thao tác nhầm cluster/namespace? Chưa · Suýt · Có (không gây hại) · Có (gây sự cố) | F1/F2 |
| S6 | Mức chấp nhận AI với cluster prod: Không · Chỉ đọc · Đề xuất (tôi tự chạy) · Thực thi có duyệt · Tự động | UXR-18 |
| S7 | Ưu tiên (thang 1–5): bàn phím đầy đủ / chuột trực quan | H1 |
| S8 | OS chính: Windows · macOS · Linux · WSL | persona env |
| S9 | Cluster lớn nhất bạn làm việc: <100 · 100–1k · 1k–5k · >5k pod | UXR-10 |
| S10 | (Mở) Một điều công cụ hiện tại làm bạn bực nhất? | pain points mới |

**Tiêu chí bác bỏ (ví dụ):**

- Nếu <30% SRE dùng `:`-style hoặc k9s thì hạ UXR-15 xuống P1.
- Nếu đa số trả lời S6 là "Không" hoặc "Chỉ đọc" thì UXR-18 giữ suggest-only và có thể bỏ hẳn chế độ thực thi ở v1.
- Nếu S9 phần lớn <100 pod thì UXR-10 vẫn P0, vì chi phí rẻ và rủi ro crash cao.

---

## 7. Review

**Claude review 2026-11-11 — VERDICT: APPROVED (research v1.0)**

Nhận xét:
- [MINOR] Ma trận tần suất §2 toàn `assumption` — chấp nhận, vì đã ghi rõ và có câu hỏi kiểm chứng trong §6; không dùng ma trận này để cắt scope cho tới khi có dữ liệu phỏng vấn.
- [MINOR] Survey chủ yếu là snippet/vendor — đã gắn nhãn đúng; bằng chứng chính là issue tracker (số reaction) + README, đủ cho mục đích định hướng UI.

Quyết định cho 10 mâu thuẫn §5.2 (architect, theo DECISIONS #28 — maintainer giao Claude tự duyệt):
1. **Logs UI** → thêm change **CS-15 "UI logs viewer"** (P1, phụ thuộc CS-04 + CS-05; phạm vi UXR-6; UXR-7 multi-pod để P1 sau, UXR-8 P2). Ghi vào TASKS.md.
2. **Palette `:` mode P1** → thêm change **CS-16 "Command palette + command registry + `:` resource jump"** (P1, phụ thuộc CS-05; grammar P1 tối thiểu: `:<kind-alias>`, `:ctx <name>`, `:ns <name>`; UXR-15, UXR-22). CLI bar riêng vẫn P2.
3. **k8x không bao giờ ghi `current-context`/kubeconfig** → **DECISIONS #29**. terminal-ui-mapping chỉ *phản ánh* `use-context` của terminal, không ghi file; cơ chế pin context cho terminal (UXR-2) chốt ở CS-10 design (Zone A, security-reviewer).
4. **Activity model thêm `clusterId` + `namespace` bắt buộc** (UXR-1) → sửa `ui-shell.md` ngay (vòng sửa sau UX-R1).
5. **Cột tuỳ chỉnh** → CS-05 giữ cột frozen; resize/ẩn cột vào CS-06, persist vào CS-07 (UXR-11).
6. **Nhiều namespace** → P1 ở CS-06 (UXR-12); `resource_list_pods` frozen chỉ 1 ns → CS-06 thêm command/param additive theo ipc-contract §3.
7. **Bảng phím** → `ui-shell.md` §6.3 thêm `/` filter, phím 1 chữ trên dòng (`tableFocus`, không trùng chord `g`), đổi ctx/ns, `?` cheat-sheet (UXR-3/4/5/22).
8. **Idle timeout** → cấu hình theo `environment`, cảnh báo trước khi cắt (UXR-25) — chốt ở CS-10 design + windowing-panels v0.3.
9. **Persona AI-agent / MCP read-only** → ngoài P1 UI; ghi gap vào TASKS.md để task-planner tách change MCP read-only (PLAN §1.2) sau CS-08.
10. **Demo logs visuals** → demo v0.4 thêm màn logs đầy đủ trạng thái khi làm CS-15 (không chặn CS-05).

Bàn giao: UXR P0 (1, 2, 3, 4, 5, 10, 14, 15, 17) + giữ chỗ P1 (9, 11, 12, 19, 20, 22, 25) → vòng sửa `ui-shell.md` v0.2. `ui-ux.md` của CS-05 phải đáp ứng UXR-1, 3, 10, 17, 20 trong phạm vi frozen của CS-05 (phần vượt frozen ghi "out of scope → CS-06/16").

---

## Nguồn

Trạng thái: **read** = đã đọc nội dung · **meta** = tiêu đề + reaction/comment (GitHub search API, 2026-11-11) · **snippet** = đoạn trích kết quả tìm kiếm.

**Survey (6)**
1. Stack Overflow Developer Survey 2025 – Technology: <https://survey.stackoverflow.co/2025/technology/> (read)
2. Stack Overflow Developer Survey 2025 – AI: <https://survey.stackoverflow.co/2025/ai> (read)
3. CNCF Annual Survey 2024: <https://www.cncf.io/reports/cncf-annual-survey-2024/> (snippet: 750 người, văn hoá 55% là thách thức số 1, bảo mật 37%, phức tạp 35%; bối cảnh, không dùng cho UXR)
4. Spectro Cloud State of Production Kubernetes 2025 (vendor): <https://www.spectrocloud.com/state-of-kubernetes-2025> và <https://vmblog.com/prediction/kubernetes-in-2026-ai-gravity-edge-sprawl-and-the-return-of-confident-scale/> (snippet)
5. Spectro Cloud, "What K8s users really think about AI in 2025" (vendor): <https://www.spectrocloud.com/blog/what-k8s-users-really-think-about-ai-in-2025> (snippet)
6. Komodor Enterprise Kubernetes Report 2025 (vendor): <https://komodor.com/resources/Komodor-Enterprise-Kubernetes-Survey-2025> (snippet)

**Issue tracker (31)**
7. kubectx#12 per-shell context: <https://github.com/ahmetb/kubectx/issues/12> (read)
8. kubectx#83 set ns without list permission: <https://github.com/ahmetb/kubectx/issues/83> (meta)
9. k9s#771 multiple resource types: <https://github.com/derailed/k9s/issues/771> (read)
10. k9s#1228 incomplete pod logs: <https://github.com/derailed/k9s/issues/1228> (read)
11. k9s#755 custom columns: <https://github.com/derailed/k9s/issues/755> (meta)
12. k9s#605 custom column labels: <https://github.com/derailed/k9s/issues/605> (meta)
13. k9s#364 JSON logs: <https://github.com/derailed/k9s/issues/364> (meta)
14. k9s#827 combined logs: <https://github.com/derailed/k9s/issues/827> (meta)
15. k9s#1679 multi-namespace filter: <https://github.com/derailed/k9s/issues/1679> (meta)
16. k9s#1430 multiple tabs: <https://github.com/derailed/k9s/issues/1430> (meta)
17. k9s#1017 secret base64: <https://github.com/derailed/k9s/issues/1017> (meta)
18. k9s#658 copy files: <https://github.com/derailed/k9s/issues/658> (meta)
19. Lens#5444 forced login: <https://github.com/lensapp/lens/issues/5444> (read)
20. Lens#8101 new UI: <https://github.com/lensapp/lens/issues/8101> (read)
21. Lens#601 resize columns: <https://github.com/lensapp/lens/issues/601> (meta)
22. Lens#1077 wrap logs: <https://github.com/lensapp/lens/issues/1077> (meta)
23. Lens#6823 no Logs/Shell buttons: <https://github.com/lensapp/lens/issues/6823> (meta)
24. Lens#1369 graphical kubectl cp: <https://github.com/lensapp/lens/issues/1369> (meta)
25. Lens#208 MFA aws-iam-authenticator: <https://github.com/lensapp/lens/issues/208> (meta)
26. Lens#179 WSL terminal: <https://github.com/lensapp/lens/issues/179> (meta)
27. Freelens#687 workload logs (+ PR#2418): <https://github.com/freelensapp/freelens/issues/687> (read)
28. Freelens#1032 terminal auto-switch context: <https://github.com/freelensapp/freelens/issues/1032> (read)
29. Freelens#115 column width: <https://github.com/freelensapp/freelens/issues/115> (meta)
30. Freelens#1852 multiple windows: <https://github.com/freelensapp/freelens/issues/1852> (meta)
31. Headlamp#3813 map at 2k pods: <https://github.com/kubernetes-sigs/headlamp/issues/3813> (read)
32. Headlamp#2353 built-in terminal: <https://github.com/kubernetes-sigs/headlamp/issues/2353> (meta)
33. Headlamp#3139 reload button: <https://github.com/kubernetes-sigs/headlamp/issues/3139> (meta)
34. Headlamp#358 AWS SSO login: <https://github.com/kubernetes-sigs/headlamp/issues/358> (meta)
35. Headlamp PR#4469 / PR#5728 / PR#7851 keyboard: <https://github.com/kubernetes-sigs/headlamp/pull/4469>, <https://github.com/kubernetes-sigs/headlamp/pull/5728>, <https://github.com/kubernetes-sigs/headlamp/pull/7851> (meta)
36. kubectl-ai#628 suggestOnly: <https://github.com/GoogleCloudPlatform/kubectl-ai/issues/628> (read); kubectl-ai#449: <https://github.com/GoogleCloudPlatform/kubectl-ai/issues/449> (meta)
37. stern#246 multiple contexts: <https://github.com/stern/stern/issues/246> (meta)

**Forum (3)**
38. HN "K9s – Manage Your Kubernetes Clusters in Style" (2020): <https://news.ycombinator.com/item?id=23364208> (read)
39. HN "K9s: A lazier way to manage Kubernetes Clusters" (2023): <https://news.ycombinator.com/item?id=36781077> (read)
40. HN "Show HN: Kubetail – Real-time log search for Kubernetes" (2025): <https://news.ycombinator.com/item?id=43863418> (read)

**Vendor / project docs / UX write-up (8)**
41. Headlamp in 2025: Project Highlights (Kubernetes blog): <https://kubernetes.io/blog/2026/01/22/headlamp-in-2025-project-highlights/> (read)
42. k9s README: <https://github.com/derailed/k9s> (read)
43. kubie README: <https://github.com/sbstp/kubie> (read)
44. stern README: <https://github.com/stern/stern> (read)
45. kubectl-aliases: <https://github.com/ahmetb/kubectl-aliases> (read)
46. kube-ps1: <https://github.com/jonmosco/kube-ps1> (read)
47. kubernetes-mcp-server README: <https://github.com/containers/kubernetes-mcp-server> (read)
48. Aptakube README: <https://github.com/aptakube/aptakube> (snippet)

**Đã tìm nhưng không dùng làm bằng chứng:**

- Reddit (r/kubernetes): không truy cập trực tiếp được; chỉ có mirror bên thứ ba chưa kiểm chứng.
- Blog SEO của vendor guardrail.
- Giai thoại autocomplete xoá namespace prod (không có link gốc).
- Các bài "benchmark" trên dev.to (số liệu không nhất quán).
