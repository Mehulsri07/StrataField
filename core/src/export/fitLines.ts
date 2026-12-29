/**
 * Fits text into a box `width` wide without ever cutting it short: the letters shrink from `size`
 * to `smallest`, and what is still too long goes on to the lines below.
 */
export function fitLines(text: string, width: number, size: number, smallest: number, widthOf: (text: string, size: number) => number): { lines: string[]; size: number } {
  let at = size;
  while (at > smallest && widthOf(text, at) > width) at = Math.max(smallest, at - 0.5);
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (widthOf(joined, at) <= width) { line = joined; continue; }
    if (line) lines.push(line);
    // One word wider than the whole box is broken where the line ends.
    while (word.length > 1 && widthOf(word, at) > width) {
      let n = word.length - 1;
      while (n > 1 && widthOf(word.slice(0, n), at) > width) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  return { lines: line ? [...lines, line] : lines, size: at };
}
