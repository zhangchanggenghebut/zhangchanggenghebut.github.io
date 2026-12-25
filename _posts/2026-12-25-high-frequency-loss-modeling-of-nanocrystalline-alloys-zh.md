---
layout: page
title: "孟文斌｜退火磁场方向为何会影响纳米晶合金的损耗预测？"
date: 2026-12-25 15:20:00 +0800
date_precision: day
lang: zh-CN
hidden: true
permalink: /zh/news/high-frequency-loss-modeling-of-nanocrystalline-alloys/
excerpt: "同样在 540 ℃ 退火，改变磁场方向，预测剩余损耗最准的模型也会变。河北工业大学团队从磁畴图像中找到了原因。"
---

同一种纳米晶合金，同样在 540 ℃ 退火。在正弦激励下，用传统复杂磁畴模型计算剩余损耗，纵向磁场退火样品的平均误差为 **8.83%**，横向磁场退火样品却达到 **18.87%**。为什么磁畴排列更规则，模型反而算得更不准？

河北工业大学磁测量与传感研究中心（MAGS）的研究团队在《电工技术学报》2026 年第 23 期发表了《纳米晶合金高频磁性能表征与损耗建模》。博士研究生孟文斌为第一作者，张长庚教授为通讯作者，李永建、岳帅超为共同作者。

#### 从磁畴图像看误差的来源

高频变压器工作时，铁心会发热。要估算这部分能量损耗，研究人员先从实测铁心损耗中扣除磁滞损耗和经典涡流损耗。余下的部分称为**剩余损耗**，它与磁畴之间的边界如何移动密切相关。这些边界就是畴壁。

团队将 20 μm 厚的铁基纳米晶带材分别在 500 ℃、540 ℃ 和 580 ℃ 下退火，每个温度都设置纵向磁场、无磁场和横向磁场三种条件。研究人员在室温下用正弦波和矩形波测试了这九组样品，并选取 540 ℃ 退火的三组样品比较损耗模型。

沿着下图每一行从左向右看，外加磁场逐渐增强。第一行中，纵向磁场退火样品的磁畴发生位移和翻转，逐渐改变取向。第三行中，横向磁场退火样品的畴壁有序移动，磁畴仍保持规则排列。

<figure style="margin:1.5rem auto;max-width:740px">
  <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=5"><img src="/assets/papers/2026/figures/nanocrystalline-annealing-domains.webp" alt="九幅磁畴显微图。随外加磁场增强，纵向磁场退火样品的磁畴重新取向，无磁场退火样品的磁畴分布无序，横向磁场退火样品保持规则排列。" width="1555" height="1190" loading="lazy" style="display:block;width:100%;height:auto"></a>
  <figcaption style="margin-top:.6rem;line-height:1.6;font-size:.95rem">论文图 10　从上到下依次为纵向磁场、无磁场和横向磁场退火样品。每幅图的标尺均为 200 μm。 <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=5">查看论文第 5 页</a></figcaption>
</figure>

#### 把畴壁运动的差异写进模型

在磁通密度幅值为 0.6 T 的正弦激励下，团队比较了周期、随机和复杂磁畴三种模型。对于纵向磁场和无磁场退火样品，传统复杂磁畴模型的平均误差最小。到了横向磁场退火样品，随机磁畴模型以 **9.40%** 的平均误差优于传统复杂磁畴模型。

团队对复杂磁畴模型做了两处改进。一是利用整个实测磁通密度范围的数据辨识特征场参数，让模型反映磁通密度、频率和占空比的影响。二是在涡流阻尼的基础上引入畴壁阻尼修正，描述不同退火条件下畴壁运动所受阻力的差异。

在上述正弦激励下，横向磁场退火样品的剩余损耗平均计算误差从 **18.87% 降至 6.80%**，降低了 12.07 个百分点。在矩形波激励下，改进模型对纵向磁场、无磁场和横向磁场退火样品的平均计算误差分别为 **7.12%、6.54% 和 7.74%**。

<figure style="margin:1.5rem auto;max-width:960px">
  <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=11"><img src="/assets/papers/2026/figures/nanocrystalline-rectangular-wave-errors.webp" alt="三幅误差分布图，横轴为占空比，纵轴为频率，颜色表示剩余损耗计算误差。" width="1830" height="545" loading="lazy" style="display:block;width:100%;height:auto"></a>
  <figcaption style="margin-top:.6rem;line-height:1.6;font-size:.95rem">论文图 19　矩形波激励下，改进模型的计算误差随频率和占空比变化。从左到右依次为纵向磁场、无磁场和横向磁场退火样品。 <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=11">查看论文第 11 页</a></figcaption>
</figure>

这项研究给高频磁芯设计提供了一个具体的判断依据。即使带材成分和厚度相同，更换退火工艺后，也应在目标频率和波形下重新核验损耗模型。磁畴图像可以帮助判断，原有模型对畴壁运动的假设是否仍然适用。

本研究获国家自然科学基金（52277008、52130710、92066206）和河北省自然科学基金（E2023202050、E2024202298）资助。

**论文题目**　纳米晶合金高频磁性能表征与损耗建模  
**作者**　孟文斌、张长庚（通讯作者）、李永建、岳帅超  
**期刊**　《电工技术学报》2026 年第 41 卷第 23 期，7982–7996 页

<a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf" download>下载论文全文（PDF，15 页）</a> · [DOI 10.19595/j.cnki.1000-6753.tces.252110](https://doi.org/10.19595/j.cnki.1000-6753.tces.252110) · [论文列表](/zh/papers/)
