import { PLAYER_USER } from '../core/memory';

/**
 * Who the player is logged in as. They start unprivileged; `root` is something
 * they may earn later (`sudo su -`) — or that the daemon holds over them.
 */
export const session = {
    user: PLAYER_USER as string,
    host: 'bitcra.sh',
    cwd: '~',

    get prompt(): string {
        const sigil = this.user === 'root' ? '#' : '$';
        return `${this.user}@${this.host}:${this.cwd}${sigil}`;
    },
};
