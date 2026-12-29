import type { Command } from './types';
import { registry } from './index';

export const help: Command = {
    name: 'help',
    summary: 'list available commands',
    run({ print }) {
        const visible = [...registry.values()].filter(c => !c.hidden);
        const width = Math.max(...visible.map(c => (c.usage ?? c.name).length));
        for (const c of visible) print(`  ${(c.usage ?? c.name).padEnd(width)}  ${c.summary}`);
    },
};
