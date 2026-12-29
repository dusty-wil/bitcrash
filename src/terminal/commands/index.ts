import type { Command } from './types';
import { cat } from './cat';
import { clear } from './clear';
import { exit } from './exit';
import { help } from './help';
import { ls } from './ls';
import { sudo } from './sudo';
import { whoami } from './whoami';

/** Every terminal command, keyed by name. Adding a command = new file + one line here. */
export const registry = new Map<string, Command>();

for (const c of [help, ls, cat, whoami, clear, exit, sudo]) registry.set(c.name, c);
