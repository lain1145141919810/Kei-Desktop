// The light of a moment: where the sun or moon stands and how strong each baked light source is.
// Pure functions of the hour and the day of the year; linear colours.
// The picture's tone curve and its inverse (room-shader.js, TONECURVE).
export function toneCurve(x) { x = Math.max(0, x); x = x * x / (x + .028); return x < .42 ? x : .42 + .56 * (1 - Math.exp(-(x - .42) / .56)); }
export function untoneCurve(y) { y = Math.max(0, y); const x = y < .42 ? y : .42 - .56 * Math.log(Math.max(1e-3, 1 - (y - .42) / .56)); return .5 * (x + Math.sqrt(Math.max(0, x * x + 4 * .028 * x))); }
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scale = (a, s) => a.map(v => v * s);

export const BASES = ["sky", "sun0", "sun1", "sun2", "sun3", "sun4", "sun5", "sun6", "ceiling", "lamp", "monitors", "city"];
export const SUNS = 7;

// Sunrise and sunset through the year (about 35° north), local clock.
export function daylight(day = 172) {
    const half = 6.05 + 1.15 * Math.cos((day - 172) / 365.25 * Math.PI * 2);
    return { rise: 11.9 - half, set: 11.9 + half };
}
// The path the light was baked along: it rises in the north windows and sets in the east windows of the room.
export function direction(u) {
    const az = (-100 + 110 * u) * Math.PI / 180, el = (4 + 54 * Math.sin(Math.PI * clamp(u))) * Math.PI / 180;
    return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}

// Sky, colours along the height of the sun h: -1 deep night … 0 horizon … 1 high.
const KEYS = [
    //  h     zenith               horizon              haze of the sun       light of the sky      city glow
    [-1.00, [.004, .011, .040], [.012, .034, .092], [.02, .03, .06], [.050, .088, .210], [.200, .165, .170]],
    [-0.42, [.011, .026, .095], [.050, .066, .180], [.10, .07, .13], [.110, .150, .350], [.200, .165, .170]],
    [-0.12, [.050, .075, .250], [.560, .250, .330], [1.05, .36, .22], [.520, .440, .880], [.200, .145, .140]],
    [0.04, [.085, .160, .460], [.950, .430, .260], [1.8, .70, .22], [1.15, .86, 1.10], [.180, .130, .115]],
    [0.20, [.085, .240, .640], [.720, .600, .560], [1.2, .72, .38], [1.55, 1.50, 1.75], [.08, .07, .07]],
    [0.42, [.055, .225, .720], [.400, .660, .930], [.70, .66, .52], [1.82, 1.98, 2.20], [.02, .02, .02]],
    [1.00, [.034, .195, .740], [.320, .640, 1.00], [.50, .55, .52], [1.90, 2.10, 2.36], [.02, .02, .02]],
];
function sky(h) {
    let i = 1;
    while (i < KEYS.length - 1 && KEYS[i][0] < h) i++;
    const a = KEYS[i - 1], b = KEYS[i], t = clamp((h - a[0]) / (b[0] - a[0]));
    return { zenith: mix(a[1], b[1], t), horizon: mix(a[2], b[2], t), haze: mix(a[3], b[3], t), light: mix(a[4], b[4], t), city: mix(a[5], b[5], t) };
}

// Weather as amounts 0…1: cloud cover, rain, snow, fog, thunder.
export const WEATHER = {
    clear: { cover: 0, rain: 0, snow: 0, fog: 0, storm: 0 }, cloudy: { cover: .85, rain: 0, snow: 0, fog: 0, storm: 0 }, rain: { cover: 1, rain: 1, snow: 0, fog: .12, storm: 0 },
    snow: { cover: .95, rain: 0, snow: 1, fog: .15, storm: 0 }, fog: { cover: .6, rain: 0, snow: 0, fog: 1, storm: 0 }, storm: { cover: 1, rain: 1, snow: 0, fog: .1, storm: 1 },
};
export const CLEAR = WEATHER.clear;
export function mixWeather(a, b, t) { return Object.fromEntries(Object.keys(CLEAR).map(k => [k, a[k] + (b[k] - a[k]) * t])); }
// Brightness of a lightning flash: a pair of strokes every few seconds, always the same for the same moment.
export function lightning(storm, seconds) {
    if (storm <= .01) return 0;
    const cell = Math.floor(seconds / 7), r = n => { const x = Math.sin(cell * 91.7 + n * 47.3) * 43758.5; return x - Math.floor(x); };
    const at = seconds - cell * 7 - r(1) * 5, stroke = t => (t < 0 ? 0 : Math.exp(-t * 9));
    return r(2) > .75 ? 0 : storm * Math.min(1, stroke(at) + .7 * stroke(at - .16));
}

