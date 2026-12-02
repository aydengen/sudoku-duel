# 数独对决 · Sudoku Duel

2–8 人实时数独竞速。创建房间后，分享邀请链接或六位房间号；所有已加入玩家准备后，同时开始解同一题。先解完获胜，累计三次错误淘汰；多人局会继续到有人解完或只剩一位未淘汰玩家。开局后不能中途加入，刷新同一标签页可在 60 秒内恢复座位。

昵称自动保存在当前浏览器，下次打开自动填入，可直接在输入框修改。昵称和主题保存在本地；换浏览器或换域名后需重新设置，不会跨站迁移。手机棋盘按可用宽度展开，不再为了塞进一屏而压缩；短屏设备可上下滚动，多人进度条可横向滑动。

右上角可切换「卡通脑力岛」「霓虹竞技场」「像素街机」「纸上对决」四套主题。字体随应用提供，无需外部 CDN。

## Cloudflare Worker（正式部署）

正式版使用 **一个 Cloudflare Worker**，同时提供 Static Assets 和 SQLite Durable Objects。房间由服务端统一判定，创建者离开后其他玩家仍可继续；不依赖公共 MQTT 服务。答案、恢复令牌及其他玩家的具体填写内容不会广播。

Node.js 22+：

```sh
npm ci
npm run deploy
```

首次使用 Wrangler 需先运行 `npx wrangler login`，也可通过环境变量 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 登录。一次 `wrangler deploy` 会构建并发布 `public/` 中的前端资源和 Worker。

- 根目录 `wrangler.jsonc` 定义静态资源、`ROOMS` 绑定和 `SudokuRoom` 的 SQLite 迁移。
- `cloudflare/rooms.mjs` 将同源 `/socket` WebSocket 连接路由到对应房间，其余请求由 Static Assets 提供。
- `/` 是首页的规范地址，也是 Service Worker 使用的离线导航缓存键。

部署后先使用 Cloudflare 返回的 `*.workers.dev` 地址验证。配置不包含自定义域名路由，不会自动切换现有 Pages 域名。合并后，确认新 Worker 正常运行，再另行安排在 Cloudflare 控制台中将域名从 Pages 切换到 Worker。新 Worker 使用独立的房间命名空间；旧版正在进行的房间不会随域名切换迁移。

### GitHub 自动发布

`.github/workflows/cloudflare.yml` 在 PR 中运行测试和 Wrangler dry-run；合并到 `main` 后发布一次 Worker。需在仓库 Actions secrets 中设置：

- `CLOUDFLARE_API_TOKEN`：有账户 Workers Scripts 编辑及必要账户读取权限的 API Token
- `CLOUDFLARE_ACCOUNT_ID`：目标 Cloudflare 账户 ID

### 本地 Cloudflare 全栈验证

```sh
npm run dev
```

打开 Wrangler 打印的本地地址（默认 8787）。静态资源和房间运行在同一 Worker，无需另起服务，也不依赖公网消息服务。

## 安装与离线练习

从浏览器菜单安装；iPhone/iPad 可在 Safari 分享菜单选择「添加到主屏幕」。首次在线缓存完成后，可离线打开应用并选择「单人练习」。多人对战需要联网。关闭所有应用窗口后重新打开即可使用已下载的新版本。

也可运行 `npm run build` 后用静态文件服务器提供 `public/` 来验证离线练习；联机需要运行 Worker。

## 本地 Node.js WebSocket 版与测试

```sh
npm ci
npm test
npm start
```

Node 本地服务使用四位房间号，默认监听 `0.0.0.0:3000`（可用 `PORT` 覆盖），与 Cloudflare 共用同一房间状态机和多人协议。Cloudflare 正式版使用六位字母数字房间号。历史 `mqtt-room.js` 仅保留兼容性测试，不会进入正式构建。
