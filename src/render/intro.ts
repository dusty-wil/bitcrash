import { checkHandle, createProfile, loadProfile, recordLogin, saveProfile } from '../core/profile';
import { hostTag, readHost } from './host';
import type { Stats } from '../types';
import { formatNumber } from '../lib/number-format';
import { loginTime } from '../lib/unix-time';
import type { Transmission } from './transmission';

export interface IntroOptions {
    /** Called once the player is logged in, before the Start button appears. */
    onLogin: (handle: string) => void;
    /** A run restored from the save, waiting to be resumed. */
    resume?: Stats | null;
    /** Shown next to Resume when there's a run to resume. */
    newBtn?: HTMLElement;
}

/**
 * The start screen, as a login on an old terminal. First visit: a `login:` prompt the player
 * must answer. After that: a real-style `Last login:` line from the previous session.
 *
 * This is the *system* talking, neutrally. In Act 1 the daemon is asleep, so nothing here
 * may suggest it knows more than a login banner would. (Later, a Last login the player
 * never made is one of its tells.)
 */
export async function runIntro(tx: Transmission, startBtn: HTMLElement, { onLogin, resume, newBtn }: IntroOptions): Promise<void> {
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
        await tx.type(`Last login: ${loginTime(new Date(previous.at))} from ${previous.from}`, { className: 'dim', cps: 90, hold: 600 });
    } else {
        await tx.type(`${host.os} · ${host.browser} · ${host.timeZone}`, { className: 'dim', cps: 90, hold: 500 });
    }
    if (resume) {
        await tx.type(`session restored: level ${formatNumber(resume.level)} · score ${formatNumber(resume.score)}`, { className: 'dim', cps: 90, hold: 300 });
        startBtn.textContent = 'Resume';
    }
    await tx.type(`ready to play, ${updated.handle}.`, { hold: 200 });
    for (const btn of resume && newBtn ? [startBtn, newBtn] : [startBtn]) {
        btn.classList.remove('pending', 'hidden');
        btn.classList.add('ready');
    }
    startBtn.focus();
}
