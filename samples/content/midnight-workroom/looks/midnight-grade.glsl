uniform sampler2D tColor;
uniform vec2 resolution;
uniform float strength;
varying vec2 vUv;
float cleanChannel(float v) {
    if (!(v >= 0.0) || v > 2.0) return 0.0;
    return min(v, 1.0);
}
void main() {
    vec3 raw = texture2D(tColor, vUv).rgb;
    vec3 c = vec3(cleanChannel(raw.r), cleanChannel(raw.g), cleanChannel(raw.b));
    float lightness = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float shoulder = smoothstep(0.55, 1.0, lightness);
    vec3 grade = c * (1.0 - 0.108 * shoulder);
    float toe = (1.0 - smoothstep(0.04, 0.28, lightness));
    grade += toe * vec3(0.008, 0.011, 0.017);
    vec2 edge = (vUv - 0.5) * vec2(clamp(resolution.x / max(resolution.y, 1.0), 1.0, 1.65), 1.0);
    grade *= 1.0 - 0.08 * smoothstep(0.41, 0.82, length(edge));
    gl_FragColor = vec4(clamp(mix(c, grade, clamp(strength, 0.0, 1.0)), 0.0, 1.0), 1.0);
}