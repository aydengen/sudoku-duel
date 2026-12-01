# 数独对决 · Sudoku Duel

2–8 人实时数独竞速。创建房间后，分享邀请链接或六位房间号；所有已加入玩家准备后，同时开始解同一题。先解完获胜，累计三次错误淘汰；多人局会继续到有人解完或只剩一位未淘汰玩家。开局后不能中途加入，刷新同一标签页可在 60 秒内恢复座位。

昵称自动保存在当前浏览器，下次打开自动填入，可直接在输入框修改。昵称和主题保存在本地；换浏览器或换域名后需重新设置，不会跨站迁移。手机棋盘按可用宽度展开，不再为了塞进一屏而压缩；短屏设备可上下滚动，多人进度条可横向滑动。

右上角可切换「卡通脑力岛」「霓虹竞技场」「像素街机」「纸上对决」四套主题。字体随应用提供，无需外部 CDN。

## Cloudflare Pages（正式部署）

正式版使用 **Pages 静态前端 + Pages Function + 独立 Durable Object Worker**。房间由服务端统一判定，创建者离开后其他玩家仍可继续；不再依赖 GitHub Pages 或公共 MQTT 服务。答案、恢复令牌及其他玩家的具体填写内容不会广播。

Node.js 22+：

```sh
npm ci
npm run build
npm run deploy:rooms
npx wrangler pages project create sudoku-duel --production-branch main
npm run deploy:pages
```

首次使用 Wrangler 需先运行 `npx wrangler login`，也可通过环境变量 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 登录。已有 Pages 项目时跳过 create。先部署房间 Worker，再部署 Pages；Pages 不能直接声明新的 Durable Object 类，因此两个部署缺一不可。

- `cloudflare/wrangler.jsonc` 定义 `sudoku-duel-rooms` Worker、SQLite Durable Objects 及首次迁移
- 根目录 `wrangler.jsonc` 定义 Pages 项目及指向该 Worker 的 `ROOMS` 绑定
- `functions/socket.js` 将同源 WebSocket 连接路由到对应房间；只有 `/socket` 走 Functions，其余资源由 Pages CDN 提供
- 构建输出为 `dist/`，无需额外 CDN 或浏览器端第三方服务

部署成功后使用 Cloudflare 返回的 `*.pages.dev` 地址。在 Pages 项目的 **Custom domains → Set up a custom domain** 添加自己的域名，按 Cloudflare 提示设置 DNS 与 HTTPS；不要只手动添加 CNAME。自定义域名和 Pages 默认域名共用同一房间服务。Cloudflare 的全球 CDN 不等于中国大陆境内加速，实际访问速度需在目标网络验证。

### GitHub 自动发布

`.github/workflows/cloudflare.yml` 在 PR 中运行测试及 Cloudflare 构建检查；合并到 `main` 后依次发布 Worker 和 Pages。原 GitHub Pages workflow 已移除。需在仓库 Actions secrets 中设置：

- `CLOUDFLARE_API_TOKEN`：有账户 Workers Scripts、Pages 编辑及必要账户读取权限的 API Token
- `CLOUDFLARE_ACCOUNT_ID`：目标 Cloudflare 账户 ID

先按上面步骤创建 Pages 项目。也可以在 Cloudflare 创建 Git 关联 Pages 项目（构建命令 `npm run build`，输出 `dist`），但仍需先发布房间 Worker 并确认 `ROOMS` 绑定。选择一种 Pages 自动发布方式，避免重复部署。

### 本地 Cloudflare 全栈验证

```sh
npm run build
npm run dev:rooms
# 另一个终端：
npm run dev:pages
```

打开 Wrangler 打印的 Pages 本地地址（默认 8788）。房间 Worker（默认 8787）必须同时运行；本地 Pages 通过跨脚本绑定访问它。使用真实的 Cloudflare Workers 本地运行时，不依赖公网消息服务。

## 安装与离线练习

从浏览器菜单安装；iPhone/iPad 可在 Safari 分享菜单选择「添加到主屏幕」。首次在线缓存完成后，可离线打开应用并选择「单人练习」。多人对战需要联网。关闭所有应用窗口后重新打开即可使用已下载的新版本。

仅运行静态文件服务器可验证离线练习，但不能创建多人房间；联机需要 Pages Function 和房间 Worker。

## 本地 Node.js WebSocket 版与测试

```sh
npm ci
npm test
npm start
```

Node 本地服务使用四位房间号，默认监听 `0.0.0.0:3000`（可用 `PORT` 覆盖），与 Cloudflare 共用同一房间状态机和多人协议。Cloudflare 正式版使用六位字母数字房间号。历史 `mqtt-room.js` 仅保留兼容性测试，不会进入正式构建。
