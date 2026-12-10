# 现有设备预约的切换

本目录的导入器仅在受信任的管理员环境运行。新建的 CloudBase 环境选择境内 PostgreSQL，在控制台 Document 编辑器先启用 Document 插件（pgdoc）。该插件为 PostgreSQL 提供文档 API。导入前用模拟数据验证该环境的多文档事务和回滚、服务端身份、限权以及读回。对于旧的传统文档型环境，可按兼容接口操作。[创建环境的变更公告](https://docs.cloudbase.net/changelog/updates/document-database-create-option-removed) · [PG 模式与 SDK 版本](https://docs.cloudbase.net/quick-start/pg-overview)

## 切换顺序

1. 在选定的境内环境创建 `mags_booking_records`、`mags_booking_days`、`mags_booking_limits` 三个专用集合。将三个集合的客户端权限显式设为「无权限 / ADMINONLY」，云函数使用服务端身份读写。允许本站的匿名访客调用预约函数，不开放其他资源。用独立环境中的同名集合演练，并在克隆中验证备份可恢复。PG 文档接口本身不提供文档库级备份回档，可采用目标 PostgreSQL 实例支持的私有备份功能或受保护的全量导出。[集合权限](https://docs.cloudbase.net/database/data-permission) · [数据导入与导出](https://docs.cloudbase.net/database/manage)
2. 限定维护窗口，停止旧后端的 create、edit、cancel 并等待在途请求完成，保留旧日历查询。须在实际写入端执行维护开关；已打开的旧页面也能直接发请求。把新域名的公开写入保持关闭，直至最终清点完成。已上线网站在维护窗口前继续使用同一数据库。
3. 由管理员在旧服务端完全冻结后，读取 `equipment_booking` 的全量记录及独立 `COUNT(*)`，包含以往月份。保留源私有备份。只需导出 id、device、day、start、end、owner、phone（老数据可为 null）、location、notes、revision、verifier。材料在加密且限制访问的传输通道中送给操作者；私有备份、身份凭据、导入目录和临时文件须在 GitHub Pages 源码及其静态发布目录之外。旧 PIN 校验按原 UUID 和原 `BOOKING_SECRET` 计算 HMAC-SHA256。已遮盖的托管密钥不能通过读取设置取回。若无原值，在了解两端归属并获得迁移授权后，由原服务端向指定目标密钥接收端作一次性受认证的密钥交接。旧端和新端均可从同一个受管密钥源注入。不可从公共日历或手机号重建原四位码；若旧密钥无法交接，应保留原服务并由站主决定旧预约管理方式。
4. 将同一 `BOOKING_SECRET` 注入新后端及执行导入的受保护进程；管理员管理码单独通过私密设置注入。使用云函数锁定的同一版本 `@cloudbase/node-sdk`；本实现锁定 4.2.2。导入在有目标环境读写权限的服务角色环境或受保护的临时凭据环境运行。`CLOUDBASE_ENV_ID` 指向准备切换的专用环境，`CLOUDBASE_REGION` 填写对应地域。云外私有操作进程使用 SDK 识别的短期 STS 环境变量 `TENCENTCLOUD_SECRETID`、`TENCENTCLOUD_SECRETKEY`、`TENCENTCLOUD_SESSIONTOKEN`。凭据不放入命令行或仓库。
5. 执行下面的校验、导入与独立复核。导入对每笔私有记录和对应设备/日索引使用一个事务。中断后可用**相同的已冻结来源**重跑。目标有未知或已变化的数据，导入将停止以便核对。源冻结前的演练和正式导入应使用不同目标，防止撤销过的预约被误重新导入。
6. 验证七台设备、两种语言、私人管理权限和其他访问者看到的占用情况。用得到持有人授权的旧测试预约核对原四位码，特别是跨日期修改、时段冲突和取消。在大陆常用网络测试访客读写，再开启新服务的公开写入并切换页面配置。旧写入继续返回维护状态，阻止浏览器缓存中的旧页面形成双写。若新端已接受写入，再回切前须冻结新端并对账。

## 导入格式及命令

若已取得正式授权且已把冻结源恢复为私有 SQLite 副本，可在受信任的源端操作机使用下列转换器。通过权限受限的进程环境注入原密钥 `SOURCE_BOOKING_SECRET`，输出到私有备份目录中的新文件。它只读打开副本，在同一读事务中独立计数并导出记录。D1 导出的 SQL 文本需先恢复到隔离 SQLite 副本。

```sh
umask 077
python3 export-frozen.py "$FROZEN_SQLITE" > "$PRIVATE_SNAPSHOT"
```

若从其他受认证的管理路径导出，原服务端生成下面的 JSON 结构。仅在原服务端利用真实生产密钥计算 keyCheck，不将密钥写入文件。count 来自同次冻结数据的独立计数。设备、日期和时间遵循现有格式，日期和时段按北京时间解释。

```json
{
  "version": 1,
  "count": 1,
  "keyCheck": "<HMAC-SHA256(原密钥, UTF-8 字符串 HEBUT equipment booking cutover v1) 的小写十六进制>",
  "records": [
    {
      "id": "<原预约 UUID>", "device": "weak-field", "day": "2026-12-10",
      "start": "12:00", "end": "13:00", "owner": "<原预约人>",
      "phone": null, "notes": "", "location": "",
      "revision": 1, "verifier": "<原 64 位小写十六进制校验值>"
    }
  ]
}
```

```sh
npm ci --omit=dev --prefix ../function
node import-bookings.cjs --check < "$PRIVATE_SNAPSHOT"
node import-bookings.cjs --apply < "$PRIVATE_SNAPSHOT"
node import-bookings.cjs --verify < "$PRIVATE_SNAPSHOT"
```

`--check` 只作本地格式、密钥、重复和重叠校验。`--apply` 写入并读回。`--verify` 单独检查两套集合中每个字段、每个时段及总数。终端只报告数量或错误分类。完成后按站主的数据保留策略处置临时私有副本。
