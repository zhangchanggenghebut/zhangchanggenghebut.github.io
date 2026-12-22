---
layout: page
title: "AI 会做题，老师怎么布置作业？张长庚教授受邀在电路原理课程虚拟教研室作报告"
date: 2026-12-21
date_precision: day
lang: zh-CN
hidden: true
permalink: /zh/news/ai-circuit-assignments-roundtable/
excerpt: "在清华大学朱桂萍教授主持的线上圆桌论坛上，张长庚以 MAGS Cup 压电微能量采集赛题为例，介绍如何把一道计算题改成开放式设计题，并通过现场追问了解学生的思考过程。"
---

2026 年 12 月 21 日晚，教育部电路原理课程虚拟教研室华北地区高校分室举办了以“AI 飞速发展背景下，电路课堂如何改变？”为主题的线上圆桌论坛。清华大学电机系朱桂萍教授主持论坛。河北工业大学电气工程学院张长庚教授受邀作题为《AI 会做题，老师怎么布置作业？——电路综合作业评估网站的实践》的报告。

<div class="report-photo-grid report-photo-single">
  <figure>
    <a href="/assets/news/2026/ai-circuit-assignments-roundtable/forum.jpg" aria-label="查看大图 · 张长庚教授的报告封面及张长庚、朱桂萍两位教授参加线上论坛的画面">
      <img src="/assets/news/2026/ai-circuit-assignments-roundtable/forum.jpg" width="1236" height="462" alt="张长庚教授的报告封面及张长庚、朱桂萍两位教授参加线上论坛的画面" decoding="async">
    </a>
    <figcaption>报告封面（左）与线上论坛画面。右上为报告人张长庚教授，右下为主持人朱桂萍教授。</figcaption>
  </figure>
</div>

在[今年 8 月的大连课程论坛](/zh/news/dalian-circuits-teaching-invited-talks/)上，张长庚介绍了教师与 AI 协同批改电路作业的实践。批改和统计同一批 132 份作业，教师用时从 394 分钟降至 72 分钟。这次，他从一道状态方程题谈起。即使学生写对了方程，如果把电感电流的参考方向反过来，学生能说清矩阵中哪些项要跟着变号吗？

## 从算出电容电压到设计取能电路

张长庚用同一个传感器供电问题，展示了两种出题方式。作为基础练习，教师给出整流电路和元件参数，请学生计算充电 2 秒后电容两端的电压。在 [MAGS Cup 电路设计竞赛](https://cup.mags-center.com/rlc?lang=zh)中，学生拿到的是一个 50 Hz 压电源和一份可用器件清单，任务是自行设计电路，让电容在 2 秒内存下尽可能多的能量。

调试赛题时，张长庚发现，在整流桥前串联一个几百亨的理想电感，仿真得分就能提高。按压电源的 20 nF 等效电容估算，在 50 Hz 下实现串联谐振约需 **507 H** 的电感，而清单中最大的电感只有 **220 μH**。能否让小电感只在电压峰值附近短暂接通？学生可以借助 AI 提出方案、生成仿真网表，再逐一改变参数，用波形检验自己的预测。

<div class="report-photo-grid report-photo-single">
  <figure>
    <a href="/assets/news/2026/ai-circuit-assignments-roundtable/cup.jpg" aria-label="查看大图 · MAGS Cup 低通滤波器设计与压电微能量采集两道赛题">
      <img src="/assets/news/2026/ai-circuit-assignments-roundtable/cup.jpg" width="1363" height="564" alt="MAGS Cup 低通滤波器设计与压电微能量采集两道赛题" loading="lazy" decoding="async">
    </a>
    <figcaption>报告中展示的 MAGS Cup 电路设计赛题。右侧为压电微能量采集题。</figcaption>
  </figure>
</div>

## 效率更高，为什么只排第二？

在试行榜单上，张长庚自己的电路方案平均效率比第一名高出 5 个多百分点，却因储能得分较低排在第二。这一结果也成了他设计课堂追问的素材。

张长庚建议，为关键作业安排一次“成熟性测试”，由学生现场解释自己的设计，教师随机追问。比如，两套电路从电源获得的能量一样多吗？要看哪两条波形才能算出输入能量？如果输入能量相同，效率更高的电路还会存下更少的能量吗？

他希望把批改作业省下来的时间用来听学生讲清楚，为什么要改第二版，又是怎么知道自己改对了。
