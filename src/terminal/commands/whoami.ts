import type { Command } from './types';
import { session } from '../session';

export const whoami: Command = {
    name: 'whoami',
    summary: 'print the current user',
    run({ print }) {
        print(session.user);
    },
};
