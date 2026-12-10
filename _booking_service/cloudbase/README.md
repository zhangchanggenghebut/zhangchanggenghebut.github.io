# 设备预约服务部署到腾讯云上海

预约页继续由 GitHub Pages 提供。访客匿名登录上海 CloudBase，日历查询和预约管理调用同一个事件云函数 `equipment-booking`。云函数在同一环境内通过 Node SDK 访问 PostgreSQL 的 pgdoc 文档接口，无需 PostgreSQL 连接串、数据库公网端口或自建 VPC。[pgdoc 使用指南](https://docs.cloudbase.net/database/postgresql/pg-doc-usage)

### 1. 选环境，先核对跨域权益

用站主管理的腾讯云账号进入[云开发控制台](https://tcb.cloud.tencent.com/)，选择上海的预约专用 PostgreSQL 环境。**GitHub Pages 页面需要把 `zhangchanggenghebut.github.io` 加入安全域名。** 腾讯上海套餐表中，免费体验版支持匿名登录和云函数，每账号一个免费环境，每月 3,000 资源点，到期前一个月内可手动续期六个月，不支持超额按量计费。**免费版没有添加跨域安全域名的权益。** 只有额度或完成登录，还不足以开通本站的跨域预约服务。若已有可添加安全域名的环境，可复用其权益。若只允许零新增费用且没有相应权益，停在此处，保留现网，不自动开通付费套餐。[上海 PostgreSQL 套餐](https://cloud.tencent.com/document/product/876/127357) · [免费体验规则](https://cloudbase.cloud.tencent.com/pricing) · [安全域名](https://docs.cloudbase.net/service/safety-domain)

### 2. 身份、域名与数据

在管理员终端执行，`MAGS_ENV_ID` 填写控制台复制的完整环境 ID。CLI 的设备授权在腾讯官方网页完成。

```sh
npm install -g @cloudbase/cli@3.10.0
tcb login
tcb env list
export MAGS_ENV_ID='<上海预约环境 ID>'
tcb env detail -e "$MAGS_ENV_ID"
tcb env login set -e "$MAGS_ENV_ID" --anonymous-login true
tcb env login get -e "$MAGS_ENV_ID"
tcb cors add zhangchanggenghebut.github.io -e "$MAGS_ENV_ID"
tcb cors list -e "$MAGS_ENV_ID"
```

在该环境的 **PostgreSQL → Document 编辑器** 确认 pgdoc 已启用。在全新专用环境中按页面指引开通。插件会接管环境内的文档接口，若已有其他业务或旧文档数据，先停下评估影响。若微型实例提示插件版本不可用，待平台支持后再部署。[插件开通条件](https://docs.cloudbase.net/database/postgresql/pg-doc)

在 Document 编辑器分别创建集合 `mags_booking_records`（预约）、`mags_booking_days`（设备时段）与 `mags_booking_limits`（限流）。三者的**客户端基础权限均选「无权限」**（ADMINONLY）。保留服务端身份的受控读写权限，勿向前端角色授予 `pgdoc_data` 的 SQL 权限。通过环境「鉴权策略」核对浏览器匿名登录取得的令牌可调用 `POST /v1/functions/equipment-booking`；对其他函数、集合和管理接口保持原有限制。PG 环境的 HTTP 入口使用 OPA。管理 CLI 调用成功后还须走浏览器验收。[集合权限](https://docs.cloudbase.net/database/postgresql/pg-doc-usage) · [OPA 与服务端授权](https://docs.cloudbase.net/database/postgresql/authorization-model)

### 3. 部署函数并导入

在控制台云函数页查看版本，或在 `DescribeEnvInfo` 返回值看 `Backend`。**cbf 是 V2，scf 是 V1**。以下两组命令均从网站仓库根目录开始，按实际版本选择一组。两种版本都选择普通事件函数，函数名 `equipment-booking`，入口 `index.main`。[腾讯版本说明](https://docs.cloudbase.net/cloud-function/v2)

**V2（cbf）**　在 Linux 与 Node.js 24 环境用下列命令安装运行依赖并打包。压缩包根目录必须直接含 `index.js`、`package.json` 和 `node_modules/`。在「云函数 → 新建云函数 → 通过代码包创建」上传该包，选择控制台提供的 Node.js 24.11 或 24.14。部署后在「函数配置 → 环境变量」打开 **API Key 设置**，选择该预约环境专用的服务端 API Key。平台向函数注入凭证，Node SDK 4.x 自动读取。此密钥仅供服务端，网页使用的 Publishable Key 另行配置。V2 从 0.5 核、1 GB 起，按包含实例保留时间的用量计费，核对该环境的套餐与可用资源点。[V2 部署](https://docs.cloudbase.net/cloud-function/v2/deploy) · [V2 凭证与计费](https://docs.cloudbase.net/cloud-function/v2)

```sh
cd _booking_service/cloudbase/function
npm ci --omit=dev
zip -qr ../equipment-booking-v2.zip index.js package.json package-lock.json node_modules
```

**V1（scf）**　使用 Node.js 20.19，在同一环境以函数角色的临时凭证访问数据。以下命令从仓库根目录执行，在云端安装依赖。腾讯套餐表列出 V1 免费函数限 3 秒、256 MB，演练时记录实际响应时间。

```sh
cd _booking_service/cloudbase
tcb fn deploy equipment-booking --dir ./function --runtime Nodejs20.19 --install-dependency true -e "$MAGS_ENV_ID"
```

两种版本均在函数的私密环境变量中设定 `BOOKING_SECRET`（迁移原预约须与旧 HMAC 密钥相同）、`BOOKING_ADMIN`（四位字符串，保留开头的零），切换准备阶段设 `BOOKING_READ_ONLY=true`。密钥、管理码、电话号码和预约私有备份只在受控环境中处理。浏览器若需要 Publishable Key，可复用已有公钥，或执行 `tcb env apikey create equipment-booking-browser -e "$MAGS_ENV_ID" --type publish_key`。只把 Publishable Key 放进网页。[函数部署](https://docs.cloudbase.net/cli-v1/functions/deploy) · [认证凭证](https://docs.cloudbase.net/authentication-v3/credential)

在管理员终端用 `tcb fn invoke equipment-booking -e "$MAGS_ENV_ID" -d '{"action":"calendar","device":"weak-field"}'` 试读。应返回业务状态 `200` 和 `body.devices.weak-field`，CLI 自身的调用成功不足以确认数据库正常。

按随附导入说明先用模拟数据演练。在最终迁移窗口冻结旧服务端写入，等候在途请求结束，再从权威数据库做完整私有导出。按顺序运行导入器的 `--check`、`--apply`、`--verify`，核对原预约总数、姓名、时段、旧预约码及两端的记录一致性。缺少旧校验密钥、快照或核对失败时，保留可恢复的旧服务，勿将空日历切换上线。

### 4. 在两个浏览器验收，再切换

用从本站来源发起的请求在大陆校园网与移动网络关闭代理测试。在只读目标或隔离演练环境核对七台设备、中英文页面和刷新后的旧记录。在可写演练环境用测试预约核对创建后立即显示姓名和时间、另一台设备可见、重叠请求只能成功一笔、正确预约码可以修改/取消、错误码被拒以及管理员输码前后界面。匿名浏览器直接查三个集合应被拒，公共日历返回的数据不得含电话、管理码或校验值。同时观察冷启动和写入用时是否超过所选套餐的函数时限。[HTTP 调用函数](https://docs.cloudbase.net/cloud-function/function-calls/http-api)

验收通过并完成最终清点后，将云函数的 `BOOKING_READ_ONLY` 调为 `false`，然后在仓库根 `_config.yml` 填入下列值并按原流程发布 GitHub Pages。公钥字段只在目标环境需要时填写。

```yaml
booking_backend: cloudbase
booking_cloudbase_env: <上海预约环境 ID>
booking_cloudbase_function: equipment-booking
booking_cloudbase_publishable_key: <此环境的 Publishable Key>
```

上线后从两种网络各回读一次。首次真实写入后若需回切，先暂停新端写入并对账，防止预约分散在两个系统。只读演练通过、账号授权成功、代码已经合并，都不能代替这次线上核验。
