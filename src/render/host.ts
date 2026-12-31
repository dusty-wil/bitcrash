/**
 * What the browser will tell a page about the machine without asking: enough for a
 * convincing login banner. Read locally, shown locally, never sent anywhere.
 * Not available without a server or a permission prompt: IP address, precise location.
 */

export interface HostInfo {
    os: string;
    browser: string;
    /** IANA zone, e.g. "America/New_York". */
    timeZone: string;
    /** "1920x1080" */
    screen: string;
    cores: number | null;
    language: string;
}

export function readHost(): HostInfo {
    const ua = navigator.userAgent;
    return {
        os: detectOs(ua),
        browser: detectBrowser(ua),
        timeZone: safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC'),
        screen: safe(() => `${screen.width}x${screen.height}`, ''),
        cores: navigator.hardwareConcurrency || null,
        language: navigator.language || '',
    };
}

/** "chrome/linux": the "from" in a Last login line. */
export function hostTag(h: HostInfo): string {
    return `${h.browser}/${h.os}`;
}

function detectOs(ua: string): string {
    if (/Windows/i.test(ua)) return 'windows';
    if (/CrOS/i.test(ua)) return 'chromeos';
    if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
    if (/Android/i.test(ua)) return 'android';
    if (/iPhone|iPad/i.test(ua)) return 'ios';
    if (/Linux/i.test(ua)) return 'linux';
    return 'unknown';
}

function detectBrowser(ua: string): string {
    // Order matters: Edge and Opera also claim to be Chrome; Chrome claims to be Safari.
    if (/Edg\//.test(ua)) return 'edge';
    if (/OPR\//.test(ua)) return 'opera';
    if (/Firefox\//.test(ua)) return 'firefox';
    if (/Chrome\//.test(ua)) return 'chrome';
    if (/Safari\//.test(ua)) return 'safari';
    return 'browser';
}

function safe<T>(fn: () => T, fallback: T): T {
    try {
        return fn() || fallback;
    } catch {
        return fallback;
    }
}

