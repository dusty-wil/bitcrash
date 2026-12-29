import type { Command } from './types';

export const exit: Command = {
    name: 'exit',
    summary: 'close the connection',
    run({ close }) {
        close();
    },
};
