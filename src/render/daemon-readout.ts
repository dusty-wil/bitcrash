import { bus } from '../core/events';
import type { Daemon } from '../daemon/daemon';
import { STAGES, TUNING } from '../daemon/model';

/**
 * DEV ONLY. A small panel showing what the daemon is thinking: stage, heat, suspicion
 * (and how far to the next stage), budget, where its attention is, and what it did
 * lately. Toggle with ` (backquote). Players never see this: tuning by feel without the
 * numbers is miserable, and the numbers would spoil everything for a player.
 */
export function bindDaemonReadout(daemon: Daemon): void {
    const el = document.createElement('pre');
    el.className = 'daemon-readout hidden';
    document.body.appendChild(el);
    const recent: string[] = [];

    const render = () => {
        if (el.classList.contains('hidden')) return;
        const s = daemon.state;
        const i = STAGES.indexOf(s.stage);
        const nextStage = STAGES[i + 1] as keyof typeof TUNING.thresholds | undefined;
        const next = nextStage ? `${s.suspicion.toFixed(1)} / ${TUNING.thresholds[nextStage]} → ${nextStage}` : `${s.suspicion.toFixed(1)} (max stage)`;
        const attention = Object.entries(s.attention)
            .sort((a, b) => b[1] - a[1])
            .map(([f, v]) => `${f} ${v.toFixed(0)}`)
            .join(', ');
        el.textContent = [
            `daemon  [${s.stage}]   turn ${s.turns}`,
            `heat        ${s.heat.toFixed(1)}  (floor ${TUNING.floor})`,
            `suspicion   ${next}`,
            `debt        ${s.debt.toFixed(1)}  (this turn: ${daemon.budget.toFixed(1)})`,
            `tick        ${s.pieces}/${TUNING.piecesPerTick} pieces`,
            `attention   ${attention || '-'}`,
            '',
            ...(recent.length ? recent : ['(nothing yet)']),
            '',
            'bitcrash.daemon.tickNow() to force a turn',
        ].join('\n');
    };

    bus.on('daemon:changed', render);
    bus.on('daemon:stage', ({ from, to }) => {
        recent.unshift(`!! ${from} → ${to}`);
        recent.length = Math.min(recent.length, 8);
    });
    bus.on('daemon:acted', ({ turn, tricks }) => {
        for (const t of tricks) recent.unshift(`${turn}: ${t.detail}`);
        recent.length = Math.min(recent.length, 8);
        render();
    });
    document.addEventListener('keydown', e => {
        if (e.key !== '`') return;
        el.classList.toggle('hidden');
        render();
    });
}
