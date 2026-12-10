# 境内同源设备预约表

一个 Node.js 24 进程同时提供中英文预约表、静态资源和预约接口。网页按设备与月份查表并直接填行，学生无需注册账号。数据保存在服务器专用的 SQLite 目录。部署需要一台能运行常驻进程、有持久磁盘及 HTTPS 域名的校园或境内主机。费用以该主机实际条件为准。生产运行使用 Node 内置模块和仓库已有的预约规则，无需 npm 安装、第三方数据库或外部登录。

## 启动和验证

1. 保留仓库内同级目录 `_booking_service/sheet` 和 `_booking_service/cloudbase`。测试时在仓库根目录执行 `node --test _booking_service/sheet/test.cjs`。测试使用假数据、临时磁盘和回环网络。
2. 使用网站既有的 Jekyll 发布流程生成静态目录（例如 `bundle exec jekyll build` 生成的 `_site`）。同样可以复制已构建并核对的五个文件到自己的静态目录，保留原层次：`sheet.html`、`sheet-en.html`、`assets/css/booking-sheet.css`、`assets/js/booking-sheet.js`、`assets/js/booking-sheet-client.js`。
3. 以专用系统用户配置下面的环境变量。密钥和管理码在主机的服务管理器或权限为 0600 的环境文件里设置。将生产环境的 `BOOKING_DATA_DIR` 放在持久磁盘、静态目录以外，专用账户拥有读写权，目录权限 0700。不要把私密配置、数据库、私有导出或备份提交到网站仓库。
4. 在项目根目录以该账户运行 `node _booking_service/sheet/server.cjs`。生产用系统服务管理器保持进程运行并在重启后拉起。域名的 HTTPS 反向代理将整个预约子域名指向 `127.0.0.1:3131`，例如 Caddy 站点块中配置 `reverse_proxy 127.0.0.1:3131`。按本机访问实际情况设置备案、域名和证书。
5. 站主从校园网和手机移动网络分别打开 `https://你的预约域名/sheet.html?device=weak-field`，测试保存、另一台设备回读、重叠拒绝、错码拒绝和本人取消。英文入口为同一域名的 `/sheet-en.html`。七台设备分别使用 `weak-field`、`sps`、`evico`、`rotating`、`nanomoke`、`vibrometer`、`ppms`。主页链接指向此预约域名；表格和接口由同一个源提供。

| 环境变量 | 含义 |
|---|---|
| BOOKING_ORIGIN | 站主控制的 HTTPS 源，例如 `https://booking.example.edu.cn`，末尾不加斜线。本地测试可用 `http://127.0.0.1:3131`。 |
| BOOKING_PUBLIC_DIR | 已构建静态目录的绝对路径。 |
| BOOKING_DATA_DIR | 私有数据目录的绝对路径，其中将生成 `bookings.sqlite`。 |
| BOOKING_SECRET | 预约码校验与会话签名用的私密随机密钥。迁移时沿用旧系统实际密钥，新建隔离系统建议至少 32 个随机字节。 |
| BOOKING_ADMIN | 站主私密设置的四位管理员码，以字符串保留前导零。 |
| BOOKING_READ_ONLY | 必须显式为 `true` 或 `false`。迁移与核对阶段先设 `true`，开始受理预约时再设 `false` 并重启服务。 |
| BOOKING_BIND / PORT | 默认 `127.0.0.1` / `3131`。 |
| BOOKING_TRUST_LOOPBACK_PROXY | 默认关闭。只有同机受信任的反向代理**覆盖** `X-Real-IP` 为实际客户端 IP 时才设置 `true`；服务只对回环对端采用该头。否则按直接连接地址限流。 |

## 迁入已有预约

先冻结旧系统的写入，按 `_booking_service/cloudbase/cutover/README.md` 从权威数据源生成完整**私有导出**。公开日历只包含姓名与时段，无法恢复预约码、电话及管理权限。保持同一 `BOOKING_SECRET`。新服务停止写入时，在同一专用账号和已设置的环境中执行：

```sh
node _booking_service/sheet/import.cjs --check < /private/frozen-bookings.json
node _booking_service/sheet/import.cjs --apply < /private/frozen-bookings.json
node _booking_service/sheet/import.cjs --verify < /private/frozen-bookings.json
```

导入保留 ID、旧码校验值和版本。重复导入相同快照安全，目标数据库如果已有不一致记录将中止。验证通过后再切换正式链接与写入入口。运行中使用 SQLite 的在线备份工具，或停机并复制整个私有数据目录，以保留 WAL 中已提交的记录。

校园网和移动网验收完毕且旧预约核对通过后，在个人主页仓库 `_config.yml` 设置下列两行并发布。填写实际归属本站的境内 HTTPS 域名，末尾不加斜线。七台设备的正式预约链接按设备跳转到相应的中英文共享表。

```yaml
booking_sheet_origin: https://booking.example.edu.cn
booking_sheet_live: true
```

服务只提供五个经过允许的静态文件和 `POST /api/bookings`。启动时在服务端提供的两张表里启用同源保存。GitHub Pages 上的静态预览不会因此取得写权限。浏览器只有在接口确认事务提交后才应显示成功。
