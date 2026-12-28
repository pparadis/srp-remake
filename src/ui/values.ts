// "96%", "-14%", "x1.05", "<0.1", "~18", "P3", "8s": a number with the sign and the unit that belong to it
const VALUE = /([-+~<xP]?\d+(?:\.\d+)?(?:%|s\b)?)/;

/**
 * The game's own sentence with its numbers in `<b class="val">`, so they stand out from the words (#348). For text the
 * game wrote only: a player's name can hold digits too.
 */
export function withValues(text: string): Array<string | HTMLElement> {
  // split on a group puts the numbers at the odd places
  return text.split(VALUE).map((part, i) => {
    if (i % 2 === 0) return part;
    const value = document.createElement('b');
    value.className = 'val';
    value.textContent = part;
    return value;
  });
}
