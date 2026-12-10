(() => {
  const booking = document.querySelector('[data-weak-guest-form]');
  if (!booking) return;

  const top = booking.querySelector('.weak-top');
  const times = booking.querySelector('[data-slot-form]');
  const contact = booking.querySelector('#booking-contacts');
  const frameTemplate = contact.querySelector('[data-contact-frame]');
  const openFull = booking.querySelector('[data-original-form]');
  const baseUrl = openFull.href;
  const start = times.elements.start;
  const end = times.elements.end;
  const next = times.querySelector('[data-confirm-slot]');
  const change = times.querySelector('[data-edit-slot]');
  const en = booking.dataset.lang === 'en';
  const heading = times.querySelector('[data-slot-heading]');
  const initialHeading = heading.textContent;

  function setStage(showContacts) {
    contact.hidden = !showContacts;
    top.classList.toggle('has-slot', showContacts);
    start.readOnly = showContacts;
    end.readOnly = showContacts;
    next.hidden = showContacts;
    change.hidden = !showContacts;
    heading.textContent = showContacts ? (en ? 'Selected time slot' : '已选时段') : initialHeading;
  }

  // The explicit offset keeps the selected Beijing minute in every visitor's time zone.
  function feishuTime(value) {
    const [date, time] = value.split('T');
    return date + 'T' + time.slice(0, 5) + ':00+08:00';
  }

  times.addEventListener('input', () => end.setCustomValidity(''));
  times.addEventListener('submit', (event) => {
    event.preventDefault();
    if (start.readOnly) return;
    if (end.value <= start.value) {
      end.setCustomValidity(en ? 'Choose an end time after the start time.' : '结束时间须晚于开始时间。');
      end.reportValidity();
      return;
    }
    const share = new URL(baseUrl);
    const fields = [
      [booking.dataset.startQuestion, feishuTime(start.value)],
      [booking.dataset.endQuestion, feishuTime(end.value)]
    ];
    for (const [question, time] of fields) {
      share.searchParams.set('prefill_' + question, time);
      share.searchParams.set('hide_' + question, '1');
    }
    const frame = frameTemplate.content.firstElementChild.cloneNode(true);
    frame.src = share.href;
    openFull.href = share.href;
    contact.append(frame);
    setStage(true);
    frame.focus();
  });

  change.addEventListener('click', () => {
    const message = en
      ? 'Choose a different time? You will need to enter any unsubmitted contact details again. Existing bookings are kept.'
      : '重新选择时段后，需要重新填写尚未提交的联系方式。已提交的预约会保留。要继续吗？';
    if (!window.confirm(message)) return;
    contact.querySelector('iframe')?.remove();
    openFull.href = baseUrl;
    setStage(false);
    start.focus();
  });

  top.classList.add('is-enhanced');
  times.hidden = false;
  setStage(false);
})();
