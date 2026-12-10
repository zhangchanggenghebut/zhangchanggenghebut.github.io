# 微弱磁场设备预约接口

访客在设备网页填入起止时间、姓名、电话。此独立 HTTP 云函数使用应用身份将预约写进指定的飞书多维表格。公开月历的标题包含姓名和北京时间，电话单独写入管理员可见的电话字段。函数仅提供新增操作。

## 配置飞书

1. 在飞书开放平台创建自建应用，申请「新增记录」权限（`base:record:create`），使权限在当前租户生效。把应用添加为目标多维表格的协作者，授予在预约表创建记录的权限。[新增记录 API](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/create)
2. 在部署平台的服务端环境变量中设置下表的四项。应用密钥只在服务端保存。独立多维表格地址中的 `/base/<app_token>` 标识底表。如果地址为 `/wiki/<node_token>`，由有权限的管理员通过 `GET /open-apis/wiki/v2/spaces/get_node?token=<node_token>` 查询节点，核对 `data.node.obj_type` 为 `bitable`，取 `data.node.obj_token`。`shrcn…` 的分享链接用于访客访问。`?table=tbl…` 中的值是目标数据表 ID。[飞书云文档资源标识](https://open.feishu.cn/document/server-docs/docs/docs-overview)

| 环境变量 | 用途 |
| --- | --- |
| `FEISHU_APP_ID` | 自建应用的 App ID |
| `FEISHU_APP_SECRET` | 自建应用的 App Secret |
| `FEISHU_APP_TOKEN` | 多维表格实际 `app_token` |
| `FEISHU_TABLE_ID` | 微弱磁场预约所在的数据表 ID |

默认字段为 `Text`（主字段，保存姓名与时段）、`Date`（开始）、`Date 2`（结束）和 `Phone Number`（电话）。部署平台可用 `FEISHU_NAME_FIELD`、`FEISHU_START_FIELD`、`FEISHU_END_FIELD`、`FEISHU_PHONE_FIELD` 覆盖各列名。将两个日期字段设为含时分、GMT+8。公开只读月历允许展示标题、开始与结束时间，并隐藏电话。不要向访客开放底表或编辑权限。

## 部署腾讯 CloudBase

使用 Node.js 24，在本目录执行：

```sh
node --test index.test.js
chmod +x scf_bootstrap
zip /tmp/weak-field-bookings.zip scf_bootstrap index.js feishu.js
```

1. 在合适地域的 CloudBase 环境创建独立的 **V2 HTTP 云函数**（如 `weak-field-bookings`），上传压缩包，在函数内配置上述环境变量。压缩包根目录须有可执行的 `scf_bootstrap`。服务监听 `0.0.0.0:9000`，只用 Node 内置模块。函数需能访问 `accounts.feishu.cn` 和 `open.feishu.cn`。[CloudBase HTTP 云函数](https://docs.cloudbase.net/cloud-function/v2/http-function)
2. 在「HTTP 网关 → 路由管理」将 HTTPS 路径 `/weak-field-bookings` 指向这个函数，允许匿名 `POST` 和 `OPTIONS`。应用接受该路径或被网关去掉路由前缀后的 `/`。允许的浏览器来源为 `https://zhangchanggenghebut.github.io`。若网关统一设置跨域，确保响应中该来源只出现一次，允许 `Content-Type`，并关闭响应缓存和请求正文日志。核对账户免费额度、公网域名限制和所选地域的计费后再启用。[HTTP 访问与路由](https://docs.cloudbase.net/service/access-cloud-function)
3. 在微弱磁场网页配置此公开 HTTPS 接口的完整地址。验收时先用未登录浏览器从主页提交一条获准的测试预约，核对返回 `record_id`、底表同 ID 记录及月历内容，再指向正式入口。其余设备独立配置。

其他支持服务端 JavaScript 的托管环境可复用 `feishu.js` 的 `createBookingService({env})`。它返回一个接收下述对象的异步函数，宿主负责 HTTP、来源和限流处理。

## 请求、回执与重试

浏览器向公开接口发送 JSON，键为 `device`（固定 `weak-field`）、`start_at`、`end_at`、`name`、`phone`、`request_id`（UUID v4）。两项时间采用 ISO 8601 和 `+08:00`，例如 `2027-01-20T09:00:00+08:00`。开始须晚于当前时间，结束须晚于开始。服务端换算 Unix 毫秒写入日期列。

飞书返回 HTTP 成功、`code: 0` 和非空记录 ID 时，接口返回 HTTP 200 和 `{"record_id":"…"}`。400 表示输入有误，409 表示同一请求编号已用于另一组数据，429 表示请稍后重试。502/503 表示未确认写入或配置尚未就绪。回执丢失但仍未到预约开始时间时，保持原数据和原 UUID 重试，函数会将它传作飞书的 `client_token`。若已到开始时间，由管理员查底表核对。独立预约使用不同的 UUID，时段重叠需单独核查。

函数限制每个运行实例每分钟 30 次 POST、每个请求 4 KiB。跨域策略约束浏览器，接口仍允许匿名请求。需要多实例统一限流时配置网关限频。响应和应用日志均不包含访客电话或姓名。
