import type { PieceDef } from '../types';

/** Default piece catalog. This seeds memory at boot; the game never reads it directly after that. */
export const DEFAULT_PIECES: PieceDef[] = [
    { name: 'I', color: '#00ffff', glow: '0,255,255',   cells: [[0, 0], [1, 0], [2, 0], [3, 0]] },
    { name: 'O', color: '#ffe600', glow: '255,230,0',   cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
    { name: 'T', color: '#bf00ff', glow: '191,0,255',   cells: [[0, 0], [1, 0], [2, 0], [1, 1]] },
    { name: 'S', color: '#00ff66', glow: '0,255,102',   cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
    { name: 'Z', color: '#ff0055', glow: '255,0,85',    cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    { name: 'J', color: '#0088ff', glow: '0,136,255',   cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
    { name: 'L', color: '#ff6600', glow: '255,102,0',   cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
];
