import { describe, it, expect } from 'vitest';
import { fitLines } from './fitLines';

// Every letter is half as wide as it is tall.
const fit = (text: string) => fitLines(text, 50, 10, 8, (s, size) => s.length * size * 0.5);

describe('fitLines', () => {
  it('leaves short text alone, then shrinks, then goes on to the next line', () => {
    expect(fit('Zone 3')).toEqual({ lines: ['Zone 3'], size: 10 });
    expect(fit('Zone 3 East')).toEqual({ lines: ['Zone 3 East'], size: 9 });
    expect(fit('Zone 3 Trans-Gomti North')).toEqual({ lines: ['Zone 3', 'Trans-Gomti', 'North'], size: 8 });
  });

  it('never loses a letter, even of one very long word', () => {
    const long = 'Gomtinagarvistarextension East';
    expect(fit(long).lines.join('').replace(/ /g, '')).toBe(long.replace(/ /g, ''));
    expect(fit(long).lines.every(l => l.length * 4 <= 50)).toBe(true);
  });
});
