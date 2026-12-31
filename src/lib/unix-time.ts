/** Timestamps the way Unix tools print them. Local time, English names regardless of locale. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number, width = 2, fill = '0') => String(n).padStart(width, fill);

/** `ls -l` style: "Dec 28 19:22". */
export function lsTime(d: Date): string {
    return `${MONTHS[d.getMonth()]} ${pad(d.getDate(), 2, ' ')} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `Last login:` style: "Tue Dec 29 11:20:14". */
export function loginTime(d: Date): string {
    return `${DAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${pad(d.getDate(), 2, ' ')} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
