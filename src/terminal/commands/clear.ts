import type { Command } from './types';

export const clear: Command = {
    name: 'clear',
    summary: 'clear the screen',
    run({ clear }) {
        clear();
    },
};
