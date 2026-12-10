# 七台设备的 Outlook 预约服务

学生在原中英文网页查看姓名和北京时间，使用四位预约码管理自己的预约。GitHub Pages 提供静态网页。预约接口由一台可从校园网访问的 Linux 主机运行，经 Microsoft Graph 读写设备日历，SQLite 保存预约管理数据。主机需有持久磁盘、HTTPS 域名，以及通往 `login.microsoftonline.com` 和 `graph.microsoft.com` 的网络连接。[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## 账户所有者授权

1. 在个人 Outlook 中新建七个名称互不相同的空白日历。以下是一组可直接采用的名称。把实际名称写进服务器私有目录的 `names.json`。

   ```json
   {
     "weak-field": "微弱磁场测量系统",
     "sps": "等离子火花烧结（SPS）装置",
     "evico": "磁光克尔显微镜（Evico）",
     "rotating": "旋转磁化测量仪",
     "nanomoke": "激光磁光克尔显微镜（NanoMOKE3）",
     "vibrometer": "全场扫描式激光测振仪",
     "ppms": "综合物性测试系统（PPMS）"
   }
   ```

2. 在 Microsoft Entra 注册一个接受个人 Microsoft 账号的应用，启用公共客户端流。使用 **Application (client) ID**，请求 Microsoft Graph 委托权限 `Calendars.ReadWrite` 和 `offline_access`。微软授予账户级日历权限。配置时程序读取日历名称并匹配七个可编辑的非默认日历，日常预约操作限定在匹配的七个 ID 内。[微软设备授权](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code) · [权限范围](https://learn.microsoft.com/en-us/graph/permissions-reference#calendarsreadwrite)

3. 以预约服务的 Linux 账户进入本目录，在仓库外创建私有目录（权限 `0700`）。设置 `OUTLOOK_CLIENT_ID`，并将 `OUTLOOK_TOKEN_CACHE`、`OUTLOOK_CALENDAR_NAMES`、`OUTLOOK_CALENDAR_MAP` 分别指向该目录中令牌文件、`names.json` 和待生成的映射文件的绝对路径。在自己的交互式终端运行下列命令。仅在自己发起本次授权后，才把终端显示的设备码输入微软官方页面。密码、设备码、令牌和日历映射均保存在自己的受控环境中。学生无需登录微软。[微软登录页](https://microsoft.com/devicelogin)

   ```sh
   python3 authorize.py login
   python3 authorize.py map
   ```

### 先用一台设备验收

弱磁设备可以先单独接入。在隔离的验收服务里设置 `BOOKING_PILOT_DEVICE=weak-field`，让授权映射命令和服务进程使用同一配置。在私有 `names.json` 中只放 `weak-field` 和它在 Outlook 中的实际名称。为验收使用独立的 SQLite 数据库和映射文件。

把弱磁预约预览页指向验收接口。在国内网络打开全新的浏览器隐私窗口，直接从表单提交一条测试预约。核对页面回执、另一浏览器里的姓名和时段，并在 Outlook 中确认新日程。最后从网页用该预约的四位码改期，再核对两端。七台设备正式上线时，使用独立的正式配置，移除 `BOOKING_PILOT_DEVICE` 并生成全部七台设备的映射。

## 部署与验收

预约人和管理员都从预约网页改期或取消。Outlook 可以查看设备安排以及单独设置设备占用时段。直接在 Outlook 中移动或删除网页创建的预约，会使网页保留的管理记录与日历不一致。

在服务器的私密环境中设置 `BOOKING_DB`（私有目录内的 SQLite 绝对路径）、`BOOKING_SECRET`（至少 16 个字符；迁移时使用原服务签名密钥）、`BOOKING_ADMIN`（四位字符串，保留前导零）和 `BOOKING_ORIGIN`（预约网页的 HTTPS 源，如 `https://zhangchanggenghebut.github.io`，末尾无斜杠）。初始设 `BOOKING_READ_ONLY=true`。运行 `python3 server.py`，用进程管理器维持单个实例。给 `127.0.0.1:8081/v1/bookings` 配置 HTTPS 反向代理；如果更改监听端口，同步设置 `BOOKING_PORT`。代理须覆盖 `X-Real-IP` 后才可设置 `BOOKING_TRUST_PROXY=true`，以按来访地址限制连续输错预约码的次数。

1. 在本目录运行 `python3 -m unittest discover -s tests -v`。这些测试使用模拟 Graph 和临时数据库。用预览站点设置 `booking_backend: outlook` 和 `booking_outlook_api: https://实际接口域名/v1/bookings`，验证从境内浏览器打开七台设备的中英文页面。预览站点的源须和预览实例的 `BOOKING_ORIGIN` 一致。
2. 在隔离的测试实例和日历上开启写入（`BOOKING_READ_ONLY=false`）。使用自建测试预约，从 Outlook 和另一浏览器核对预约人、时段和设备，依次验证改期、错误预约码、管理码和取消。禁止用其他人的预约做验证。
3. 切换正式站前冻结旧服务写入，等待在途请求结束。从原服务的权威数据取得带 `count`、`keyCheck` 和完整预约管理字段的私有快照。公开的占用日历仅含展示字段，无法恢复原预约码。保留原库备份，在受控环境执行 `python3 import_bookings.py --check < frozen.json`；验证通过后用 `--apply`（同一份输入）将记录写入独立正式目标库。只读模式阻止浏览器写入，后台仍会把已排队记录同步到 Outlook。服务处理完后用 `--verify` 对照本地记录，再从 Outlook 回读核对七台设备的预约。备份 SQLite、原签名密钥和私有配置。
4. 数据、真实微软读写和境内网络测试均通过后，将正式站 `_config.yml` 指向已验证的 HTTPS 接口，并在正式实例设置 `BOOKING_READ_ONLY=false` 后重启。保留原服务只读备份；如切换后需回退，先冻结新写入并核对、转移期间新增或改动的预约，再恢复旧端写入。
