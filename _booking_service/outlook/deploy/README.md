# 将弱磁设备预约接口部署到 Linux

本目录用于一台由实验室控制的 Linux 主机。需要 systemd、Python 3.11 或更新版本、OpenSSL、Caddy 2，以及解析到该主机的域名。学生访问该域名的 HTTPS 接口。主机需能连接微软登录服务和 Microsoft Graph。以下命令从仓库的 `_booking_service/outlook` 目录执行。

## 安装单设备验收服务

```sh
getent passwd mags-booking >/dev/null || sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin mags-booking
sudo install -d -m 0755 /opt/mags-booking
sudo install -m 0644 *.py /opt/mags-booking/
sudo install -d -m 0700 /etc/mags-booking
sudo install -d -m 0700 -o mags-booking -g mags-booking /var/lib/mags-booking-pilot
sudo install -m 0644 deploy/mags-booking-pilot.service /etc/systemd/system/
sudo systemctl daemon-reload
```

首次配置时创建私有环境文件和测试实例专用的随机签名密钥。以后升级代码时保留这份文件。

```sh
sudo sh -ec 'set -C; umask 077; { cat "$1"; printf "BOOKING_SECRET="; openssl rand -hex 32; } > /etc/mags-booking/pilot.env' sh deploy/pilot.env.example
sudoedit /etc/mags-booking/pilot.env
```

填写微软应用的 `OUTLOOK_CLIENT_ID` 和四位 `BOOKING_ADMIN`。把 `BOOKING_ORIGIN` 设为实际预约预览页的源（含 HTTPS，无路径或末尾斜杠）。到正式迁移时请使用主文档的旧预约签名密钥和独立数据库。

把下面的示例名称改成个人 Outlook 中弱磁日历的实际名称，然后运行：

```sh
sudo -u mags-booking sh -c 'umask 077; set -C; cat > /var/lib/mags-booking-pilot/names.json' <<'JSON'
{"weak-field":"弱磁设备日历"}
JSON
```

在自己的终端运行以下两个命令。第一个会提示在微软登录页面输入设备码，同意授权后再执行第二个。SQLite、日历映射和令牌都留在主机私有目录。

```sh
sudo systemd-run --quiet --wait --collect --pty -p User=mags-booking -p Group=mags-booking -p EnvironmentFile=/etc/mags-booking/pilot.env /usr/bin/python3 -B /opt/mags-booking/authorize.py login
sudo systemd-run --quiet --wait --collect --pty -p User=mags-booking -p Group=mags-booking -p EnvironmentFile=/etc/mags-booking/pilot.env /usr/bin/python3 -B /opt/mags-booking/authorize.py map
sudo systemctl enable --now mags-booking-pilot
```

## 开通 HTTPS 并核对

1. 在 DNS 将实际预约接口域名指向主机，开放 TCP 80、443。预约进程监听本机 `127.0.0.1:8081`。
2. 把 `pilot.Caddyfile` 复制到 `/etc/caddy/mags-booking.caddy`，将 `booking.example.invalid` 改成实际域名。编辑现有 `/etc/caddy/Caddyfile`，在最外层添加一行 `import /etc/caddy/mags-booking.caddy`。模板适用于 Caddy 直接接收访客连接的部署，Caddy 会覆盖发给预约进程的访客地址头。
3. 运行 `sudo caddy validate --config /etc/caddy/Caddyfile`。验证通过后运行 `sudo systemctl enable --now caddy` 和 `sudo systemctl reload caddy`。Caddy 会为符合条件的域名申请并续期 HTTPS 证书。[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)
4. 将弱磁预览页的预约接口设为实际域名下的 `/v1/bookings`。先在国内网络打开页面，确认月历显示正常。在 `pilot.env` 中把 `BOOKING_READ_ONLY` 改成 `false`，执行 `sudo systemctl restart mags-booking-pilot`。用未登录 Outlook 的浏览器窗口从网页提交一条测试预约，再在 Outlook 核对设备、姓名、时段。从网页用预约码改期，核对另一浏览器里的月历。正式迁移步骤见[预约服务说明](../README.md)。

重启主机后，`mags-booking-pilot` 和 `caddy` 会由 systemd 启动。备份 `/etc/mags-booking/pilot.env` 和 `/var/lib/mags-booking-pilot/` 时，先停止预约服务或使用支持 SQLite 的一致性备份。令牌、密钥和数据库应保存在受控备份中。
