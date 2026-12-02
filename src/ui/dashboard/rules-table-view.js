import { formatRelativeTime, getRuleUsageBadge } from '../../shared/format.js';
import { getLastUsedTimestamp } from '../../shared/rule-model.js';
import { el } from '../shared/dom.js';

export function createRulesTableView(tbodyEl, handlers) {
  let editingId = null;
  let editErrorMsg = '';

  function isEditing() {
    return editingId !== null;
  }

  function render({ visibleRules, totalRuleCount, tester }) {
    tbodyEl.innerHTML = '';

    if (visibleRules.length === 0) {
      tbodyEl.appendChild(
        el('tr', {}, [
          el('td', {
            colSpan: 6,
            className: 'empty-cell',
            textContent:
              totalRuleCount === 0
                ? 'No rules configured yet. Add a domain or URL pattern above to opt in.'
                : 'No rules match your current search/filter criteria.',
          }),
        ])
      );
      return;
    }

    for (const rule of visibleRules) {
      const isUrlMatch = tester.active && tester.matchedIds.has(rule.id);
      const isCollision = isUrlMatch && rule.enabled && tester.enabledMatchCount > 1;
      const rowClasses = [];
      if (!rule.enabled) rowClasses.push('row-disabled');
      if (isCollision) rowClasses.push('row-url-match', 'row-url-collision');
      else if (isUrlMatch) rowClasses.push('row-url-match');

      const toggleCb = el('input', {
        type: 'checkbox',
        className: 'dash-rule-toggle',
        checked: Boolean(rule.enabled),
        title: rule.enabled ? 'Disable rule' : 'Enable rule',
        onChange: () => handlers.onToggle(rule.id, toggleCb.checked),
      });

      const isRowEditing = editingId === rule.id;
      let editPatternInput = null;
      let editNoteInput = null;
      let patternContent;

      if (isRowEditing) {
        editPatternInput = el('input', {
          type: 'text',
          className: 'input input-mono dash-edit-pattern',
          value: rule.pattern,
          spellcheck: false,
        });
        editNoteInput = el('input', {
          type: 'text',
          className: 'input dash-edit-note',
          value: rule.note || '',
          placeholder: 'Optional note',
        });
        patternContent = el('div', { className: 'edit-inputs' }, [
          editPatternInput,
          editNoteInput,
          editErrorMsg
            ? el('div', { className: 'dash-edit-error', textContent: editErrorMsg })
            : null,
        ]);
      } else {
        patternContent = el('div', { className: 'pattern-cell' }, [
          el('div', { className: 'pattern-line' }, [
            el('span', { className: 'dash-rule-pattern', textContent: rule.pattern }),
            isUrlMatch
              ? el('span', {
                  className:
                    'match-badge ' +
                    (isCollision ? 'match-badge-collision' : 'match-badge-ok'),
                  textContent: isCollision ? 'Collision' : 'Matches URL',
                })
              : null,
          ]),
          rule.note ? el('span', { className: 'dash-rule-note', textContent: rule.note }) : null,
        ]);
      }

      const usage = getRuleUsageBadge(rule);
      const lastTs = getLastUsedTimestamp(rule);
      const lastTitle = lastTs
        ? (() => {
            try {
              return new Date(lastTs).toLocaleString();
            } catch (_) {
              return '';
            }
          })()
        : '';

      const actionButtons = isRowEditing
        ? [
            el('button', {
              type: 'button',
              className: 'btn-row btn-row-save dash-btn-save',
              textContent: 'Save',
              onClick: async () => {
                const res = await handlers.onSaveEdit(
                  rule.id,
                  editPatternInput.value,
                  editNoteInput.value
                );
                if (!res || !res.ok) {
                  editErrorMsg = (res && res.error) || 'Failed to update rule.';
                  handlers.onRequestRender();
                  return;
                }
                editingId = null;
                editErrorMsg = '';
                await handlers.onAfterSave();
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn-row dash-btn-cancel',
              textContent: 'Cancel',
              onClick: () => {
                editingId = null;
                editErrorMsg = '';
                handlers.onRequestRender();
              },
            }),
          ]
        : [
            el('button', {
              type: 'button',
              className: 'btn-row dash-btn-edit',
              textContent: 'Edit',
              onClick: () => {
                editingId = rule.id;
                editErrorMsg = '';
                handlers.onRequestRender();
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn-row btn-row-danger dash-btn-delete',
              textContent: 'Delete',
              onClick: () => handlers.onDelete(rule.id),
            }),
          ];

      tbodyEl.appendChild(
        el(
          'tr',
          { className: rowClasses.join(' '), dataset: { ruleId: rule.id } },
          [
            el('td', {}, [toggleCb]),
            el('td', {}, [patternContent]),
            el('td', {}, [el('span', { className: usage.pillClass, textContent: usage.pillText })]),
            el('td', {}, [
              el('div', {
                className:
                  'dash-rule-neutralized' + (rule.neutralizedCount > 0 ? ' has-hits' : ''),
                textContent: String(rule.neutralizedCount || 0),
              }),
              el('div', {
                className: 'dash-rule-visits',
                textContent: `${rule.matchCount || 0} visit${rule.matchCount === 1 ? '' : 's'}`,
              }),
            ]),
            el('td', {}, [
              el('span', {
                className: 'last-used',
                textContent: formatRelativeTime(lastTs || null),
                title: lastTitle,
              }),
            ]),
            el('td', {}, [el('div', { className: 'actions-group' }, actionButtons)]),
          ]
        )
      );
    }
  }

  return { render, isEditing };
}
