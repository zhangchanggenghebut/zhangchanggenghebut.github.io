(() => {
  const frame = document.getElementById('booking-app');
  if (!frame) return;
  const origin = new URL(frame.src).origin;
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const message = event.data;
    if (message?.type !== 'mags-booking:resize' || !Number.isFinite(message.height)) return;
    if (message.height >= 200 && message.height <= 5000) frame.style.height = `${Math.ceil(message.height)}px`;
  });
})();
