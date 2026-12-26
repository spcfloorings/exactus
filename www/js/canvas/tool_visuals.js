// Live overlay visuals for the drawing and annotation tools (Phases 2.2-2.3):
// turns the active tool, draft and pointer state into the { preview, markers,
// snap } object consumed by render.js setOverlay. Pure view math: no DOM, no
// storage. Snap and ortho always go through the viewport so they follow
// state.js. The Pared tool additionally snaps both ends (and its live preview)
// to existing wall endpoints within WALL_VERTEX_SNAP_PX so chained walls share
// exact vertices; the chain anchor itself is excluded.

import {
  ANNOTATION_TOOL_IDS,
  DEFAULT_OPENING_TYPE,
  DIMENSION_DEFAULT_OFFSET_FT,
  WALL_DEFAULT_FACES,
  WALL_DEFAULT_HEIGHT_FT,
  WALL_DEFAULT_THICKNESS_FT,
  WALL_VERTEX_SNAP_PX,
  findWallEndpointSnap,
} from './tools.js';
import { computeOpeningPlacement, OPENING_HIT_TOLERANCE_PX } from './openings.js';

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

// toolId: select | room | wall | line | rect | freehand | dimension | opening
//         | ink | arrow | ellipse | dotted | stamp
// draft: { tool:'room', points } | { tool:'wall'|'line'|'rect'|'dimension', anchor } | null
// pointer: { mode:'rect-drag', anchor, current } | { mode:'freehand', samples }
//          | { world:{x,y} } (opening press) | null
// cursor: world point under a hovering mouse/pen (null for touch or outside)
// drawing: live drawing (needed to preview openings against existing walls)
// openingType: 'door' | 'window' (type chosen for the Vano tool)
// annotation: overlay { preview, markers, snap } already resolved by
//             annotation_tools.getPreview() for the annotation markup tools
//             (live ink strokes, mark shape drags/drafts and stamp ghost).
export function computeToolVisuals({
  toolId,
  draft,
  pointer,
  cursor,
  viewport,
  drawing = null,
  openingType = DEFAULT_OPENING_TYPE,
  annotation = null,
}) {
  const hasCursor = Boolean(cursor);
  if (!toolId || toolId === 'select') return { preview: null, markers: [], snap: null };
  if (ANNOTATION_TOOL_IDS.includes(toolId)) {
    if (annotation && typeof annotation === 'object') {
      return {
        preview: annotation.preview || null,
        markers: Array.isArray(annotation.markers) ? annotation.markers : [],
        snap: annotation.snap || null,
      };
    }
    return { preview: null, markers: [], snap: null };
  }
  const view = viewport.getView ? viewport.getView() : null;
  const scale = view && view.scalePxPerFt ? view.scalePxPerFt : 1;
  const wallVertexTolerance = WALL_VERTEX_SNAP_PX / (scale || 1);

  if (toolId === 'opening') {
    const point = pointer && pointer.world ? pointer.world : cursor;
    if (!point || !drawing) return { preview: null, markers: [], snap: null };
    const placement = computeOpeningPlacement(drawing, openingType, point, OPENING_HIT_TOLERANCE_PX / (scale || 1));
    // Only valid placements get a preview: an overlapping or out-of-bounds spot
    // shows nothing and explains itself with a notice when tapped.
    if (!placement || !placement.valid) return { preview: null, markers: [], snap: null };
    return {
      preview: { kind: 'opening', element: placement.element },
      markers: [],
      snap: copyPoint(placement.point),
    };
  }

  if (toolId === 'freehand') {
    if (pointer && pointer.mode === 'freehand') {
      return {
        preview: {
          kind: 'shape',
          element: { type: 'freehand', points: pointer.samples.map(copyPoint), closed: false },
        },
        markers: [],
        snap: null,
      };
    }
    return { preview: null, markers: [], snap: null };
  }

  if (toolId === 'rect' && pointer && pointer.mode === 'rect-drag') {
    const a = pointer.anchor;
    const b = pointer.current || a;
    return {
      preview: { kind: 'shape', element: { type: 'rect', points: [copyPoint(a), copyPoint(b)], closed: true } },
      markers: [copyPoint(a)],
      snap: copyPoint(b),
    };
  }

  if (toolId === 'room') {
    const points = draft && draft.tool === 'room' ? draft.points : [];
    if (!points.length) {
      return { preview: null, markers: [], snap: hasCursor ? viewport.snap(cursor) : null };
    }
    const last = points[points.length - 1];
    const next = hasCursor ? viewport.snapAndConstrain(last, cursor) : last;
    const path = points.map(copyPoint);
    if (hasCursor) path.push(copyPoint(next));
    return {
      preview: {
        kind: 'shape',
        element: { type: 'polyline', points: path, closed: path.length >= 3 },
      },
      markers: points.map(copyPoint),
      snap: hasCursor ? copyPoint(next) : null,
    };
  }

  if (toolId === 'wall' || toolId === 'line') {
    const isWall = toolId === 'wall';
    if (!draft || draft.tool !== toolId) {
      const vertexSnap = isWall && hasCursor
        ? findWallEndpointSnap(drawing, cursor, wallVertexTolerance)
        : null;
      const startSnap = hasCursor ? (vertexSnap || viewport.snap(cursor)) : null;
      return { preview: null, markers: [], snap: startSnap };
    }
    const a = draft.anchor;
    const endSnap = isWall && hasCursor
      ? findWallEndpointSnap(drawing, cursor, wallVertexTolerance, a)
      : null;
    const b = hasCursor ? (endSnap || viewport.snapAndConstrain(a, cursor)) : a;
    const preview = isWall
      ? {
        kind: 'wall',
        element: {
          a: copyPoint(a),
          b: copyPoint(b),
          thickness: WALL_DEFAULT_THICKNESS_FT,
          height: WALL_DEFAULT_HEIGHT_FT,
          faces: WALL_DEFAULT_FACES,
        },
      }
      : {
        kind: 'shape',
        element: { type: 'line', points: [copyPoint(a), copyPoint(b)], closed: false },
      };
    return { preview, markers: [copyPoint(a)], snap: hasCursor ? copyPoint(b) : null };
  }

  if (toolId === 'dimension') {
    if (!draft || draft.tool !== 'dimension') {
      return { preview: null, markers: [], snap: hasCursor ? viewport.snap(cursor) : null };
    }
    const a = draft.anchor;
    const b = hasCursor ? viewport.snapAndConstrain(a, cursor) : a;
    return {
      preview: {
        kind: 'dimension',
        element: { a: copyPoint(a), b: copyPoint(b), offset: DIMENSION_DEFAULT_OFFSET_FT },
      },
      markers: [copyPoint(a)],
      snap: hasCursor ? copyPoint(b) : null,
    };
  }

  if (toolId === 'rect') {
    if (!draft || draft.tool !== 'rect') {
      return { preview: null, markers: [], snap: hasCursor ? viewport.snap(cursor) : null };
    }
    const a = draft.anchor;
    const b = hasCursor ? viewport.snap(cursor) : a;
    return {
      preview: { kind: 'shape', element: { type: 'rect', points: [copyPoint(a), copyPoint(b)], closed: true } },
      markers: [copyPoint(a)],
      snap: hasCursor ? copyPoint(b) : null,
    };
  }

  return { preview: null, markers: [], snap: null };
}
