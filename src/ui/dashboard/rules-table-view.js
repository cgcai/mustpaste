import { formatRelativeTime, getRuleUsageBadge } from '../../shared/format.js';
import { getLastUsedTimestamp } from '../../shared/rule-model.js';
import { el } from '../shared/dom.js';

export function createRulesTableView(tbodyEl, handlers) {
  let editingId = null;
  let editErrorMsg = '';
  let draftPattern = null;
  let draftNote = null;
  let pendingFocusToggleId = null;

  function isEditing() {
    return editingId !== null;
  }

  function clearEditState() {
    editingId = null;
    editErrorMsg = '';
    draftPattern = null;
    draftNote = null;
  }

  function render({ visibleRules, totalRuleCount, tester }) {
    const scrollWrap = tbodyEl.closest ? tbodyEl.closest('.table-wrap') : null;
    const prevScrollTop = scrollWrap ? scrollWrap.scrollTop : 0;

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

    let editInputToFocus = null;
    let toggleToFocus = null;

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
        'aria-label': `Toggle rule ${rule.pattern}`,
        onChange: () => {
          pendingFocusToggleId = rule.id;
          handlers.onToggle(rule.id, toggleCb.checked);
        },
      });
      if (pendingFocusToggleId === rule.id) {
        toggleToFocus = toggleCb;
      }

      const isRowEditing = editingId === rule.id;
      let editPatternInput = null;
      let editNoteInput = null;
      let patternContent;

      const commitEdit = async () => {
        if (!editPatternInput || !editNoteInput) return;
        draftPattern = editPatternInput.value;
        draftNote = editNoteInput.value;
        const res = await handlers.onSaveEdit(rule.id, draftPattern, draftNote);
        if (!res || !res.ok) {
          editErrorMsg = (res && res.error) || 'Failed to update rule.';
          handlers.onRequestRender();
          return;
        }
        clearEditState();
        await handlers.onAfterSave();
      };

      const cancelEdit = () => {
        clearEditState();
        handlers.onRequestRender();
      };

      const onEditKeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          commitEdit();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          cancelEdit();
        }
      };

      if (isRowEditing) {
        editPatternInput = el('input', {
          type: 'text',
          className: 'input input-mono dash-edit-pattern',
          value: draftPattern !== null ? draftPattern : rule.pattern,
          spellcheck: false,
          'aria-label': 'Edit rule pattern',
          onInput: (ev) => {
            draftPattern = ev.target.value;
          },
          onKeydown: onEditKeydown,
        });
        editNoteInput = el('input', {
          type: 'text',
          className: 'input dash-edit-note',
          value: draftNote !== null ? draftNote : rule.note || '',
          placeholder: 'Optional note',
          'aria-label': 'Edit rule note',
          onInput: (ev) => {
            draftNote = ev.target.value;
          },
          onKeydown: onEditKeydown,
        });
        editInputToFocus = editPatternInput;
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
              onClick: commitEdit,
            }),
            el('button', {
              type: 'button',
              className: 'btn-row dash-btn-cancel',
              textContent: 'Cancel',
              onClick: cancelEdit,
            }),
          ]
        : [
            el('button', {
              type: 'button',
              className: 'btn-row dash-btn-edit',
              textContent: 'Edit',
              'aria-label': `Edit rule ${rule.pattern}`,
              onClick: () => {
                editingId = rule.id;
                editErrorMsg = '';
                draftPattern = rule.pattern;
                draftNote = rule.note || '';
                handlers.onRequestRender();
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn-row btn-row-danger dash-btn-delete',
              textContent: 'Delete',
              'aria-label': `Delete rule ${rule.pattern}`,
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

    if (scrollWrap) {
      scrollWrap.scrollTop = prevScrollTop;
    }
    if (editInputToFocus) {
      queueMicrotask(() => editInputToFocus.focus());
    } else if (toggleToFocus) {
      pendingFocusToggleId = null;
      queueMicrotask(() => toggleToFocus.focus());
    }
  }

  return { render, isEditing };
}
