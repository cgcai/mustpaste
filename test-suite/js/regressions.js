export function initRegressions() {
  // R02: Custom Ctrl+S shortcut
  window.__ctrlSCount = 0;
  const r02Mirror = document.getElementById('r02-ctrls-mirror');
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      window.__ctrlSCount += 1;
      r02Mirror.textContent = String(window.__ctrlSCount);
    }
  });

  // R03: Phone number formatter (must NOT be clobbered by fallback!)
  const r03 = document.getElementById('r03-phone-mask');
  r03.addEventListener('input', () => {
    const digits = r03.value.replace(/\D/g, '').slice(0, 10);
    if (digits.length > 6) {
      r03.value = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    } else if (digits.length > 3) {
      r03.value = `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    } else {
      r03.value = digits;
    }
  });

  // R04: Form events (input, change, submit)
  window.__r04Events = [];
  window.__r04SubmittedValue = null;
  const r04Form = document.getElementById('r04-form');
  const r04Input = document.getElementById('r04-input');
  r04Input.addEventListener('input', () => window.__r04Events.push('input'));
  r04Input.addEventListener('change', () => window.__r04Events.push('change'));
  r04Form.addEventListener('submit', (e) => {
    e.preventDefault();
    window.__r04Events.push('submit');
    window.__r04SubmittedValue = r04Input.value;
  });

  // R06: Global non-form paste listener (must still fire when document.body is focused)
  window.__r06GlobalPasteText = null;
  const r06Mirror = document.getElementById('r06-global-mirror');
  document.addEventListener('paste', (e) => {
    if (document.activeElement === document.body || document.activeElement === document.documentElement) {
      const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      window.__r06GlobalPasteText = text;
      r06Mirror.textContent = text || '(empty)';
    }
  });
}
