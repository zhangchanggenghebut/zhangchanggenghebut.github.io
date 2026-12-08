---
layout: page
lang: zh-CN
title: "微弱磁场测量系统"
---
这套系统使用线圈产生测试磁场，使用锁相放大器读出传感器信号。磁屏蔽筒、线圈、电流源及读出设备按同一时段整套预约。

{% include instrument-usage-fee.html device="weak-field" %}

[查看日历并预约整套系统](/calendar_weak_field.html)

## 系统配置

{% assign system = site.data.testing_services.instruments | where: "id", "weak-field" | first %}
<ul>{% for component in system.components.zh %}<li>{{ component | escape }}</li>{% endfor %}</ul>
