export function updateScoreboard() {
  const cards = document.querySelectorAll('.card[data-test]');
  let passed = 0;
  cards.forEach((card) => {
    if (card.dataset.status === 'pass') passed += 1;
  });
  const passedEl = document.getElementById('score-passed');
  const totalEl = document.getElementById('score-total');
  if (passedEl) passedEl.textContent = String(passed);
  if (totalEl) totalEl.textContent = String(cards.length);
}

export function markCard(testId, status) {
  const card = document.querySelector(`.card[data-test="${testId}"]`);
  if (!card) return;
  card.dataset.status = status;
  const badge = card.querySelector('.badge');
  if (badge) {
    badge.className = 'badge badge-' + status;
    badge.textContent = status === 'pass' ? 'Pass' : status === 'blocked' ? 'Blocked' : 'Ready';
  }
  updateScoreboard();
}

export function watchForPass(el, testId, getter) {
  const read = getter || (() => el.value);
  const handler = () => {
    const val = read();
    if (val && val.length > 1) markCard(testId, 'pass');
    else markCard(testId, 'ready');
  };
  el.addEventListener('input', handler);
  el.addEventListener('change', handler);
}
