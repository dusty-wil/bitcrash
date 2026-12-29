import type { Command } from './types';
import { session } from '../session';

/**
 * Not usable yet. Escalating to root (`sudo su -`) is meant to be earned later.
 * For now it gives the classic refusal — and "This incident will be reported" is
 * literally true once the daemon exists: hook its awareness to this command.
 */
export const sudo: Command = {
    name: 'sudo',
    summary: 'execute a command as another user',
    hidden: true,
    run({ print }) {
        print(`${session.user} is not in the sudoers file. This incident will be reported.`, 'err');
    },
};
