// Drawing tool rail of the 2D editor: vertical, icon-only touch buttons
// grouped with separators (Selección / Dibujo / Vanos y cotas / Anotar).
// Each button keeps an inline SVG icon, an aria-label with the tool name and
// the subtle [data-tip] hint handled by ui/tips.js (hover with mouse/pen,
// long press on touch), and reflects the active tool through aria-pressed.
// Group names come from canvas/tools.js. The "Anotar" group shows the direct
// Pluma button plus a "+" toggle that opens the submenu with Flecha, Elipse,
// Línea punteada and Símbolo (ui/annotation_menu.js); the "+" toggle is
// pressed while one of those submenu tools is active.

import { el } from '../core/dom.js';
import { TOOL_GROUPS, getTool } from '../canvas/tools.js';
import { icon } from './icons.js';
import { createAnnotationMenu } from './annotation_menu.js';

const MARKUP_GROUP_ID = 'markup';
const MARKUP_DIRECT_TOOL = 'ink';

export function createToolPanel({ onSelect }) {
  const buttons = new Map();
  let annotationMenu = null;

  function selectTool(toolId) {
    if (typeof onSelect === 'function') onSelect(toolId);
  }

  function makeButton(tool) {
    const node = el('button', {
      type: 'button',
      class: 'tool-btn',
      'data-tool': tool.id,
      'data-tip': tool.tip,
      'aria-pressed': tool.id === 'select' ? 'true' : 'false',
      'aria-label': tool.label,
      on: {
        click: () => selectTool(tool.id),
      },
    }, icon(tool.icon, 22));
    buttons.set(tool.id, node);
    return node;
  }

  const rail = el('div', {
    class: 'tool-panel',
    role: 'toolbar',
    'aria-label': 'Herramientas de dibujo',
    'aria-orientation': 'vertical',
  });

  for (const group of TOOL_GROUPS) {
    const items = el('div', { class: 'tool-group__items' });
    if (group.id === MARKUP_GROUP_ID) {
      // Direct Pluma button + "+" submenu with the remaining markup tools.
      annotationMenu = createAnnotationMenu({ onSelect: selectTool });
      const direct = getTool(MARKUP_DIRECT_TOOL);
      if (direct) items.appendChild(makeButton(direct));
      items.appendChild(annotationMenu.toggle);
      items.appendChild(annotationMenu.menu);
    } else {
      for (const toolId of group.tools) {
        const tool = getTool(toolId);
        if (tool) items.appendChild(makeButton(tool));
      }
    }
    rail.appendChild(el('div', {
      class: 'tool-group',
      role: 'group',
      'aria-label': group.label,
      'data-group': group.id,
    }, items));
  }

  // Marks one tool as active; pass null when no drawing tool is active (pan).
  function setActive(toolId) {
    for (const [id, node] of buttons) {
      node.setAttribute('aria-pressed', id === toolId ? 'true' : 'false');
    }
    if (annotationMenu) annotationMenu.setActive(toolId);
  }

  function getButton(toolId) {
    return buttons.get(toolId) || null;
  }

  return { element: rail, buttons, setActive, getButton };
}
