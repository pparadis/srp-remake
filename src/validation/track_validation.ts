import type { TrackData } from '../game/types/track';
import { MAIN_LANES, PIT_LANE, PIT_SPEED } from '../game/constants';
import { MAX_CARS } from '../game/race/limits';
import { must } from '../game/must';

/** The closest two cells may be (the lanes are 24 apart on the bundled tracks). */
const MIN_CELL_DISTANCE = 20;

export function validateTrack(track: TrackData): string[] {
  const errors: string[] = [];
  const cells = track.cells ?? [];
  const byId = new Map<string, (typeof cells)[number]>();
  const byLane = new Map<number, typeof cells>();
  const byZoneLane = new Map<string, (typeof cells)[number]>();

  for (const cell of cells) {
    if (byId.has(cell.id)) errors.push(`duplicate cell id: ${cell.id}`);
    byId.set(cell.id, cell);
    const laneArr = byLane.get(cell.laneIndex) ?? [];
    laneArr.push(cell);
    byLane.set(cell.laneIndex, laneArr);
    // pit cells carry the zone beside them, which two of them may share
    if (cell.laneIndex === PIT_LANE) continue;
    const key = `${cell.zoneIndex}:${cell.laneIndex}`;
    if (byZoneLane.has(key)) errors.push(`duplicate zone/lane pair: ${key}`);
    byZoneLane.set(key, cell);
  }

  if (track.lanes !== 4) errors.push(`track.lanes must be 4, got ${track.lanes}`);

  for (const cell of cells) {
    if (cell.laneIndex < 0 || cell.laneIndex > 3) {
      errors.push(`invalid laneIndex ${cell.laneIndex} on ${cell.id}`);
    }
    if (cell.zoneIndex < 1) errors.push(`invalid zoneIndex ${cell.zoneIndex} on ${cell.id}`);
    if (!Number.isInteger(cell.forwardIndex) || cell.forwardIndex < 0) {
      errors.push(`invalid forwardIndex ${cell.forwardIndex} on ${cell.id}`);
    }
    for (const nextId of cell.next ?? []) {
      if (!byId.has(nextId)) errors.push(`missing next cell ${nextId} referenced by ${cell.id}`);
    }
  }

  // Contiguous zone indices for each main lane.
  for (const lane of MAIN_LANES) {
    const laneCells = byLane.get(lane) ?? [];
    const zones = laneCells.map((c) => c.zoneIndex).sort((a, b) => a - b);
    if (zones.length === 0) continue;
    const base = must(zones[0], 'first zone');
    for (let i = 0; i < zones.length; i += 1) {
      const expected = base + i;
      if (zones[i] !== expected) {
        errors.push(
          `lane ${lane} zone indices not contiguous: expected ${expected}, got ${zones[i]}`
        );
        break;
      }
    }
  }

  // Spine lane checks (lane 1).
  const spineLane = 1;
  const spineCells = byLane.get(spineLane) ?? [];
  if (spineCells.length === 0) {
    errors.push('spine lane 1 has no cells');
  } else {
    const spineStarts = spineCells.filter((c) => (c.tags ?? []).includes('START_FINISH'));
    if (spineStarts.length !== 1) {
      errors.push(`spine lane must have exactly 1 START_FINISH, got ${spineStarts.length}`);
    }
    const spineForward = spineCells.map((c) => c.forwardIndex).sort((a, b) => a - b);
    for (let i = 0; i < spineForward.length; i += 1) {
      if (spineForward[i] !== i) {
        errors.push(`spine lane forwardIndex not contiguous at ${i}: got ${spineForward[i]}`);
        break;
      }
    }
    const spineMax = spineCells.length - 1;
    for (const cell of cells) {
      if (cell.forwardIndex < 0 || cell.forwardIndex > spineMax) {
        errors.push(
          `forwardIndex ${cell.forwardIndex} out of spine range 0..${spineMax} on ${cell.id}`
        );
      }
    }
  }

  // Pit invariants.
  const pitEntry = cells.filter((c) => (c.tags ?? []).includes('PIT_ENTRY'));
  const pitExit = cells.filter((c) => (c.tags ?? []).includes('PIT_EXIT'));
  if (pitEntry.length !== 1) errors.push(`expected 1 PIT_ENTRY, got ${pitEntry.length}`);
  if (pitExit.length !== 1) errors.push(`expected 1 PIT_EXIT, got ${pitExit.length}`);
  for (const c of pitEntry) {
    if (c.laneIndex !== PIT_LANE) errors.push(`PIT_ENTRY must be in lane ${PIT_LANE}: ${c.id}`);
  }
  const pitLine = cells.filter((c) => (c.tags ?? []).includes('PIT_LINE'));
  if (pitLine.length !== 1) errors.push(`expected 1 PIT_LINE, got ${pitLine.length}`);
  for (const c of pitLine) {
    if (c.laneIndex !== PIT_LANE) errors.push(`PIT_LINE must be in lane ${PIT_LANE}: ${c.id}`);
    // A car must be able to come from a cell before the line, so it cannot be the entry itself.
    if ((c.tags ?? []).includes('PIT_ENTRY')) {
      errors.push(`PIT_LINE cannot be the PIT_ENTRY cell: ${c.id}`);
    }
  }
  for (const c of pitExit) {
    if (c.laneIndex !== PIT_LANE) errors.push(`PIT_EXIT must be in lane ${PIT_LANE}: ${c.id}`);
  }
  for (const c of cells) {
    if ((c.tags ?? []).includes('PIT_BOX') && c.laneIndex !== PIT_LANE) {
      errors.push(`PIT_BOX must be in lane ${PIT_LANE}: ${c.id}`);
    }
  }

  // Spine lane forwardIndex monotonicity along next[].
  if (spineCells.length > 0) {
    const start = spineCells.find((c) => (c.tags ?? []).includes('START_FINISH')) ?? spineCells[0];
    const visited = new Set<string>();
    let current: (typeof cells)[number] | undefined = start;
    let steps = 0;
    const expectedNext = (v: number, max: number) => (v + 1 > max ? 0 : v + 1);
    const spineMax = spineCells.length - 1;
    while (current && !visited.has(current.id) && steps <= spineCells.length) {
      visited.add(current.id);
      const nextSame = (current.next ?? [])
        .map((id) => byId.get(id))
        .find((c) => c && c.laneIndex === spineLane);
      if (!nextSame) break;
      const expected = expectedNext(current.forwardIndex, spineMax);
      if (nextSame.forwardIndex !== expected) {
        errors.push(
          `spine forwardIndex jump ${current.id} -> ${nextSame.id} expected ${expected}, got ${nextSame.forwardIndex}`
        );
        break;
      }
      current = nextSame;
      steps += 1;
    }
  }

  // The driving lane of the pits: one chain from PIT_ENTRY to PIT_EXIT, forwardIndex rising by one.
  const pitCells = byLane.get(PIT_LANE) ?? [];
  const isBox = (c: (typeof cells)[number]) => (c.tags ?? []).includes('PIT_BOX');
  const driving = new Set(pitCells.filter((c) => !isBox(c)).map((c) => c.id));
  for (const id of driving) {
    const ahead = (byId.get(id)?.next ?? []).filter((n) => driving.has(n));
    if (ahead.length > 1) errors.push(`pit cell ${id} has multiple pit next links`);
  }
  if (pitEntry.length === 1 && pitExit.length === 1) {
    const exitId = must(pitExit[0], 'pit exit').id;
    const visited = new Set<string>();
    let current = must(pitEntry[0], 'pit entry').id;
    while (!visited.has(current) && driving.has(current)) {
      const cell = must(byId.get(current), 'pit cell');
      if (cell.forwardIndex !== visited.size) {
        errors.push(
          `pit forwardIndex on ${current}: expected ${visited.size}, got ${cell.forwardIndex}`
        );
      }
      visited.add(current);
      const ahead = cell.next.find((n) => driving.has(n));
      if (current === exitId || !ahead) break;
      current = ahead;
    }
    if (current !== exitId) {
      errors.push('pit chain does not reach PIT_EXIT from PIT_ENTRY');
    } else if (visited.size !== driving.size) {
      errors.push(
        `pit lane length mismatch: chain has ${visited.size}, pit lane has ${driving.size}`
      );
    } else if ((visited.size - 1) % PIT_SPEED !== 1) {
      // steps from the entry to a box and from the box to the exit, each rounded up to whole turns
      errors.push(
        `pit lane of ${visited.size} cells: with a limit of ${PIT_SPEED} the boxes do not cost the same turns`
      );
    }
  }

  // One box per car (#332): entered from the cell before it, left onto the cell in front of the next one.
  const boxes = pitCells.filter(isBox);
  const numbers = boxes.map((c) => c.box ?? 0).sort((a, b) => a - b);
  if (numbers.length !== MAX_CARS || numbers.some((n, i) => n !== i + 1)) {
    errors.push(`expected boxes 1 to ${MAX_CARS}, got ${numbers.join(', ')}`);
  }
  for (const box of boxes) {
    const into = cells.filter((c) => c.next.includes(box.id));
    const out = box.next.map((id) => byId.get(id));
    if (
      into.length !== 1 ||
      out.length !== 1 ||
      !driving.has(into[0]?.id ?? '') ||
      !driving.has(out[0]?.id ?? '') ||
      into[0]?.forwardIndex !== box.forwardIndex - 1 ||
      out[0]?.forwardIndex !== box.forwardIndex + 1
    ) {
      errors.push(`box ${box.id} is not entered and left diagonally forward`);
    }
  }

  // Lane change constraints for main lanes.
  for (const cell of cells) {
    if (!MAIN_LANES.includes(cell.laneIndex as (typeof MAIN_LANES)[number])) continue;
    for (const nextId of cell.next ?? []) {
      const nextCell = byId.get(nextId);
      if (!nextCell) continue;
      if (nextCell.laneIndex === PIT_LANE) continue;
      const diff = Math.abs(nextCell.laneIndex - cell.laneIndex);
      if (diff > 1) {
        errors.push(`invalid lane change from ${cell.id} to ${nextId}`);
      }
    }
  }

  // Two cells on top of each other: lanes that cross or lie too close in a bend (a track made from a centre line).
  for (let i = 0; i < cells.length; i += 1) {
    const a = must(cells[i], 'cell');
    for (let j = i + 1; j < cells.length; j += 1) {
      const b = must(cells[j], 'cell');
      if (Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) < MIN_CELL_DISTANCE) {
        errors.push(`cells ${a.id} and ${b.id} are closer than ${MIN_CELL_DISTANCE}`);
      }
    }
  }

  return errors;
}
