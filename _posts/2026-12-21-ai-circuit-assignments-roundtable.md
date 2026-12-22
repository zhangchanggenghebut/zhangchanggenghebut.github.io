---
layout: post
title: "Changgeng Zhang gives invited talk on designing circuits assignments in the age of AI"
date: 2026-12-21
date_precision: day
lang: en
permalink: /2026/12/21/ai-circuit-assignments-roundtable
categories: Conferences
tags: [Academic conferences, Teaching]
excerpt: "At a roundtable chaired by Prof. Guiping Zhu of Tsinghua University, Zhang showed how a capacitor charging problem became an open-ended design challenge and how follow-up questions can reveal what students understand."
---

On 21 December 2026, Prof. Changgeng Zhang of the School of Electrical Engineering at Hebei University of Technology gave an invited talk at an online roundtable on how rapid advances in AI are changing the circuits classroom. The North China branch of the Ministry of Education’s Virtual Teaching and Research Office for Principles of Electric Circuits organised the event. Prof. Guiping Zhu of Tsinghua University’s Department of Electrical Engineering chaired the discussion.

Zhang’s talk was titled *When AI Can Solve the Problems, What Should Teachers Assign? Lessons from an Online Platform for Assessing Circuit Design*.

<div class="report-photo-grid report-photo-single">
  <figure>
    <a href="/assets/news/2026/ai-circuit-assignments-roundtable/forum.jpg" aria-label="View full size · Title slide and video views of Changgeng Zhang and Guiping Zhu at the roundtable">
      <img src="/assets/news/2026/ai-circuit-assignments-roundtable/forum.jpg" width="1236" height="462" alt="Title slide and video views of Changgeng Zhang and Guiping Zhu at the roundtable" decoding="async">
    </a>
    <figcaption>The title slide (left), speaker Prof. Changgeng Zhang (top right) and moderator Prof. Guiping Zhu (bottom right).</figcaption>
  </figure>
</div>

At a [teaching forum in Dalian in August](/2026/08/03/dalian-circuits-teaching-invited-talks), Zhang described how working with AI reduced the time he spent grading and compiling results for 132 assignments from 394 minutes to 72. This time, he asked what a correct answer reveals about a student’s understanding. If a student writes down the right state equations and the instructor then reverses the reference direction of the inductor current, can the student explain which entries in the matrix change sign?

## From calculating a voltage to designing a circuit

Zhang presented two ways to set a problem about powering a sensor. In a conventional exercise, students receive a rectifier circuit and component values and calculate the capacitor voltage after two seconds. In the [MAGS Cup circuit design competition](https://cup.mags-center.com/rlc?lang=en), students start with a 50 Hz piezoelectric source and a list of available components. They design a circuit that stores as much energy as possible in the capacitor in those same two seconds.

While testing the challenge, Zhang improved his simulation score by placing a large ideal inductor in series ahead of the bridge rectifier. With a source capacitance of 20 nF, series resonance at 50 Hz would require about **507 H**. The largest inductor on the list was **220 μH**. Could a designer switch a small inductor into the circuit for just a few microseconds near a voltage peak? Students can use AI to suggest circuits and generate simulation netlists, then vary one parameter at a time and check their predictions against the waveforms.

<div class="report-photo-grid report-photo-single">
  <figure>
    <a href="/assets/news/2026/ai-circuit-assignments-roundtable/cup.jpg" aria-label="View full size · MAGS Cup circuit design challenges shown in the presentation">
      <img src="/assets/news/2026/ai-circuit-assignments-roundtable/cup.jpg" width="1363" height="564" alt="MAGS Cup circuit design challenges shown in the presentation" loading="lazy" decoding="async">
    </a>
    <figcaption>The two MAGS Cup tasks shown in the talk were low-pass filter design (left) and piezoelectric energy harvesting (right).</figcaption>
  </figure>
</div>

## Why did the more efficient circuit come second?

Zhang’s design beat the leading entry on the trial leaderboard by more than five percentage points in average efficiency. It still came second because it scored lower on stored energy. Zhang used the result to illustrate how an instructor could probe a student’s reasoning.

He proposed a short oral assessment for key assignments. Students would explain their own designs and respond to questions on the spot. Did the two circuits draw the same amount of energy from the source? Which two waveforms would you need to calculate the input energy? If both circuits received the same input energy, could the more efficient one still store less?

Zhang would like to spend some of the time saved on grading listening to students explain why they built a second version and how they knew it worked better.
