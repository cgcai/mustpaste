import { getRuleUsageStatus } from '../../shared/rule-model.js';

export function createKpiView(elements) {
  function render({ rules, globalEnabled }) {
    const total = rules.length;
    const enabled = rules.filter((r) => r.enabled).length;
    const disabled = total - enabled;
    const totalNeutralized = rules.reduce((acc, r) => acc + (r.neutralizedCount || 0), 0);
    const used = rules.filter((r) => getRuleUsageStatus(r) === 'used').length;
    const unused = rules.filter((r) => getRuleUsageStatus(r) === 'unused').length;

    elements.kpiTotal.textContent = String(total);
    elements.kpiEnabledSub.textContent = `${enabled} enabled · ${disabled} disabled`;
    elements.kpiNeutralized.textContent = String(totalNeutralized);
    elements.kpiUsed.textContent = String(used);
    elements.kpiUnused.textContent = String(unused);

    elements.toggleGlobal.checked = Boolean(globalEnabled);
    elements.globalStatus.textContent = globalEnabled ? 'Protection Active' : 'All Rules Paused';
    elements.globalStatus.className =
      'global-status ' + (globalEnabled ? 'status-active' : 'status-paused');
  }

  return { render };
}
