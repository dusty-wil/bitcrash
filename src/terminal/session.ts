import { PLAYER, ROOT, type Credential, type Writer } from '../core/memory';

/**
 * Who the player is logged in as. They start unprivileged; `root` is something
 * they may earn later (`sudo su -`) — or that the daemon holds over them.
 */
export const session = {
    credential: PLAYER as Credential,
    host: 'bitcra.sh',
    cwd: '~',

    get user(): string {
        return this.credential.user;
    },

    /** What terminal commands pass to memory. Always actor 'player': becoming root doesn't hide you from the daemon. */
    get writer(): Writer {
        return { actor: 'player', as: this.credential };
    },

    /** Not reachable by the player yet. Exists so `sudo su -` has one place to flip. */
    becomeRoot(): void {
        this.credential = ROOT;
    },

    get prompt(): string {
        const sigil = this.user === 'root' ? '#' : '$';
        return `${this.user}@${this.host}:${this.cwd}${sigil}`;
    },
};
