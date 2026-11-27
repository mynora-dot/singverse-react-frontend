# SingVerse React 前端

独立的 Vite、React、TypeScript 项目。管理后台和下载入口使用 Ant Design 6 的表格与表单组件，布局和其他组件使用 Tailwind CSS、shadcn/ui 与 Lucide。以现有 SingVerse 网页前端的路由和业务行为为迁移基准。接口契约快照见 [contracts/SOURCE.json](contracts/SOURCE.json)。

## 本地运行

使用 Node.js 22.19 以上的 22.x、24.x 或 26 及以上版本。在本目录执行：

```sh
npm ci
npm run dev
```

开发端口为 `127.0.0.1:5175`，生产预览端口为 `127.0.0.1:4175`。

| 路径 | 入口 |
| --- | --- |
| `/`、`/admin/` | 公开首页、登录和管理后台 |
| `/party/` | 亲友点歌和电视遥控 |
| `/downloads/` | 公开客户端下载 |

浏览器对 `/api/` 发起同源请求。Vite 默认代理到 `http://127.0.0.1:8080`，可用 `SINGVERSE_DEV_BACKEND` 指向专用 Go 测试实例。连接真实实例时，登录、业务编辑、任务和播放活动会使用该实例的正常接口。同一个主机名的浏览器 Cookie 在不同端口之间共享，联调时可用单独的浏览器配置文件。

## 验证和打包

```sh
npm run build
npm run test:smoke
SINGVERSE_SMOKE_PREVIEW=1 npm run test:smoke
make test
```

基础和专项用例均使用本机模拟 Go 接口。浏览器使用本机 Chrome 或 Playwright Chromium，可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定可执行文件。`make test` 包含生成 AAC 测试音频的用例，需要 FFmpeg。专项脚本在 `tests/`，可以逐个执行。

安装带 libx264 的 FFmpeg 后，可执行 `SINGVERSE_SMOKE_HLS=1 SINGVERSE_SMOKE_PREVIEW=1 npm run test:smoke` 生成双音轨 HLS 素材并验证真实浏览器解码、切轨和会话释放。可通过 `SINGVERSE_FFMPEG` 指定 FFmpeg 路径。

构建输出包含 Go 静态托管要求的三个 HTML 入口及本地资源。指定版本后运行 `SINGVERSE_VERSION=0.1.0 make release`，在当前仓库的 `build/release/` 生成静态包与 SHA-256。前端联调、正式发布和实机验证使用各自的环境。

正式 GitHub Release 使用 `vMAJOR.MINOR.PATCH` 格式。本仓库的发布工作流从标签读取版本，只在当前仓库发布正式 Release 后构建和上传静态包。

## 迁移核对

开发中以页面入口、接口请求、失败和重试行为核对功能。端到端用例使用模拟服务，可检验实际浏览器交互、HLS 解码和发往 Go 的数据。真实 NAS、微信和 TV、外部音乐或 AI 服务、真实设备上的媒体流和计算节点仍需联调覆盖。
