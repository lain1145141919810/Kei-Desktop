"use strict";
// Example effects for Kei Render (a user look's GLSL pass). Every effect gets: tColor (the picture), tDepth (its depth),
// resolution, time, cameraNear, cameraFar, strength (the slider), vUv. docs/guide/見た目をつくる.md
window.KeiStudioEffects = Object.freeze([
    { id: "sepia", title: "セピア", post: `uniform sampler2D tColor; uniform float strength; varying vec2 vUv;
void main() {
    vec3 c = texture2D(tColor, vUv).rgb;
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 sepia = vec3(l * 1.07, l * 0.92, l * 0.76);
    gl_FragColor = vec4(mix(c, sepia, strength), 1.0);
}` },
    { id: "pencil", title: "色鉛筆", post: `uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 resolution;
uniform float cameraNear; uniform float cameraFar; uniform float strength; varying vec2 vUv;
// Distance from the camera in metres, a few pixels away.
float metres(vec2 o) {
    float d = texture2D(tDepth, vUv + o / resolution).r * 2.0 - 1.0;
    return 2.0 * cameraNear * cameraFar / (cameraFar + cameraNear - d * (cameraFar - cameraNear));
}
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
    vec3 c = texture2D(tColor, vUv).rgb;
    float here = metres(vec2(0.0));
    float edge = (abs(metres(vec2(1.0, 0.0)) - metres(vec2(-1.0, 0.0))) + abs(metres(vec2(0.0, 1.0)) - metres(vec2(0.0, -1.0)))) / here;
    float line = smoothstep(0.03, 0.10, edge);
    vec3 paper = mix(c, vec3(0.97, 0.95, 0.90), 0.35) - grain(floor(vUv * resolution / 2.0)) * 0.06;
    vec3 drawn = mix(paper, vec3(0.25, 0.22, 0.20), line);
    gl_FragColor = vec4(mix(c, drawn, strength), 1.0);
}` },
    { id: "dream", title: "夢（まわりがにじむ）", post: `uniform sampler2D tColor; uniform float strength; varying vec2 vUv;
void main() {
    vec2 d = vUv - 0.5;
    float k = smoothstep(0.15, 0.7, length(d)) * strength;
    vec3 sum = vec3(0.0);
    // Many small steps toward the centre: a soft smear, no bands.
    for (int i = 0; i < 24; i++) sum += texture2D(tColor, vUv - d * k * 0.012 * float(i)).rgb;
    sum /= 24.0;
    vec3 c = texture2D(tColor, vUv).rgb;
    gl_FragColor = vec4(mix(c, sum * vec3(1.05, 1.0, 1.08) + 0.04 * k, k), 1.0);
}` },
]);