export function lightAt(hour, day = 172, weather = CLEAR) {
    const light = clearLight(hour, day), w = weather;
    light.weather = w;
    if (w.cover <= 0 && w.fog <= 0) return light;
    const shade = 1 - .95 * smooth(.1, .95, Math.max(w.cover, w.fog * .9)), grey = (c, s) => { const l = lum(c); return c.map((v, i) => v + (l * [.94, .98, 1.08][i] - v) * s); };
    const heavy = 1 - .30 * w.rain - .22 * w.storm, s = smooth(0, 1, Math.max(w.cover, w.fog));
    light.key = scale(light.key, shade);
    light.sunDisc = scale(light.sunDisc, shade * shade);
    light.haze = scale(grey(light.haze, s * .7), 1 - .7 * s);
    light.sky = scale(grey(light.sky, s * .75), (1 - .22 * s) * heavy);
    light.horizon = scale(grey(light.horizon, s * .85), (1 - .20 * s) * heavy);
    light.zenith = mix(light.zenith, scale(light.horizon, .72), s * .8);
    light.stars *= shade; light.moon *= shade; light.shafts *= shade;
    // A dim day needs lamps too.
    const dim = clamp(.35 * s + .25 * w.rain + .25 * w.storm) * (light.up ? 1 : .3);
    light.lamp = light.lamp.map((v, i) => Math.max(v, [9, 5.6, 2.7][i] * dim));
    light.ceiling = light.ceiling.map((v, i) => Math.max(v, [.30, .27, .22][i] * dim * (light.up ? 1 : 0)));
    light.exposure *= 1 + .16 * s;
    return light;
}
function clearLight(hour, day) {
    const { rise, set } = daylight(day), length = set - rise;
    const u = (hour - rise) / length;                      // 0 sunrise … 1 sunset
    const up = u >= 0 && u <= 1;
    const h = up ? Math.sin(Math.PI * u) : -clamp(Math.min(hour > set ? hour - set : 99, hour < rise ? rise - hour : 99) / 2.2);
    const s = sky(h);
    // Moon: crosses the windows once a night.
    const moonU = clamp(((hour - set + 24) % 24) / (24 - length));
    const sunPower = up ? smooth(0, .17, h) : 0, moonPower = up ? 0 : smooth(.45, 1, -h);
    const low = 1 - smooth(.08, .62, h);
    const sunColor = mix([1, .92, .80], [1, .47, .16], low);
    const u01 = up ? u : moonU;
    const key = up ? scale(sunColor, sunPower * (4.0 + 1.0 * (1 - low))) : scale([.55, .72, 1], moonPower * .42);
    const dark = 1 - smooth(-.10, .30, h);                  // how much the lamps matter
    const lit = smooth(.02, .40, dark);
    return {
        hour, up, height: h, u: u01, direction: direction(u01), key, night: 1 - smooth(-.34, .16, h), stars: smooth(.25, .9, -h), moon: moonPower,
        zenith: s.zenith, horizon: s.horizon, haze: s.haze, sunDisc: up ? scale(sunColor, smooth(-.02, .06, h)) : [0, 0, 0],
        // Strength of each baked source.
        sky: s.light, ceiling: scale([1, .86, .68], .34 * lit * (1 - smooth(19, 20.5, hour)) * (hour < 12 ? 0 : 1)), lamp: scale([1, .62, .30], 9 * smooth(.1, .8, dark)),
        monitors: scale([.62, .86, 1.12], .9 + .5 * dark), city: scale(s.city, smooth(.2, 1, dark)),
        shafts: up ? smooth(.0, .10, h) * (1 - .72 * smooth(.35, .85, h)) : moonPower * .5,
        exposure: 1.15 + .35 * (1 - smooth(-.20, .30, h)) + .55 * smooth(.2, 1, -h),
    };
}
// Shares of the seven baked sun positions at u.
export function sunShares(u) {
    const x = clamp(u) * (SUNS - 1), i = Math.min(SUNS - 2, Math.floor(x)), out = new Array(SUNS).fill(0);
    out[i] = 1 - (x - i); out[i + 1] = x - i;
    return out;
}
// [r,g,b] weight of every base, in the order of BASES.
export function weights(light) {
    return [light.sky, ...sunShares(light.u).map(k => scale(light.key, k)), light.ceiling, light.lamp, light.monitors, light.city];
}

