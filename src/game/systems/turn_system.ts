export interface TurnState {
  order: number[];
  index: number;
}

export function getCurrentCarId(state: TurnState): number | null {
  if (state.order.length === 0) return null;
  return state.order[state.index] ?? null;
}

export function advanceTurn(state: TurnState): void {
  if (state.order.length === 0) return;
  state.index = (state.index + 1) % state.order.length;
}
