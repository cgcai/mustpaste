import { getRuleUsageBadge } from '../../shared/format.js';
import { el } from '../shared/dom.js';

export function createMatchingRulesView(listEl, handlers) {
  let editingRuleId = null;
  let pendingFocusToggleId = null;

  function render(rules) {
    listEl.innerHTML = '';

    if (!rules || rules.length === 0) {
      listEl.appendChild(
        el('li', {
          className: 'rule-empty',
          textContent: 'No rules match this site. MustPaste is not injected.',
        })
      );
      return;
    }

    let editInputToFocus = null;
    let toggleToFocus = null;

    for (const rule of rules) {
      const usage = getRuleUsageBadge(rule);

      const cb = el('input', {
        type: 'checkbox',
        className: 'rule-toggle',
        checked: Boolean(rule.enabled),
        title: rule.enabled ? 'Disable rule' : 'Enable rule',
        'aria-label': `Toggle rule ${rule.pattern}`,
        onChange: () => {
          pendingFocusToggleId = rule.id;
          handlers.onToggle(rule.id, cb.checked);
        },
      });
      if (pendingFocusToggleId === rule.id) {
        toggleToFocus = cb;
      }

      const mainRow = el('div', { className: 'rule-main-row' }, [
        cb,
        el('div', { className: 'rule-text-col' }, [
          el('span', { className: 'rule-pattern', textContent: rule.pattern, title: rule.pattern }),
          el('div', { className: 'rule-meta-row' }, [
            el('span', {
              className: usage.chipClass,
              textContent: usage.chipText,
              title: usage.title,
            }),
          ]),
        ]),
        el('div', { className: 'rule-actions' }, [
          el('button', {
            type: 'button',
            className: 'rule-edit',
            textContent: 'Edit',
            title: 'Edit rule pattern',
            'aria-label': `Edit rule ${rule.pattern}`,
            onClick: () => {
              editingRuleId = editingRuleId === rule.id ? null : rule.id;
              render(rules);
            },
          }),
          el('button', {
            type: 'button',
            className: 'rule-delete',
            textContent: '×',
            title: 'Delete rule',
            'aria-label': `Delete rule ${rule.pattern}`,
            onClick: () => {
              if (editingRuleId === rule.id) editingRuleId = null;
              handlers.onDelete(rule.id);
            },
          }),
        ]),
      ]);

      const children = [mainRow];

      if (editingRuleId === rule.id) {
        const input = el('input', {
          type: 'text',
          className: 'rule-edit-input',
          value: rule.pattern,
          spellcheck: false,
          'aria-label': 'Edit rule pattern',
          onKeydown: (ev) => {
            if (ev.key === 'Escape') {
              ev.preventDefault();
              editingRuleId = null;
              render(rules);
            }
          },
        });
        editInputToFocus = input;
        const errEl = el('div', { className: 'rule-edit-error', hidden: true });

        const editForm = el(
          'form',
          {
            className: 'rule-edit-form',
            noValidate: true,
            onSubmit: async (ev) => {
              ev.preventDefault();
              errEl.hidden = true;
              const res = await handlers.onSaveEdit(rule.id, input.value);
              if (!res || !res.ok) {
                errEl.textContent = (res && res.error) || 'Invalid pattern.';
                errEl.hidden = false;
                return;
              }
              editingRuleId = null;
              await handlers.onAfterSave();
            },
          },
          [
            el('div', { className: 'rule-edit-row' }, [
              input,
              el('button', { type: 'submit', className: 'rule-edit-save', textContent: 'Save' }),
              el('button', {
                type: 'button',
                className: 'rule-edit-cancel',
                textContent: 'Cancel',
                onClick: () => {
                  editingRuleId = null;
                  render(rules);
                },
              }),
            ]),
            errEl,
          ]
        );
        children.push(editForm);
      }

      listEl.appendChild(
        el(
          'li',
          {
            className: 'rule-item ' + (rule.enabled ? 'rule-active' : 'rule-disabled'),
            dataset: { ruleId: rule.id },
          },
          children
        )
      );
    }

    if (editInputToFocus) {
      queueMicrotask(() => editInputToFocus.focus());
    } else if (toggleToFocus) {
      pendingFocusToggleId = null;
      queueMicrotask(() => toggleToFocus.focus());
    }
  }

  return { render };
}
