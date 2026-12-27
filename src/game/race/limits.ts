// One race-length limit for the lobby, the page and the public history (#211).
export const MAX_RACE_LAPS = 50;
// The most cars in a race, solo and online. The lobby's selects in index.html list the numbers by hand
// (limits.test.ts compares them).
export const MAX_CARS = 11;
// What an uploaded or stored race log may hold: bounds the replay's work and the size of a history row.
export const MAX_LOGGED_ACTIONS = 2000;
