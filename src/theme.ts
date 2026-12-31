/**
 * Canvas-side palette. Canvas can't read Sass variables, so these mirror
 * src/styles/_palette.scss — change one, change the other.
 */
export const THEME = {
    void: '#05000a',
    voidDeep: '#08000f',
    voidMid: '#0a0015',
    magenta: '#ff0055',
    cyan: '#00ffff',
    violet: '#bf00ff',
    gridLine: 'rgba(0, 255, 255, 0.04)',
    magentaRgb: '255,0,85',
    cyanRgb: '0,255,255',
    violetRgb: '191,0,255',
    // Backdrop only (render/backdrop.ts)
    sunTop: '#ffe600',
    skyHigh: '#05000a',
    skyLow: '#2a0038',
} as const;
