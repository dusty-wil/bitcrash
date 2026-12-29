import { checkHandle, createProfile, loadProfile, recordLogin, saveProfile } from '../core/profile';
import { hostTag, loginTime, readHost } from './host';
import type { Transmission } from './transmission';

export interface IntroOptions {
    /** Called once the player is logged in, before the Start button appears. */
    onLogin: (handle: string) => void;
}

/**
 * The start screen, as a login on an old terminal. First visit: a `login:` prompt the player
 * must answer. After that: a real-style `Last login:` line from the previous session.
 *
 * This is the *system* talking, neutrally. In Act 1 the daemon is asleep, so nothing here
 * may suggest it knows more than a login banner would. (Later, a Last login the player
 * never made is one of its tells.)
 */
export async function runIntro(tx: Transmission, startBtn: HTMLElement, { onLogin }: IntroOptions): Promise<void> {
    startBtn.classList.add('pending');
    const host = readHost();
    let profile = loadProfile();

    if (!profile) {
        await tx.type('bitcra.sh 0.1 (tty1)', { className: 'dim', cps: 90, hold: 500 });
        const typed = await tx.ask('bitcra.sh login: ', v => {
            const c = checkHandle(v);
            return c.ok ? null : c.message;
        });
        if (typed === null) return;
        const check = checkHandle(typed);
        if (!check.ok) return;
        profile = createProfile(check.handle);
    }

    const { previous, profile: updated } = recordLogin(profile, Date.now(), hostTag(host));
    saveProfile(updated);
    onLogin(updated.handle);

    if (previous) {
        await tx.type(`Last login: ${loginTime(previous.at)} from ${previous.from}`, { className: 'dim', cps: 90, hold: 600 });
    } else {
        await tx.type(`${host.os} · ${host.browser} · ${host.timeZone}`, { className: 'dim', cps: 90, hold: 500 });
    }
    await tx.type(`ready to play, ${updated.handle}.`, { hold: 200 });
    startBtn.classList.remove('pending');
    startBtn.classList.add('ready');
    startBtn.focus();
}
