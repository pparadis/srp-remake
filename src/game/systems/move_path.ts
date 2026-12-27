import { INNER_MAIN_LANE, PIT_LANE } from '../constants';
import { must } from '../must';
import { routeCells } from './movement_system';
import type { TrackIndex } from './track_index';

// Price cap of the engine search used for drawing: above every move cap, so a legal move is always found.
const PRICED_MAX_STEPS = 12;

/**
 * The cells a car drives through from `fromCellId` to `toCellId`, both included, for drawing it (a glide, a preview, a
 * trail). Visual only. The route the engine prices (`routeCells`) when its search reaches the target; else the shortest walk on `next[]` that never crosses a `blocked` cell, with the fewest lane changes
 * among the shortest, under the movement search's traversal rules (pit entry only from lane 1, the pit lane only from
 * the pit lane; a sideways step is a cell walked, which is how a go-round rejoins its lane). The engine does not
 * record a route, so a pit or squeeze move can still differ from what it was charged, never from where it ended.
 * `blocked` is the cells holding cars (the start cell is ignored; a target is never one). With no such walk it returns `[from, to]` (a straight
 * line), so a caller always has something to draw.
 */
export function movePath(
  trackIndex: TrackIndex,
  fromCellId: string,
  toCellId: string,
  blocked: ReadonlySet<string> = new Set()
): string[] {
  const { cellMap } = trackIndex;
  if (fromCellId === toCellId) return [fromCellId];
  if (!cellMap.has(fromCellId) || !cellMap.has(toCellId)) return [fromCellId, toCellId];
  // The pit entry ends a move from the track (#329). A target in the pit lane may be several turns away (a skipped
  // server state), though: its way there runs along the pit lane.
  const throughPit = cellMap.get(toCellId)?.laneIndex === PIT_LANE;
  // nobody drives through a box: only a car's own one starts or ends a move
  const closed = new Set(blocked);
  for (const box of trackIndex.pitBoxes.values()) {
    if (box.id !== fromCellId && box.id !== toCellId) closed.add(box.id);
  }
  // the route the engine prices, when its search reaches the target (not pit lane or squeeze moves)
  const priced = routeCells(trackIndex, fromCellId, toCellId, closed, PRICED_MAX_STEPS, throughPit);
  if (priced) return priced;
  const pitEndsRoute = !throughPit && cellMap.get(fromCellId)?.laneIndex !== PIT_LANE;

  const steps = new Map<string, number>([[fromCellId, 0]]);
  const changes = new Map<string, number>([[fromCellId, 0]]);
  const parent = new Map<string, string>();
  const queue = [fromCellId];
  for (let head = 0; head < queue.length; head += 1) {
    const id = must(queue[head], 'queued cell id');
    if (id === toCellId) break;
    const cell = must(cellMap.get(id), 'queued cell');
    if (pitEndsRoute && cell.laneIndex === PIT_LANE) continue;
    for (const nextId of cell.next) {
      const next = cellMap.get(nextId);
      if (!next || closed.has(nextId)) continue;
      if ((next.tags ?? []).includes('PIT_ENTRY') && cell.laneIndex !== INNER_MAIN_LANE) continue;
      if (
        next.laneIndex === PIT_LANE &&
        cell.laneIndex !== PIT_LANE &&
        !(next.tags ?? []).includes('PIT_ENTRY')
      ) {
        continue;
      }
      const nextSteps = must(steps.get(id), 'steps of a queued cell') + 1;
      const nextChanges =
        must(changes.get(id), 'lane changes of a queued cell') +
        (next.laneIndex === cell.laneIndex ? 0 : 1);
      const seen = steps.get(nextId);
      if (seen === undefined) {
        steps.set(nextId, nextSteps);
        changes.set(nextId, nextChanges);
        parent.set(nextId, id);
        queue.push(nextId);
      } else if (seen === nextSteps && nextChanges < must(changes.get(nextId), 'lane changes')) {
        // another shortest walk with fewer lane changes (its cell is still queued, so its own successors follow it)
        changes.set(nextId, nextChanges);
        parent.set(nextId, id);
      }
    }
  }
  if (!parent.has(toCellId)) return [fromCellId, toCellId];

  const path = [toCellId];
  for (let id = toCellId; id !== fromCellId;) {
    id = must(parent.get(id), 'parent on the path');
    path.push(id);
  }
  return path.reverse();
}
