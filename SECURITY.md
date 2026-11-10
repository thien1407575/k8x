# Security Policy

## Báo cáo lỗ hổng

**Không** mở issue public cho lỗ hổng bảo mật.

Dùng **GitHub Private Vulnerability Reporting**: tab *Security* → *Report a vulnerability*.
<!-- TODO: bật Private Vulnerability Reporting trong Settings → Code security. Có thể thêm email liên hệ dự phòng. -->

Vui lòng gửi kèm: phiên bản k8x, OS, mô tả, bước tái hiện / PoC, tác động dự kiến.

## Cam kết phản hồi

| Bước | Thời hạn |
|---|---|
| Xác nhận đã nhận | 72 giờ |
| Đánh giá mức độ ban đầu | 7 ngày |
| Bản vá Critical | 7 ngày sau khi xác nhận |
| Bản vá High | 30 ngày |
| Medium/Low | release kế tiếp |

Chúng tôi phát hành GitHub Security Advisory (và xin CVE khi phù hợp), ghi công người báo cáo nếu đồng ý.

## Phạm vi

Trong phạm vi: ứng dụng desktop k8x, CLI `k8x`, MCP server (`k8x mcp serve`), ACP bridge, cơ chế auto-update, artifact release chính thức.

Đặc biệt quan tâm: lộ kubeconfig/token/Secret, vượt policy/approval của agent, prompt injection dẫn tới thao tác ghi,
lỗ hổng MCP HTTP (auth, Origin/Host, DNS rebinding), escape khỏi Tauri capability/CSP, supply chain của bản release.

Ngoài phạm vi: lỗ hổng trong chính Kubernetes API server hoặc cluster của bạn; tấn công cần quyền admin máy local sẵn có.

## Phiên bản được hỗ trợ

Trước 1.0: chỉ bản phát hành mới nhất nhận bản vá bảo mật.