// ---- the baked light volume
export const GRID = { size: [56, 22, 66], lo: [-3.9, .06, -8.42], hi: [4.66, 3.18, 1.48] };
export const PROBES = 56 * 22 * 66, COEFFS = 12;
// File: per base a float32 scale, then per base and probe 12 bytes: sqrt(L0) of r,g,b and the three directional
// parts of each channel relative to it (-2…2).
export function decodeVolume(bytes) {
    const n = BASES.length, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength !== n * 4 + n * PROBES * COEFFS) throw new Error("Light volume has the wrong size");
    const out = new Float32Array(n * PROBES * COEFFS);
    for (let b = 0, at = n * 4; b < n; b++) {
        const top = view.getFloat32(b * 4, true);
        for (let i = b * PROBES * COEFFS, end = i + PROBES * COEFFS; i < end; i += 12, at += 12) for (let c = 0; c < 3; c++) {
            const q = bytes[at + c] / 255, l = q * q * top;
            out[i + c * 4] = l;
            for (let k = 0; k < 3; k++) out[i + c * 4 + 1 + k] = (bytes[at + 3 + c * 3 + k] - 128) / 63.5 * l;
        }
    }
    return out;
}
// Adds the bases into one volume. Sources that are off cost nothing.
export function combine(bases, shares, out = new Float32Array(PROBES * COEFFS), from = 0, to = shares.length) {
    if (from === 0) out.fill(0);
    shares.forEach((w, b) => {
        if (b < from || b >= to) return;
        if (!(w[0] > 1e-5 || w[1] > 1e-5 || w[2] > 1e-5)) return;
        for (let i = 0, j = b * PROBES * COEFFS; i < out.length; i += 4, j += 4) {
            const s = w[(i >> 2) % 3];
            out[i] += bases[j] * s; out[i + 1] += bases[j + 1] * s; out[i + 2] += bases[j + 2] * s; out[i + 3] += bases[j + 3] * s;
        }
    });
    return out;
}
export function sampleVolume(volume, p, out = new Float32Array(COEFFS)) {
    const { size, lo, hi } = GRID, base = [], part = [];
    for (let k = 0; k < 3; k++) { const x = clamp((p[k] - lo[k]) / (hi[k] - lo[k])) * (size[k] - 1); base[k] = Math.min(size[k] - 2, Math.floor(x)); part[k] = x - base[k]; }
    out.fill(0);
    for (let c = 0; c < 8; c++) {
        const i = c & 1, j = c >> 1 & 1, k = c >> 2, w = (i ? part[0] : 1 - part[0]) * (j ? part[1] : 1 - part[1]) * (k ? part[2] : 1 - part[2]);
        const at = (base[0] + i + size[0] * (base[1] + j + size[1] * (base[2] + k))) * COEFFS;
        for (let m = 0; m < COEFFS; m++) out[m] += volume[at + m] * w;
    }
    return out;
}
// The eye's answer to the room: exposure and white balance from the light that is really there.
export function adapt(light, volume) {
    const spots = [[0, 1.2, -3], [-1.5, .9, -5], [1.6, .9, -4.2], [2.8, .9, -6], [0, .6, -1.5]], sum = [0, 0, 0];
    for (const p of spots) { const s = sampleVolume(volume, p); for (let c = 0; c < 3; c++) sum[c] += (s[c * 4] + Math.max(0, s[c * 4 + 2]) * .5) / spots.length; }
    const l = Math.max(1e-4, lum(sum)), sun = lum(light.key) * .318, meter = l + .10 * sun;
    // Full answer by day, half of it at night: the dark stays dark.
    const exposure = Math.min(9, .50 * Math.pow(.30 / meter, .80 - .34 * light.night) / .50 * (2.08 - .74 * light.night));
    // A white wall looks almost white under a blue sky; the gold of the evening is left alone.
    const warm = sum[0] / Math.max(1e-5, sum[2]), k = warm > 1 ? .20 : .72 - .42 * light.night, gain = sum.map(v => Math.pow(l / Math.max(1e-5, v), k)), g = lum(gain);
    return { exposure, balance: gain.map(v => v / g), mean: sum };
}
const toward = (s, n) => [0, 4, 8].map(c => Math.max(0, s[c] + s[c + 1] * n[0] + s[c + 2] * n[1] + s[c + 3] * n[2]));
// The same test as in the room's shader: does light from d reach p through a pane?
export function through(p, d) {
    let best = 0;
    const edge = (a, b, x) => smooth(a, b, x);
    if (d[0] > .02) { const t = (4.72 - p[0]) / d[0], y = p[1] + d[1] * t, z = p[2] + d[2] * t; if (z > -8.5 && z < 1.5) best = edge(.7, .9, y) * (1 - edge(2.78, 2.98, y)); }
    if (d[2] < -.02) { const t = (-8.49 - p[2]) / d[2], x = p[0] + d[0] * t, y = p[1] + d[1] * t; if (x > -3.95 && x < 4.75) best = Math.max(best, edge(.63, .83, y) * (1 - edge(2.56, 2.76, y))); }
    return best;
}
// Lights for the character, from what arrives where she stands. Values are three.js light colours (irradiance).
export function characterLight(light, volume, [x, y, z], camera = [0, 1, 1], seated = 0, hdr = false) {
    const chest = [x, y + (seated ? .75 : 1.05), z], s = sampleVolume(volume, chest);
    const seen = [.45, .9, 1.3].reduce((a, h) => a + through([x, y + h * (seated ? .75 : 1), z], light.direction), 0) / 3;
    const view = [camera[0] - x, 0, camera[2] - z], len = Math.hypot(view[0], view[2]) || 1, front = [view[0] / len, .15, view[2] / len];
    const main = [0, 1, 2].map(k => [0, 4, 8].reduce((a, c) => a + s[c + 1 + k], 0)), ml = Math.hypot(...main) || 1, from = main.map(v => v / ml);
    const P = Math.PI, up = toward(s, [0, 1, 0]), down = toward(s, [0, -1, 0]), strong = toward(s, from), weak = toward(s, from.map(v => -v)), face = toward(s, front);
    let hemiUp = scale(mix(up, weak, .5), P * .62), hemiDown = scale(mix(down, weak, .5), P * .62);
    let fill = scale(face, P * .50);                          // what the room throws back at her face
    let bounce = scale(strong.map((v, i) => Math.max(0, v - weak[i])), P * .62);
    let sun = scale(light.key, .62 * seen), sunFull = scale(light.key, .62);
    // Window light from behind draws the outline.
    const back = [-front[0], .35, -front[2]], bl = Math.hypot(...back), rimFrom = back.map(v => v / bl);
    let rim = scale(mix(toward(s, rimFrom), light.horizon, .35), P * .30);
    // Her skin is lit for the same eye as the room. A floor keeps her readable in the dark, a ceiling keeps white hair from burning out.
    const all = [0, 1, 2].map(i => (hemiUp[i] + hemiDown[i]) / 2 + fill[i] + bounce[i] * .7 + sun[i]), e = lum(all) / P;
    const seenAs = toneCurve(e * light.exposure * 1.22), wanted = Math.min(.50 + .36 * (1 - light.night), Math.max(.34, seenAs));
    const k = untoneCurve(wanted) / light.exposure / Math.max(1e-4, e);
    [hemiUp, hemiDown, fill, bounce, sun, rim, sunFull] = [hemiUp, hemiDown, fill, bounce, sun, rim, sunFull].map(c => {
        const l = lum(c); return c.map(v => (l + (v - l) * .9) * (hdr ? k : wanted / Math.max(1e-4, e))).map(v => Math.max(0, v));
    });
    // For the drawn look: the colour of the air around her, how bright she may be drawn, and where the light comes from.
    const soft = [0, 1, 2].map(i => (up[i] + down[i] + 2 * face[i]) / 4), air = soft.map((v, i) => v + light.key[i] * .10 * seen), al = Math.max(1e-4, lum(air));
    const room = al * light.exposure, drawn = Math.max(.40, Math.min(1.02, .50 + 1.40 * room)) * (1 - .36 * light.night);
    const lead = front.map((v, i) => v * .75 + from[i] * .55 + (i === 1 ? .42 : 0)), ll = Math.hypot(...lead);
    const back1 = toward(s, rimFrom);
    return { air, soft, drawn: drawn / light.exposure, lead: lead.map(v => v / ll), backlight: mix(back1, light.horizon, .45), hemiUp, hemiDown, fill, fillFrom: front, bounce, bounceFrom: from, sun, sunFull, sunFrom: light.direction, seen, rim, rimFrom, gain: k,
        edge: scale(mix(light.horizon, light.key, .12), .16 + .22 * Math.min(1, seen)) };
}
