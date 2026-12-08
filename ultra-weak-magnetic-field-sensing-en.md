---
layout: page
lang: en
title: "Ultra-Weak Magnetic Field Sensing System"
---
Use the coils to generate the test field and the lock-in amplifiers to read out the sensor signal. The magnetic shield, coils, current source and readout equipment share one booking calendar.

{% include instrument-usage-fee.html device="weak-field" %}

[View availability and book the system](/calendar_weak_field-en.html)

## System components

{% assign system = site.data.testing_services.instruments | where: "id", "weak-field" | first %}
<ul>{% for component in system.components.en %}<li>{{ component | escape }}</li>{% endfor %}</ul>
