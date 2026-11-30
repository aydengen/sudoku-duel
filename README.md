# 数独对决 · Sudoku Duel

双人实时数独竞速。创建房间后，将邀请链接或六位房间号发给搭档；双方准备后，同时开始解同一题。先解完获胜，累计三次错误判负。选择格子后可用屏幕数字键或实体键盘输入。

右上角可切换「卡通脑力岛」「霓虹竞技场」「像素街机」「纸上对决」四套主题，首次打开默认为卡通。选择保存在当前浏览器，切换不会重置对局、笔记或计时；字体随应用提供，离线也可使用。

## 静态版（无需登录）

需要 Node.js 20+ 构建，访问网页不需要 Node.js 或账号：

```sh
npm run build
python3 -m http.server 8080 --directory dist
```

打开 `http://localhost:8080/`。GitHub Pages 中选择 **Settings → Pages → Source → GitHub Actions** 后，推送 `main` 或手动运行 **Publish Sudoku Duel to GitHub Pages**。只发布 `dist/`，房间和对局都在浏览器中运行。

房主的浏览器负责判定，开局后请保持房主页面打开；刷新同一标签页可以恢复房间。浏览器通过公共 MQTT 服务交换对局数据（EMQX、HiveMQ 或 Mosquitto）；服务可用性由第三方决定，不保证私密或长期保存，请使用无个人信息的昵称。MQTT.js 5.16.1 已随项目放在 `vendor/`，网页不用从 CDN 下载代码。

## 安装与离线练习

静态版可从浏览器菜单安装；在 iPhone 或 iPad 上，可在 Safari 的分享菜单中选择「添加到主屏幕」。首次在线打开并缓存完成后，便可离线打开应用，在大厅选择「单人练习」。双人对决仍需网络连接。关闭所有应用窗口后重新打开即可使用已下载的新版本。

## 本地 WebSocket 版与测试

Node.js 20+：

```sh
npm ci
npm test
npm start
```

可选的本地 WebSocket 版使用四位房间号，默认监听 `0.0.0.0:3000`，可用 `PORT` 覆盖。它不用于 GitHub Pages。
