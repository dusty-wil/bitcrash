import { beforeAll, describe, expect, it } from 'vitest';
import { memory } from '../core/memory';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { formatJs } from '../lib/js-format';
import { FileParseError, fileText, parseFileText } from './fs';

beforeAll(() => {
    memory.define('rules.js', DEFAULT_RULES);
    memory.define('pieces.js', DEFAULT_PIECES);
});

describe('file text', () => {
    it('round-trips both default files exactly', () => {
        expect(parseFileText(fileText('rules.js'))).toEqual(DEFAULT_RULES);
        expect(parseFileText(fileText('pieces.js'))).toEqual(DEFAULT_PIECES);
    });

    it('prints cells on one line and keys unquoted, so pieces.js is editable', () => {
        const text = fileText('pieces.js');
        expect(text).toContain('cells: [[0, 0], [1, 0], [2, 0], [3, 0]]');
        expect(text).toContain('name: "I"');
        expect(text.startsWith('export default [')).toBe(true);
    });

    it('round-trips huge numbers', () => {
        expect(parseFileText(formatJs({ a: 1e300, b: [0, 5e-324] }))).toEqual({ a: 1e300, b: [0, 5e-324] });
    });

    it('accepts comments, trailing commas, single quotes and a missing wrapper', () => {
        const text = `// mine now\n{ cols: 12, /* wider */ name: 'x', list: [1, 2,], }`;
        expect(parseFileText(text)).toEqual({ cols: 12, name: 'x', list: [1, 2] });
    });

    it('reports syntax errors with line and column in the original buffer', () => {
        const text = 'export default {\n    cols: 10,\n    rows: fast,\n};';
        try {
            parseFileText(text);
            expect.unreachable();
        } catch (e) {
            expect(e).toBeInstanceOf(FileParseError);
            expect((e as FileParseError).line).toBe(3);
            expect((e as FileParseError).column).toBe(13); // JSON5 reads 'fa' as the start of 'false'; 's' is where it breaks
            expect((e as FileParseError).message).toBe("3:13: invalid character 's'");
        }
    });

    it('never evaluates code', () => {
        expect(() => parseFileText('export default (() => { globalThis.pwned = 1 })();')).toThrow(FileParseError);
        expect((globalThis as { pwned?: number }).pwned).toBeUndefined();
    });
});

describe('comments in file text', () => {
    it('render above export default in the author\'s hand, and parsing ignores them', async () => {
        const { DAEMON } = await import('../core/memory');
        memory.annotate('rules.js', 'this is mine now.', DAEMON);
        const text = fileText('rules.js');
        expect(text.startsWith('/* this is mine now. */\nexport default {')).toBe(true);
        expect(parseFileText(text)).toEqual(memory.read('rules.js'));
    });
});
