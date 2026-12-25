---
layout: post
title: "Wenbin Meng — Why the annealing field matters for predicting losses in nanocrystalline alloys"
date: 2026-12-25 15:20:00 +0800
date_precision: day
lang: en
permalink: /2026/12/25/high-frequency-loss-modeling-of-nanocrystalline-alloys
categories: Papers
tags: [Nanocrystalline alloys, Magnetic domains, Core loss]
excerpt: "Changing the direction of the magnetic field during annealing changed which model best predicted excess loss. Images of moving domain walls help explain why."
---

For the same nanocrystalline alloy annealed at 540 °C, the conventional complex domain model gave an average error of **8.83%** in excess loss under sinusoidal excitation when the annealing field ran along the ribbon. With the field applied across the ribbon, the error rose to **18.87%**. Why was the model less accurate when the magnetic domains were more orderly?

Researchers at the Center for Magnetic Measurements and Sensing (MAGS), Hebei University of Technology, report their findings in the December 2026 issue of *Transactions of China Electrotechnical Society*. Doctoral researcher Wenbin Meng is the first author and Professor Changgeng Zhang is the corresponding author. Yongjian Li and Shuaichao Yue co-authored the paper.

#### What the domain images reveal

Some of the energy a high-frequency transformer draws turns into heat in its core. To study where that energy goes, the researchers subtracted hysteresis loss and classical eddy current loss from the measured core loss. The remaining component, called **excess loss**, is closely linked to the motion of the boundaries between magnetic domains. These boundaries are known as domain walls.

The team annealed 20 μm thick iron-based nanocrystalline ribbons at 500, 540 and 580 °C. At each temperature, they applied a longitudinal field, no field or a transverse field. They tested all nine sets of samples at room temperature under sinusoidal and rectangular-wave excitation and selected the three sets annealed at 540 °C to compare loss models.

In each row below, the applied field increases from left to right. In the top row, domains in the longitudinally annealed sample shift and reverse as the field increases. In the bottom row, domain walls in the transversely annealed sample move while the domains retain their regular arrangement.

<figure style="margin:1.5rem auto;max-width:740px">
  <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=5"><img src="/assets/papers/2026/figures/nanocrystalline-annealing-domains.webp" alt="Nine micrographs show reorientation in the top row, irregular domains in the middle row and ordered domain motion in the bottom row." width="1555" height="1190" loading="lazy" style="display:block;width:100%;height:auto"></a>
  <figcaption style="margin-top:.6rem;line-height:1.6;font-size:.95rem">Figure 10 from the paper. From top to bottom, the ribbons were annealed in a longitudinal field, in zero field and in a transverse field. Each scale bar represents 200 μm. <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=5">View page 5 of the paper</a></figcaption>
</figure>

#### Accounting for resistance to domain wall motion

Under sinusoidal excitation at a peak flux density of 0.6 T, the researchers compared the periodic, random and complex domain models. The conventional complex domain model gave the lowest average error for samples annealed in a longitudinal field or without a field. For the transversely annealed sample, the random domain model performed better, with an average error of **9.40%**.

The researchers made two changes to the complex domain model. They used the full measured range of flux densities to identify the characteristic field parameter, accounting for the effects of flux density, frequency and duty cycle. They also added a domain wall damping correction to the eddy current damping term to account for differences in resistance to wall motion after annealing.

Under the same sinusoidal excitation, the average error in excess loss for the transversely annealed sample fell **from 18.87% to 6.80%**, a drop of 12.07 percentage points. Under rectangular-wave excitation, the improved model gave average errors of **7.12%, 6.54% and 7.74%** for samples annealed in a longitudinal field, in zero field and in a transverse field, respectively.

<figure style="margin:1.5rem auto;max-width:960px">
  <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=11"><img src="/assets/papers/2026/figures/nanocrystalline-rectangular-wave-errors.webp" alt="Three maps show the error in excess loss by duty cycle on the horizontal axis and frequency on the vertical axis." width="1830" height="545" loading="lazy" style="display:block;width:100%;height:auto"></a>
  <figcaption style="margin-top:.6rem;line-height:1.6;font-size:.95rem">Figure 19 from the paper. Error in calculated excess loss as a function of frequency and duty cycle under rectangular-wave excitation. The panels show longitudinal, zero-field and transverse annealing from left to right. <a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf#page=11">View page 11 of the paper</a></figcaption>
</figure>

For engineers designing high-frequency cores, the results point to a practical check. When the annealing process changes, it is worth testing the loss model again at the intended frequency and waveform, even if the alloy composition and ribbon thickness stay the same. Domain images can help show whether the model’s assumptions about wall motion still hold.

The National Natural Science Foundation of China (52277008, 52130710 and 92066206) and the Natural Science Foundation of Hebei Province (E2023202050 and E2024202298) supported this work.

**Paper**　High-Frequency Magnetic Characterization and Loss Modeling of Nanocrystalline Alloys  
**Authors**　Wenbin Meng, Changgeng Zhang (corresponding author), Yongjian Li and Shuaichao Yue  
**Journal**　Transactions of China Electrotechnical Society, 41(23), 7982–7996 (2026). In Chinese with an English abstract.

<a href="/assets/papers/2026/high-frequency-loss-modeling-of-nanocrystalline-alloys.pdf" download>Download the paper (PDF, 15 pages)</a> · [DOI 10.19595/j.cnki.1000-6753.tces.252110](https://doi.org/10.19595/j.cnki.1000-6753.tces.252110) · [Publications](/papers)
